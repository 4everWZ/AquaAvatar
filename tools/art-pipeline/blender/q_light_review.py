"""Build local comparison plates and synchronised playback under the art lock."""

from __future__ import annotations

import json
import re
import sys
from pathlib import Path

from PIL import Image, ImageChops, ImageDraw, ImageFont

from q_contour import add_graded_contour

LOOKS = ("current", "painted", "soft")
LABELS = ("01   现版材质", "02   插画分色", "03   分色 + 独立柔光")
LIGHT = (243, 246, 254)
DARK = (27, 34, 56)
GROUPS = {"idle": "站姿", "book": "抬书、捧书、降低", "walk": "步态周期", "sit_in": "屈膝过渡"}


def get_frame(root, look, key):
    with Image.open(root / look / f"{key}.png") as src:
        if src.size != (1024, 1024) or src.mode != "RGBA":
            raise ValueError(f"{look}/{key} must be 1024px RGBA")
        return src.copy()


def artboard(frames, dark=False, crop=None):
    # The desktop viewport is 320 x 420. Its square sprite uses 320px plus 50px
    # above and below. For the 1:1 plate crop only the empty outer margins.
    w, h = (320, 420) if not crop else (crop[2] - crop[0], crop[3] - crop[1])
    bg, fg = (DARK, LIGHT) if dark else (LIGHT, DARK)
    board = Image.new("RGBA", (3*w, h), bg)
    draw = ImageDraw.Draw(board)
    font = ImageFont.truetype("msyhbd.ttc", 16 if not crop else 22)
    for n, image in enumerate(frames):
        if crop:
            board.alpha_composite(image.crop(crop), (n*w, 0))
        else:
            board.alpha_composite(image, (n*w, 50))
        draw.text((n*w+w//2, 34), LABELS[n], font=font, fill=fg, anchor="mm")
    return board.convert("RGB")


def compare_frames(root, key):
    frames = [get_frame(root, name, key) for name in LOOKS]
    for image in frames[1:]:
        delta = ImageChops.difference(frames[0].getchannel("A"), image.getchannel("A"))
        if delta.getextrema()[1] > 1:
            raise ValueError(f"Alpha coverage changed in {key}")
    if ImageChops.difference(frames[1], frames[2]).getbbox(alpha_only=False) is None:
        raise ValueError(f"Missing soft light in {key}")
    with Image.open(root / "light" / f"{key}.png") as layer:
        if layer.convert("L").getextrema()[1] == 0:
            raise ValueError(f"Empty light pass in {key}")
    return frames


def review_page(root, takes):
    """Local-only radio controls keep every column on the same sampled pose."""
    groups = {name: [] for name in GROUPS}
    for take in takes:
        groups["book" if take["clip"].startswith("read") else take["clip"]].append(take)
    cards = []
    for name, group in groups.items():
        if not group:
            continue
        choices = []
        if len(group) > 1:
            choices.append(("连播", f"{name}.png", ""))
        for i, take in enumerate(group, 1):
            key = take["key"]
            links = " ".join(f'<a href="{look}/{key}.png">{label}</a>'
                             for look, label in zip((*LOOKS, "light"), (*LABELS, "光照通道")))
            choices.append((str(i).zfill(2), f"frames/{key}.png", links))
        cards.append(f'<section><h2>{GROUPS[name]}</h2>')
        for i, (title, path, links) in enumerate(choices):
            uid = f"{name}-{i}"
            cards.append(f'<input type="radio" name="{name}" id="{uid}" {"checked" if not i else ""}>'
                         f'<label for="{uid}">{title}</label><figure>'
                         f'<img loading="lazy" src="{path}" alt="{GROUPS[name]} {title}" width="960" height="420">'
                         f'<figcaption>{links}</figcaption></figure>')
        cards.append("</section>")
    (root / "index.html").write_text("""<!doctype html><html lang="zh-CN"><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>Aqua · Chibi 材质对照</title>
<style>
body{margin:32px auto;padding:0 16px;max-width:960px;font:15px/1.7 'Microsoft YaHei',sans-serif;color:#1b2238}
h1{font-size:26px;margin:0}h2{font-size:19px;flex-basis:100%;margin:0 0 8px}
section{display:flex;flex-wrap:wrap;gap:6px;margin:32px 0}figure{display:none;order:1;margin:10px 0 0;width:100%}
img{display:block;width:100%;height:auto}figcaption{display:flex;gap:18px;flex-wrap:wrap;margin-top:8px}
input{position:absolute;opacity:0}label{cursor:pointer;padding:3px 8px;background:#edf2fb;border-radius:5px}
input:checked+label{color:white;background:#274eca}input:checked+label+figure{display:block}
input:focus-visible+label{outline:3px solid #faa525}a{color:#204cdf}
</style><body><h1>Aqua · Chibi 材质对照</h1>
<p>每列按 320 × 420 桌面窗口排版。点帧号停看，再点图下链接查看各路原图与独立光照。
阅读全程双手托书。步态仅看材质随动作的变化。屈膝末帧仍需复核。</p>
<a href="idle-detail.png">正面原尺寸对照</a>　<a href="read-detail.png">捧书原尺寸对照</a>
""" + "\n".join(cards) + "</body></html>", encoding="utf-8")


def deliver(root):
    takes = json.loads((root / "takes.json").read_text(encoding="utf-8"))
    (root / "frames").mkdir(exist_ok=True)
    rows, loops = [], {}
    for take in takes:
        key = take["key"]
        if not re.fullmatch(r"[a-z_]+_[0-9]+", key):
            raise ValueError("Invalid frame name")
        frames = compare_frames(root, key)
        previews = []
        for image in frames:
            sprite = add_graded_contour(image).resize((512, 512), Image.Resampling.LANCZOS)
            previews.append(sprite.resize((320, 320), Image.Resampling.LANCZOS))
        dark = take["clip"].startswith("read")
        board = artboard(previews, dark)
        board.save(root / "frames" / f"{key}.png")
        if key in ("idle_004", "read_003"):
            rows.append(board)
            artboard(frames, dark, (220, 106, 828, 980)).save(root / f"{take['clip']}-detail.png")
        if take["clip"] == "idle":
            continue
        group = "book" if take["clip"].startswith("read") else take["clip"]
        loops.setdefault(group, []).append((board, 1000 / take["fps"]))
    sheet = Image.new("RGB", (960, len(rows)*420))
    for i, row in enumerate(rows):
        sheet.paste(row, (0, i*420))
    sheet.save(root / "desktop.png")
    for group, entries in loops.items():
        if len(entries) < 2:
            continue
        boards, durations = zip(*entries)
        boards[0].save(root / f"{group}.png", save_all=True, append_images=boards[1:],
                       duration=list(durations), loop=0)
    review_page(root, takes)
    print(f"Compared {len(takes)} poses, three looks and isolated diffuse passes.")


if __name__ == "__main__":
    deliver(Path(sys.argv[1]))
