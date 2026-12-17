"""Downsample validated Q 06 motion renders and build a local inspection sheet."""
import json
from pathlib import Path

from PIL import Image

from q_contour import add_graded_contour

ROOT = Path(__file__).resolve().parents[3] / ".local/reviews/tail-06/chibi"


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


def main(reader=convert):
    reports = json.loads((ROOT / "geometry.json").read_text(encoding="utf-8"))
    if [r["index"] for r in reports] != list(range(31)):
        raise ValueError("Missing support or seam checks")
    sheet = Image.new("RGB", (6 * 260, 5 * 260), "#f8f8ff")
    for i in range(30):
        frame = reader(i)
        reduced = frame.resize((260, 260), Image.Resampling.LANCZOS)
        sheet.paste(reduced, ((i % 6) * 260, (i // 6) * 260), reduced)
    sheet.save(ROOT / "motion-sheet.png")


if __name__ == "__main__":
    main()
