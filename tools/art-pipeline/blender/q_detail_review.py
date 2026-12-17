"""Build the private equal-scale Q 05 study plates using the art pipeline lock."""
from pathlib import Path
import json
import sys

from PIL import Image, ImageDraw, ImageFont

from q_contour import finish_sprite

BASE = Path(__file__).resolve().parents[3] / ".local"
ROOT = BASE / "reviews/chibi-detail-05"


def caption(canvas, x, y, label, large=False):
    font = ImageFont.truetype("msyhbd.ttc", 23 if large else 18)
    ImageDraw.Draw(canvas).text((x, y), label, anchor="mm", fill="#253966", font=font)


def place(board, image, x, y):
    image = image.convert("RGBA")
    board.paste(image, (x, y), image)


def visible_bounds(img):
    # The painted master has near-transparent specks outside its silhouette.
    return img.getchannel("A").point(lambda a: 255 if a > 80 else 0).getbbox()


def design_fit(src, height):
    img = src.convert("RGBA")
    img = img.crop(visible_bounds(img))
    return img.resize((round(height * img.width / img.height), height), Image.Resampling.LANCZOS)


def walk_image(i):
    out = ROOT / "walk"
    out.mkdir(exist_ok=True)
    src = ROOT / "walk-source" / f"{i:02d}.png"
    dst = out / src.name
    with Image.open(src) as image:
        if image.size != (1536, 1536) or image.mode != "RGBA":
            raise ValueError(f"Expected 1536px transparent render at frame {i}")
        frame = finish_sprite(image)
        bounds = visible_bounds(frame)
        if not bounds or min(bounds[:2]) <= 0 or max(bounds[2:]) >= 512:
            raise ValueError(f"Clipped or missing silhouette at frame {i}")
        frame.save(dst)
    return frame


def walk_sheet():
    reports = json.loads((ROOT / "walk-geometry.json").read_text(encoding="utf-8"))
    if len(reports) != 31 or [r["index"] for r in reports] != list(range(31)):
        raise ValueError("Expected a full 30-frame walk and the closing pose")
    sheet = Image.new("RGB", (6 * 270, 5 * 280), "#e5ebfa")
    for i in range(30):
        frame = Image.open(ROOT / "walk" / f"{i:02d}.png")
        x, y = i % 6 * 270, i // 6 * 280
        place(sheet, frame.resize((270, 270), Image.Resampling.LANCZOS), x, y)
        caption(sheet, x + 135, y + 19, f"{i:02d}")
    sheet.save(ROOT / "walk-sheet.png")


def main():
    look = {}
    for version in ("before", "after"):
        for view in ("front", "angle"):
            with Image.open(ROOT / version / (view + ".png")) as image:
                if image.size != (1536, 1536) or image.mode != "RGBA":
                    raise ValueError("Expected 1536px transparent renders")
                frame = finish_sprite(image)
                if frame.getchannel("A").getbbox() is None:
                    raise ValueError("Empty study")
                frame.save(ROOT / version / (view + "-512.png"))
                look[version, view] = frame

    board = Image.new("RGB", (1536, 1104), "#edf2fb")
    for r, view in enumerate(("front", "angle")):
        y = 552 * r
        if r == 0:
            bounds = visible_bounds(look["after", "front"])
            original = design_fit(Image.open(BASE / "source-assets/q/master.png"), bounds[3] - bounds[1])
            place(board, original, (512 - original.width) // 2, y + 20 + bounds[1])
            caption(board, 256, y + 48, "Q 版立绘 · 等高参照", True)
        else:
            original = Image.open(BASE / "sprite-build-03/q/raw_frames/clips/walk/walk_022.png")
            place(board, original, 0, y + 20)
            caption(board, 256, y + 48, "03 现行步态 · 水平正交", True)
        for j, (version, title) in enumerate((("before", "04 收尖版"), ("after", "05 精修试片"))):
            x = (j + 1) * 512
            place(board, look[version, view], x, y + 20)
            caption(board, x + 256, y + 48, title + (" · 正面" if not r else " · 斜侧"), True)
    board.save(ROOT / "compare.png")

    detail = Image.new("RGB", (1458, 1320), "#edf2fb")
    original = Image.open(BASE / "source-assets/q/master.png")
    design = json.loads((BASE / "references.json").read_text(encoding="utf-8-sig"))
    atlas = Image.open(design["q-design-sheet"])
    for j, label in enumerate(("Q 版参考", "04 收尖版", "05 精修试片")):
        caption(detail, 243 + j*486, 42, label, True)
    pairs = [
        ("angle", (672, 451, 1138, 828), original.crop((840, 408, 1230, 832))),
        ("front", (354, 724, 820, 1062), original.crop((142, 730, 758, 1190))),
        ("angle", (545, 1210, 1011, 1484), atlas.crop((1481, 365, 1659, 493))),
    ]
    y = 98
    for view, box, ref in pairs:
        h = box[3] - box[1]
        fitted = design_fit(ref, h)
        fitted.thumbnail((460, h))
        place(detail, fitted, (486 - fitted.width)//2, y + (h-fitted.height)//2)
        for j, ver in enumerate(("before", "after")):
            crop = Image.open(ROOT / ver / (view + ".png")).crop(box)
            place(detail, crop, 496 + 486*j, y)
        y += h + 42
    detail.crop((0, 0, detail.width, y)).save(ROOT / "detail.png")
    desktop = Image.new("RGB", (960, 337), "#182b46")
    images = [Image.open(BASE / "sprite-build-03/q/raw_frames/clips/walk/walk_022.png"),
              look["before", "angle"], look["after", "angle"]]
    for i, im in enumerate(images):
        place(desktop, im.resize((320, 320), Image.Resampling.LANCZOS), 320*i, 0)
        ImageDraw.Draw(desktop).text((320*i+160, 24), ("03", "04", "05")[i],
                                     font=ImageFont.truetype("msyhbd.ttc", 18), anchor="mm", fill="white")
    desktop.save(ROOT / "desktop.png")


if __name__ == "__main__":
    if "--walk" in sys.argv:
        for number in range(30):
            walk_image(number)
        walk_sheet()
    else:
        main()
