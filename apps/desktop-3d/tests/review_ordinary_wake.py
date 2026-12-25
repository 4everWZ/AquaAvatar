"""Blind review of durable private ordinary-wake stage captures, at native pixels.

This consumes the existing observer, not the live window. A later aborted stage
cannot invalidate an earlier complete capture; an incomplete one cannot pass.
The output is a sequence of actual stills, never interpolated or called video.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import math
from pathlib import Path
import re
import secrets
from PIL import Image, ImageDraw

SCHEMA = "aqua-own-wake-stream-v1"
REVIEW_LABELS = ("nap", "open", "rise", "stand", "rest")
REQUIRED = {"nap", "open", "stand", "rest", "rest2"}
HEX = re.compile(r"^[0-9a-f]{64}$")
PNG = re.compile(r"^[A-Za-z0-9_-]+\.png$")


def need(condition, message):
    if not condition:
        raise ValueError(message)


def finite(value):
    return type(value) in (int, float) and math.isfinite(value)


def regular(path, limit):
    return path.is_file() and not path.is_symlink() and 0 < path.stat().st_size <= limit


def stream_rows(root):
    path = root / "capture.jsonl"
    need(root.is_dir() and not root.is_symlink() and regular(path, 48_000_000),
         "Missing bounded private capture")
    with path.open("rb") as stream:
        for line in stream:
            # A crash can interrupt the next record, but not an earlier durable
            # completion. A malformed finished line is a corrupt evidence file.
            if not line.endswith(b"\n"):
                break
            need(len(line) <= 1_000_000, "Unbounded capture row")
            row = json.loads(line)
            need(row.get("schema") == SCHEMA, "Unexpected capture schema")
            yield row


def image_file(root, frame):
    name = frame["file"]
    need(isinstance(name, str) and PNG.fullmatch(name), "Unsafe capture file name")
    path = root / name
    need(regular(path, 4_000_000), "Missing own PNG: " + name)
    image = Image.open(path)
    try:
        r = frame["raster"]
        need(image.format == "PNG" and image.mode == "RGBA" and
             image.size == (r["width"], r["height"]), "Wrong actual raster")
        image.load()
        lo, hi = image.getchannel("A").getextrema()
        need(lo == 0 and hi > 12, "Blank/opaque capture")
        # The capture is deliberately linked to its exact submitted raster:
        # a different frame with the same dimensions is not interchangeable.
        need(HEX.fullmatch(frame["sha256"]) and
             hashlib.sha256(path.read_bytes()).hexdigest() == frame["sha256"],
             "Capture image no longer matches its record")
        return image.copy()
    finally:
        image.close()


def read_stage(root, stage, *, allow_offline_fixture=False):
    root = Path(root)
    rows = list(stream_rows(root))
    need(rows and rows[0]["kind"] == "run" and
         sum(r["kind"] == "run" for r in rows) == 1, "Missing unique run identity")
    run = rows[0]
    need(not run.get("offlineFixture", False) or allow_offline_fixture,
         "Offline fixture is not a new ordinary capture")
    need(run["argv"] == [] and HEX.fullmatch(run["exeSha256"]) and
         re.fullmatch(r"[0-9a-f]{7,40}", run["source"]) and
         re.fullmatch(r"[0-9a-f]{32}", run["buildId"]), "Not ordinary sealed launch")
    local = [r for r in rows[1:] if r.get("stage") == stage]
    starts = [r for r in local if r["kind"] == "stage"]
    receipts = [r for r in local if r["kind"] == "receipt"]
    ends = [r for r in local if r["kind"] == "complete"]
    need(len(starts) == len(receipts) == len(ends) == 1 and
         local[0] is starts[0] and local[-1] is ends[0], "Stage incomplete or repeated")
    need(not any(r["kind"] == "failure" for r in local), "Stage recorded as failed")
    form, side = starts[0]["form"], starts[0]["side"]
    need(form in ("chibi", "mature") and side in ("L", "R") and
         all((r["form"], r["side"]) == (form, side) for r in local),
         "Mixed stage identity")
    receipt = receipts[0]["receipt"]
    need(receipt["accepted"] is True and receipt["woke"] is True and
         receipt["detail"]["side"] == side and receipt["detail"]["region"] in ("sleeve", "shoulder")
         and finite(receipt["at"]) and type(receipt["revision"]) is int,
         "No accepted visible sided wake")
    captures, samples, last = {}, {}, None
    for row in local:
        if row["kind"] == "sample":
            sample = row["row"]
            draw = row["draw"]
            need(type(draw) is int and sample["draw"] == draw and sample["confirmed"] is True and sample["actualVisible"] is True and
                 all(finite(sample[k]) for k in ("at", "body")) and
                 (last is None or (draw > last[0] and sample["at"] > last[1] and sample["body"] >= last[2])),
                 "Stale or nonmonotonic submitted sample")
            samples[draw] = sample
            last = draw, sample["at"], sample["body"]
        elif row["kind"] == "frame":
            label = row["label"]
            need(label not in captures, "Repeated frame label")
            captures[label] = row
    need(REQUIRED <= set(ends[0]["requiredFrames"]) <= set(captures) and
         set(ends[0]["frames"]) == {v["file"] for v in captures.values()},
         "Missing required actual review frames")
    selected = {k: captures[k] for k in (*REVIEW_LABELS, "rest2") if k in captures}
    images, owner, last_draw = {}, None, -1
    for label, frame in selected.items():
        s = samples.get(frame["draw"])
        own = frame["owner"]
        identity = tuple(own[k] for k in ("form", "modelSha256", "epoch", "meshEpoch",
                                          "rendererId", "sourceOwner"))
        need(own["form"] == form and own["modelSha256"] == run["models"][form] and
             HEX.fullmatch(own["modelSha256"]) and (owner is None or identity == owner),
             "Changed actual model/renderer during review")
        need(s and s["at"] == frame["at"] and s["body"] == frame["body"] and
             (s["form"], s["modelSha256"], s["epoch"], s["meshEpoch"], s["rendererId"], s["sourceOwner"]) == identity and
             s["raster"] == frame["raster"] and frame["draw"] > last_draw,
             "Frame does not match its recorded successful submission")
        # The current renderer already owns the immediate idle activity while
        # the host poll can still publish the preceding sleep revision during
        # visible lid opening / rise. Never require a false synchronized poll.
        revision = receipt["revision"]
        allowed = {revision} if label == "nap" else ({revision, revision+1} if label in ("open", "rise") else {revision+1})
        plan = s["plan"]
        activity, support = ("nap","floor") if label == "nap" else ("idle","feet")
        need(s["revision"] in allowed and plan["activity"] == activity and plan["support"] == support and
             plan["status"] == "selected" and plan["receipt"] is True and plan["object"] is None,
             "Frame belongs to a different life/actual activity owner")
        owner, last_draw = identity, frame["draw"]
        images[label] = image_file(root, frame)
    need(selected["nap"]["at"] <= receipt["at"] < selected["open"]["at"] < selected["stand"]["at"]
         and ("rise" not in selected or selected["open"]["at"] < selected["rise"]["at"] < selected["stand"]["at"]),
         "Wrong actual wake sequence")
    return {"root": root, "stage": stage, "form": form, "side": side, "run": run,
            "receipt": receipt, "frames": selected, "images": images}


def review(a, b, out, *, same_package_sides=True):
    need(a["form"] == b["form"], "Compare each character form separately")
    if same_package_sides:
        # Separate opposite-side sessions must still exercise the same actual
        # executable and model, not similarly named or rebuilt candidates.
        def package(take):
            run = take["run"]
            return (run["source"], run["buildId"], run["exeSha256"],
                    run["models"][take["form"]])
        need(package(a) == package(b), "Different sealed package; explicit ablation required")
        need({a["side"], b["side"]} == {"L", "R"}, "Opposite accepted sides required")
    need(not any(take["run"].get("offlineFixture") for take in (a,b)),
         "Offline fixture is not reviewable as a new paired trial")
    takes = [a, b]
    if secrets.randbits(1):
        takes.reverse()
    labels = [k for k in REVIEW_LABELS if all(k in take["images"] for take in takes)]
    images = [take["images"][k] for take in takes for k in labels]
    need(len({im.size for im in images}) == 1, "Different native raster; no scaling")
    dpi = [take["frames"][k]["raster"]["dpr"] for take in takes for k in labels]
    need(all(finite(d) and 0 < d == dpi[0] for d in dpi), "Different actual DPI")
    w, h = images[0].size
    boxes = [im.getchannel("A").point(lambda x: 255 if x > 12 else 0).getbbox() for im in images]
    need(all(boxes), "No visible subject in review")
    crop = (max(0, min(x[0] for x in boxes)-12), max(0, min(x[1] for x in boxes)-12),
            min(w, max(x[2] for x in boxes)+12), min(h, max(x[3] for x in boxes)+12))
    cw, ch = crop[2]-crop[0], crop[3]-crop[1]
    out = Path(out)
    out.mkdir(exist_ok=False)
    key = {"scope": "Actual submitted stills, one native common crop; neither interpolated video nor display FPS.",
           "comparison": "same-package-opposite-sides" if same_package_sides else "explicit-ablation",
           "form": a["form"], "nativeRaster": [w,h], "crop": list(crop), "dpr": dpi[0], "order": {}}
    for name, take in zip("AB", takes):
        key["order"][name] = {
            "source": take["run"]["source"], "buildId": take["run"]["buildId"],
            "side": take["side"], "stage": take["stage"], "capture": str(take["root"]),
            "frames": {k: {"file": f["file"], "draw": f["draw"],
                           "actualAfterReceiptMs": f["at"] - take["receipt"]["at"]}
                       for k, f in take["frames"].items()}}
    for n, k in enumerate(labels, 1):
        board = Image.new("RGB", (2*cw+12,ch+52), "#25313f")
        draw = ImageDraw.Draw(board)
        for i, take in enumerate(takes):
            x = i*(cw+12)
            panel = Image.new("RGBA", (cw,ch), "#354150")
            panel.alpha_composite(take["images"][k].crop(crop))
            board.paste(panel.convert("RGB"), (x,30))
            ms = take["frames"][k]["at"] - take["receipt"]["at"]
            draw.text((x+8,10), f"{'AB'[i]}   actual {ms/1000:+.3f}s", fill="white")
        draw.text((8,ch+34), f"{k}   |   actual native stills, no mirroring or rescale", fill="#e3eaf0")
        board.save(out/f"{n:02d}-{k}.png")
    (out/"blind-key.json").write_text(json.dumps(key, ensure_ascii=False, indent=2), encoding="utf8")
    return key


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("a", type=Path)
    parser.add_argument("a_stage")
    parser.add_argument("b", type=Path)
    parser.add_argument("b_stage")
    parser.add_argument("out", type=Path)
    parser.add_argument("--ablation", action="store_true", help="Explicit same-form variant/control comparison rather than two sides of the same sealed package.")
    p = parser.parse_args()
    reviews = (Path(__file__).resolve().parents[3]/".local/reviews").resolve(strict=True)
    need(all(x.resolve().is_relative_to(reviews) and x.resolve() != reviews
             for x in (p.a,p.b,p.out)), "Review files must stay in private review workspace")
    review(read_stage(p.a,p.a_stage), read_stage(p.b,p.b_stage), p.out,
           same_package_sides=not p.ablation)
    print("Actual original-pixel review boards:", p.out)
    print("Keep blind-key.json separate until the reviewer records a choice.")


if __name__ == "__main__":
    main()
