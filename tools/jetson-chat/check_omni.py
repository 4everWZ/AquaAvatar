"""Run synthetic matched pairs on the operator's loopback LFM3-Omni. No mic, screenshot, or user file."""
import argparse
import base64
import binascii
import json
import os
from pathlib import Path
import re
import socket
import struct
import subprocess
import tempfile
import time
import urllib.request
import zlib


def color_png(rgb):
    def chunk(kind, data):
        return (struct.pack(">I", len(data)) + kind + data +
                struct.pack(">I", binascii.crc32(kind + data) & 0xFFFFFFFF))
    side = 256
    return (b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", struct.pack(">IIBBBBB", side, side, 8, 2, 0, 0, 0)) +
            chunk(b"IDAT", zlib.compress((b"\0" + bytes(rgb) * side) * side)) + chunk(b"IEND", b""))


def synthetic(ffmpeg, directory, number, phrase, colors=None):
    wav = directory / f"speech-{number}.wav"
    quiet = [ffmpeg, "-nostdin", "-loglevel", "error", "-y"]
    subprocess.run(quiet + ["-f", "lavfi", "-i", f"flite=text={phrase}:voice=slt", "-ar", "16000",
                            "-ac", "1", "-c:a", "pcm_s16le", str(wav)], check=True, timeout=20)
    if not colors:
        return wav.read_bytes()
    clip = directory / f"clip-{number}.mp4"
    subprocess.run(quiet + ["-f", "lavfi", "-i", f"color=c={colors[0]}:s=192x192:d=2:r=4",
                            "-f", "lavfi", "-i", f"color=c={colors[1]}:s=192x192:d=2:r=4",
                            "-i", str(wav), "-filter_complex", "[0:v][1:v]concat=n=2:v=1:a=0[v]",
                            "-map", "[v]", "-map", "2:a", "-c:v", "mpeg4", "-c:a", "aac",
                            "-movflags", "+faststart", str(clip)], check=True, timeout=30)
    return clip.read_bytes()


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=18082)
    parser.add_argument("--ffmpeg", default="ffmpeg", help="local ffmpeg with lavfi/flite for synthetic speech")
    parser.add_argument("--video", action="store_true", help="also exercise upstream video decoding, separate from Aqua attachment support")
    args = parser.parse_args()
    if not 1 <= args.port <= 65535:
        parser.error("invalid local port")
    os.environ.update(AQUA_LLAMA_PORT=str(args.port), AQUA_CHAT_PROFILE="lfm3-omni-2b")
    import stream
    stream.PACKAGED_PERSONA = Path(__file__).with_name("persona.txt").read_text(encoding="utf-8").strip()
    probe = []
    stream.relay({"version": 2, "op": "probe"}, probe.append)
    if (probe[-1].get("profile") != "lfm3-omni-2b" or not probe[-1].get("ctx_size") or
            not all(probe[-1].get("input_modalities", {}).get(k) for k in ("audio", "vision"))):
        raise SystemExit("not the selected, healthy LFM3-Omni engine: " + json.dumps(probe))
    results = []

    def run(case, prompt, match, mime=None, raw=None):
        turn = [{"role": "user", "text": prompt}]
        start = time.monotonic()
        first = None
        events = []

        def append(event):
            nonlocal first
            if first is None and event.get("delta"):
                first = round((time.monotonic() - start) * 1000)
            events.append(event)

        try:
            encoded = base64.b64encode(raw).decode() if raw is not None else None
            if mime == "video/mp4":
                # No attachment entitlement for desktop video yet. Explicitly probe upstream, not a chat route.
                data = stream.request_body(turn, stream.PACKAGED_PERSONA, max_tokens=80, cache_prompt=False)
                data["messages"][-1]["content"] = [
                    {"type": "input_video", "input_video": {"data": encoded}},
                    {"type": "text", "text": prompt}]
                req = urllib.request.Request(stream.ORIGIN + "/v1/chat/completions", data=json.dumps(data).encode(),
                                             headers={"Content-Type": "application/json"})
                client = urllib.request.build_opener(urllib.request.ProxyHandler({}))
                with client.open(req, timeout=90) as reply:
                    stream.consume(reply, append)
            else:
                envelope = {"version": 2, "op": "media" if raw is not None else "chat",
                            "max_tokens": 80, "messages": turn}
                if raw is not None:
                    envelope["attachment"] = {"mime": mime, "data": encoded}
                stream.relay(envelope, append)
            answer = "".join(e.get("delta", "") for e in events)
            ok = events[-1].get("done") is True and bool(re.search(match, answer, re.I | re.S))
            row = {"case": case, "answer": answer, "complete": bool(events[-1].get("done")), "pass": ok}
        except (OSError, ValueError, KeyError, socket.timeout) as exc:
            row = {"case": case, "error": type(exc).__name__, "pass": False}
        row.update(firstMs=first, totalMs=round((time.monotonic()-start) * 1000))
        results.append(row)
        print(json.dumps(row, ensure_ascii=True), flush=True)

    run("aqua-text", "两颗贝壳加三颗，一共几颗？只写一个数字。", r"^\s*[5五][。.!！\s]*$")
    for color, rgb in [("red", (255, 0, 0)), ("blue", (0, 0, 255))]:
        run("aqua-image-" + color, "What color is shown? Answer with just the English color word.",
            rf"\b{color}\b", "image/png", color_png(rgb))
    with tempfile.TemporaryDirectory() as temp:
        directory = Path(temp)
        for n, (word, clock, digits, pair) in enumerate([("purple", "seven", "7", ("red", "blue")),
                                                         ("green", "five", "5", ("blue", "red"))]):
            sound = synthetic(args.ffmpeg, directory, n, f"The {word} door opens at {clock}")
            run("aqua-audio-" + word, "What color was the door in the audio? Give only the English color.",
                rf"\b{word}\b", "audio/wav", sound)
            if args.video:
                clip = synthetic(args.ffmpeg, directory, n, f"The number is {clock}", pair)
                run("engine-video-" + pair[0], "Give the first and last screen colors in order in English. "
                    "Then give the number spoken by the voice.", rf"{pair[0]}.*{pair[1]}.*(?:{digits}|{clock})",
                    "video/mp4", clip)
    print(json.dumps({"probe": probe[-1], "passed": sum(x["pass"] for x in results), "cases": len(results)}))
    return int(not all(x["pass"] for x in results))


if __name__ == "__main__":
    raise SystemExit(main())
