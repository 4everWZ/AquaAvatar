"""Line-oriented transport for the explicit window-edge development check only.

One already-authorized SSH session, fixed loopback model, no listeners or stored prompts.
Opening the channel runs a model identity GET, not a completion. EOF ends the session.
"""
import json
import os
import sys
import threading
import urllib.request

BASE = "http://127.0.0.1:18082/v1/"
MAX_LINE = 8192


def infer(payload):
    req = urllib.request.Request(BASE + "chat/completions",
        data=json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode(),
        headers={"Content-Type": "application/json"})
    text, stopped, ended = "", False, False
    with urllib.request.urlopen(req, timeout=4) as response:
        while True:
            line = response.readline(MAX_LINE + 1)
            if not line:
                break
            if len(line) > MAX_LINE:
                raise ValueError("oversized SSE")
            if not line.startswith(b"data:"):
                continue
            raw = line[5:].strip()
            if raw == b"[DONE]":
                ended = True
                break
            for c in json.loads(raw).get("choices", []):
                delta, finish = c.get("delta", {}).get("content") or "", c.get("finish_reason")
                if stopped and (delta or finish is not None):
                    raise ValueError("unexpected continuation")
                text += delta
                if len(text.encode()) > 128:
                    raise ValueError("invalid decision size")
                if finish is not None:
                    if finish != "stop":
                        raise ValueError("incomplete")
                    stopped = True
    if not (stopped and ended):
        raise ValueError("incomplete SSE")
    return text


def serve(inp, emit, decide):
    emit({"event": "ready", "protocol": 1})
    expected = 1
    while expected <= 16:
        line = inp.readline(MAX_LINE + 1)
        if not line:
            return
        if len(line) > MAX_LINE or not line.endswith(b"\n"):
            return
        try:
            q = json.loads(line)
            if set(q) != {"id", "payload"} or type(q["id"]) is not int or q["id"] != expected:
                return
            p = q["payload"]
            if (p["max_tokens"] != 16 or p["stream"] is not True or
                p["response_format"]["json_schema"]["schema"]["properties"]["action"]["enum"] != ["ignore", "glance"]):
                return
            answer = decide(p)
            emit({"event": "done", "id": expected, "raw": answer})
        except (OSError, ValueError, TypeError, KeyError):
            emit({"event": "error", "id": expected})
            return
        expected += 1


if __name__ == "__main__":
    # Independent fuse if a disconnected client cannot deliver EOF promptly.
    limit = threading.Timer(100, lambda: os._exit(0))
    limit.daemon = True
    limit.start()
    with urllib.request.urlopen(BASE + "models", timeout=3) as response:
        if not any(m.get("id") == "aqua-lfm3-omni-2b" for m in json.load(response)["data"]):
            raise SystemExit(2)
    serve(sys.stdin.buffer, lambda v: print(json.dumps(v, separators=(",", ":")), flush=True), infer)
