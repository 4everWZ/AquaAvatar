"""Downsample validated Q 07 motion renders and build a local inspection sheet."""
import json
from pathlib import Path

from PIL import Image

from q_contour import add_graded_contour

ROOT = Path(__file__).resolve().parents[3] / ".local/reviews/tail-07/chibi"


def convert(i):
    name = f"{i:02d}.png"
    with Image.open(ROOT / "motion-source" / name) as image:
        if image.mode != "RGBA" or image.size != (1152, 1152):
            raise ValueError(f"Incorrect render at frame {i}")
        result = add_graded_contour(image, motion=True).resize((512, 512), Image.Resampling.BICUBIC)
    bounds = result.getchannel("A").point(lambda v: 255 if v > 80 else 0).getbbox()
    if not bounds or min(bounds[:2]) <= 0 or max(bounds[2:]) >= 512:
        raise ValueError(f"Empty or clipped silhouette at frame {i}")
    dst = ROOT / "motion"
    dst.mkdir(exist_ok=True)
    result.save(dst / name)
    return result


def projected_lift(frame):
    # Measure the visible upturn against the planted leaf, in the 52-degree view.
    a = frame.getchannel("A").point(lambda v: 255 if v > 95 else 0).crop((330, 414, 512, 512))
    bounds = a.getbbox()
    if not bounds or bounds[2] < 4:
        raise ValueError("Missing projected tail")
    right, floor = bounds[2:]
    tip = a.crop((right-4, 0, right, a.height)).getbbox()
    return floor-tip[3]


def main(reader=convert):
    reports = json.loads((ROOT / "geometry.json").read_text(encoding="utf-8"))
    if [r["index"] for r in reports] != list(range(31)):
        raise ValueError("Missing support or seam checks")
    for r in reports:
        if len(r["support"]) != 2 or any(p["faces"] < 1 or p["area_mm2"] <= 0 for p in r["support"]):
            raise ValueError(f"Missing a contact patch at {r['index']}")
        if abs(r["lateral_mm"] / 1000 - r["anchor_m"][0] - r["dx_m"]) > 1.e-6:
            raise ValueError(f"Independent drag did not reach the split at {r['index']}")
    if any(b["travel_m"] <= a["travel_m"] for a, b in zip(reports, reports[1:])):
        raise ValueError("Travel must increase with each step")
    if max(r["dy_m"]*r["px_per_m"] for r in reports) < 1:
        raise ValueError("No visible ground drag")
    sheet = Image.new("RGB", (6 * 260, 5 * 260), "#f8f8ff")
    for i in range(30):
        frame = reader(i)
        if projected_lift(frame) < 5:
            raise ValueError(f"Tip lift no longer visible in the 512 px walk at {i}")
        reduced = frame.resize((260, 260), Image.Resampling.LANCZOS)
        sheet.paste(reduced, ((i % 6) * 260, (i // 6) * 260), reduced)
    sheet.save(ROOT / "motion-sheet.png")


if __name__ == "__main__":
    main()
