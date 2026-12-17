"""Build an original, tailless desktop sprite pack using only drawing primitives."""
import argparse
import json
import math
from pathlib import Path
import subprocess
import tempfile

from PIL import Image, ImageDraw

from pack_atlas import API_VERSION, DESKTOP_CLIPS, FORMAT_ID, validate_manifest


WIDTH, HEIGHT = 192, 252  # same aspect as the desktop surface
FLOOR = .829
COLS, ROWS = 10, 8
SCALE = 3
INK, BLUE, ICE = "#183d69", "#0879af", "#a9ffff"
GOLD, ROSE, CREAM = "#ffbd43", "#ff7190", "#fff4cc"
ID = "drop-demo"


def curve(a, b, c, d):
    return [
        tuple((1-t)**3*p + 3*(1-t)**2*t*q + 3*(1-t)*t*t*r + t**3*s
              for p, q, r, s in zip(a, b, c, d))
        for t in (i / 18 for i in range(19))
    ]


def ease(value):
    t = min(1, max(0, value))
    return t*t*(3 - 2*t)


class Canvas:
    """Draw in the manifest's design coordinates, antialias once per cell."""
    def __init__(self):
        self.image = Image.new("RGBA", (WIDTH*SCALE, HEIGHT*SCALE))
        self.pen = ImageDraw.Draw(self.image)

    def oval(self, x, y, w, h, color, edge=None, width=2):
        self.pen.ellipse(((x-w)*SCALE, (y-h)*SCALE, (x+w)*SCALE, (y+h)*SCALE),
                         color, edge, round(width*SCALE))

    def line(self, points, color=INK, width=2):
        self.pen.line([(x*SCALE, y*SCALE) for x, y in points], color,
                      width=round(width*SCALE), joint="curve")

    def shape(self, points, color, edge=None, width=2):
        self.pen.polygon([(x*SCALE, y*SCALE) for x, y in points], color)
        if edge:
            self.line([*points, points[0]], edge, width)

    def box(self, x, y, w, h, radius, color, edge=None):
        self.pen.rounded_rectangle((x*SCALE, y*SCALE, (x+w)*SCALE, (y+h)*SCALE),
                                   radius*SCALE, color, edge, 2*SCALE)

    def star(self, x, y, r, color=GOLD):
        points = [(x + math.sin(i*math.pi/5)*r*s, y - math.cos(i*math.pi/5)*r*s)
                  for i, s in enumerate([1, .56]*5)]
        self.shape(points, color, INK, 1.2)


def body(c, x, y, rx, ry, tip):
    # Broad lower belly, curved crest and a translucent-looking inner rim.
    def shell(scale, dy, color, edge=None):
        a, b = rx*scale, ry*scale
        peak = (x + tip, y + dy - 1.41*b)
        right, left, base = (x+a, y+dy), (x-a, y+dy), (x, y+dy+b)
        points = (curve(peak, (x+tip+2, y+dy-.92*b), (x+a, y+dy-.84*b), right)
                  + curve(right, (x+a, y+dy+.67*b), (x+.62*a, base[1]), base)
                  + curve(base, (x-.64*a, base[1]), (x-a, y+dy+.67*b), left)
                  + curve(left, (x-a, y+dy-.81*b), (x-.18*a, y+dy-.84*b), peak))
        c.shape(points, color, edge, 3.1)
    shell(1, 0, "#147ac7", INK)
    shell(.96, -1, "#52e8fb")
    shell(.925, .5, "#1bcbe5")
    for i in range(15):
        u = i/14
        c.oval(x, y + ry*(.08+.10*u), rx*(.88-.16*u), ry*(.77-.19*u),
               (round(60+113*u), round(219+31*u), round(241+9*u)))
    c.line(curve((x-.74*rx, y-.37*ry), (x-.69*rx, y-.52*ry),
                 (x-.43*rx, y-.69*ry), (x-.28*rx, y-.76*ry)), "white", 4.5)
    c.oval(x-.78*rx, y-.22*ry, 2.8, 4, "white")
    c.oval(x+tip-3, y-1.12*ry, 2.5, 3.5, "white")
    # A five-petal sea-daisy follows the crest.
    fx, fy = x+.58*rx, y-.79*ry
    for i in range(5):
        a = i*math.tau/5
        c.oval(fx+7*math.sin(a), fy-7*math.cos(a), 5.6, 5.6, CREAM, "#c67c34", 1.25)
    c.oval(fx, fy, 5, 5, GOLD, "#c67c34", 1.3)


def expression(c, x, y, pose, blink, wave):
    for side in (-1, 1):
        ex = x + side*21
        c.oval(x+side*32, y+10, 8, 4.2, "#ff9d9e")
        for dx in (-2, 2):
            c.line([(x+side*32+dx-1, y+12), (x+side*32+dx+1, y+8)], "#ff6794", 1.2)
        if blink or pose in ("nap", "success", "pet_head"):
            bend = 6 if pose == "nap" else -8
            c.line(curve((ex-7, y), (ex-4, y+bend), (ex+4, y+bend), (ex+7, y)), INK, 3)
        elif pose == "sulk":
            c.line([(ex-7, y+side*3), (ex+7, y-side*3)], INK, 3)
        else:
            c.oval(ex, y, 7.4, 10, INK)
            c.oval(ex, y+4, 4.8, 4, "#1968a9")
            c.oval(ex-2, y-4, 3, 3.3, "white")
            c.oval(ex+2, y+5, 1.8, 1.8, ICE)
    if pose in ("speaking", "eat", "success"):
        h = 4.5 + 2.8*wave if pose != "success" else 7
        c.oval(x, y+9, 6, h, "#87385d", INK)
        c.oval(x, y+9+h*.37, 3.2, max(.7, h*.34), ROSE)
    elif pose in ("poke_body", "drag_dangle", "nap"):
        c.oval(x, y+8, 3, 3.2+wave, "#80365a", INK, 1.5)
    else:
        bend = -5 if pose == "sulk" else 5
        c.line(curve((x-6, y+6), (x-4, y+6+bend), (x+4, y+6+bend), (x+6, y+6)), INK, 2.3)


def book(c, x, y, fold):
    w, h = 42-14*fold, 26-9*fold
    if fold > .96:
        c.box(x-w, y-h/2, 2*w, h, 4, "#c64071", INK)
        c.box(x-w+5, y-h/2+4, 2*w-6, h-8, 2, CREAM)
        c.line([(x-14, y), (x+w-4, y)], "#eab979", 1)
        c.line([(x-10, y-6), (x-10, y+8)], ROSE, 4)
        return
    for side in (-1, 1):
        right = x+side*w
        top = y-h*.46-8*(1-fold)
        c.shape([(x, y-h*.45), (right, top), (right, top+h+6), (x, y+h*.64)], "#d5527f", INK)
        c.shape([(x, y-h*.45), (right-3*side, top+2),
                 (right-3*side, top+6), (x, y-h*.45+5)], CREAM)
        c.star(x+w*.52*side, y+2, 5.6)


def frame(clip, index, count, loop):
    c = Canvas()
    t = index / (count if loop else count-1)
    phase, pulse = math.tau*t, math.sin(math.pi*t)
    wave = math.sin(phase)
    pose = clip.removesuffix("_in").removesuffix("_out")
    amount = ease(t) if clip.endswith("_in") else 1-ease(t) if clip.endswith("_out") else 1
    seated = amount if pose in ("sit", "read", "eat") else int(pose == "put_book")
    sleep = amount if pose == "nap" else 0
    bounce = -7*wave if pose == "walk" else -2*wave
    squash = .07*seated+.33*sleep
    if pose == "success":
        bounce -= 22*pulse
    if pose in ("pet_head", "poke_body"):
        squash += (.15 if pose == "pet_head" else -.11)*pulse
    if pose == "drag_dangle":
        squash -= .14
        bounce -= 5
    x, y = 96, 140+5*seated+20*sleep+bounce
    rx, ry = 62+20*squash, 58*(1-squash)
    if sleep:
        c.oval(x, 201, 74*sleep, 12*sleep, "#a39df5", INK)
    for side in (-1, 1):
        foot_x = x+side*(24+12*seated)+wave*(9 if pose == "walk" else 0)
        foot_y = 199 + bounce + (side*6*wave if pose == "walk" else 0)
        c.oval(foot_x, foot_y, 15, 9, GOLD, INK)
    body(c, x, y, rx, ry, 10+wave*5-(18 if pose == "walk" else 0))
    look_x = 9 if pose == "walk" else 5 if pose in ("thinking", "listening") else 0
    look_y = 3 if pose == "read" else -5 if pose == "thinking" else 0
    expression(c, x+look_x, y+look_y, pose, loop and index == count-2 and pose != "walk", wave)

    hands = [(x-53, y+22+2*wave), (x+53, y+22-2*wave)]
    if pose == "walk":
        hands = [(x-56, y+8+9*wave), (x+53, y+17-9*wave)]
        for i in range(2):
            c.oval(18+i*8, y+10+i*15+5*wave, 3+i, 3+i, ICE, BLUE, 1)
    elif pose == "thinking":
        hands[1] = (x+36, y+16)
        for i in range(3):
            r = 3+1.6*math.cos(phase-i)
            c.oval(119+i*13, 43-i*5, r, r, CREAM, INK, 1.2)
    elif pose in ("listening", "speaking"):
        hands[1] = (x+52, y-2 if pose == "listening" else y+10*wave)
        for i in range(3):
            h = 4+3*math.sin(phase-i)
            c.line([(159+i*7, y-34-h), (159+i*7, y-34+h)], BLUE, 3.4)
    elif pose == "working":
        c.box(55, 162, 82, 41, 5, "#6853a7", INK)
        c.box(48, 199, 96, 7, 3, "#aaa1ee", INK)
        c.star(96, 181, 7+wave)
        hands = [(47, 187+wave*3), (145, 187-wave*3)]
    elif pose in ("success", "pet_head"):
        hands = [(x+side*57, y+13-37*pulse) for side in (-1, 1)]
        if pose == "success":
            for side in (-1, 1):
                c.star(x+side*(59+12*pulse), y-55, 6+5*pulse)
        else:
            c.oval(90, 41-8*pulse, 7, 7, ROSE)
            c.oval(102, 41-8*pulse, 7, 7, ROSE)
            c.shape([(83, 42-8*pulse), (109, 42-8*pulse), (96, 56-8*pulse)], ROSE)
    elif pose == "poke_body":
        hands = [(x+side*(53+14*pulse), y+18-9*pulse) for side in (-1, 1)]
        c.star(32, y-45, 7+4*pulse)
    elif pose == "drag_dangle":
        hands = [(x+side*46, y+41+side*6*wave) for side in (-1, 1)]
    elif pose in ("read", "put_book"):
        placing = pose == "put_book"
        reach = ease(t/.83) if placing else 0
        bx, by = x+50*reach, y+38+18*reach
        fold = 1 if placing else 1-amount
        book(c, bx, by, fold)
        hands = [(bx+side*(36-14*fold), by+5-12*reach**5) for side in (-1, 1)]
    elif pose == "eat":
        by = y + 34 - 11*wave*amount
        c.oval(x, by, 21, 19, "#b96940", INK)
        c.oval(x, by-1, 18, 16, GOLD)
        for dx, dy in [(-9, 1), (0, -9), (7, 5), (10, -5), (-4, 8)]:
            c.oval(x+dx, by+dy, 2.5, 2.5, "#8f4736")
        hands = [(x-21, by+6), (x+21, by+6)]
    elif pose == "sulk":
        hands = [(x-9, y+30+wave), (x+9, y+30-wave)]
        c.line([(31, 92), (22, 86), (31, 80), (22, 74)], "#b3436b", 3)
    if sleep:
        c.box(34, 201-24*sleep, 124, 10+24*sleep, 12, "#7165c4", INK)
        for i in range(3):
            c.star(65+32*i, 205-12*sleep, 4*sleep+1)
        c.line([(142, 93), (155, 93), (142, 106), (155, 106)], BLUE, 3)
    for hx, hy in hands:
        c.oval(hx, hy, 10, 10.5, "#76f6fa", INK)
        c.oval(hx-2, hy-4, 3, 2, "white")
    return c.image.resize((WIDTH, HEIGHT), Image.Resampling.LANCZOS)


def generate(root: Path):
    root.mkdir(parents=True, exist_ok=True)
    final = root / ID
    if final.exists() or final.is_symlink():
        raise FileExistsError(f"{ID} already exists, choose a different output directory")
    pages = {name: Image.new("RGBA", (WIDTH*COLS, HEIGHT*ROWS)) for name in ("dew", "foam")}
    counts = dict.fromkeys(pages, 0)
    clips = {}
    for name in [c for c in DESKTOP_CLIPS if c != "tap_tail"] + ["put_book"]:
        loop = not name.endswith(("_in", "_out")) and name not in {"success", "pet_head", "poke_body", "put_book"}
        count = 16 if name == "walk" else 8 if name == "idle" else 6
        cells = []
        for i in range(count):
            page = "dew" if i % 2 == 0 else "foam"
            slot = counts[page]
            if slot >= COLS*ROWS:
                raise ValueError("Increase atlas capacity before adding new frames")
            left, top = (slot % COLS)*WIDTH, (slot // COLS)*HEIGHT
            pages[page].paste(frame(name, i, count, loop), (left, top))
            counts[page] += 1
            cells.append({"atlas": page, "rect": [left, top, WIDTH, HEIGHT],
                          "offset": [-WIDTH/2, -HEIGHT*FLOOR]})
        clips[name] = {
            "fps": 16 if name == "walk" else 4 if name in {"idle", "nap"} else 9,
            "facing": "side" if name == "walk" else "front", "mirrorable": True,
            "loop": loop, "pivot": [.5, FLOOR], "faceOverlay": "none", "frames": cells,
        }
        if name == "walk":
            clips[name]["gait"] = {
                "kind": "float", "direction": 1, "distance": .29,
                "samples": [{"floor": FLOOR, "travel": .29*i/count} for i in range(count)],
            }
    manifest = {
        "apiVersion": API_VERSION, "format": FORMAT_ID, "form": "q", "profile": "full",
        "character": {"id": ID, "displayName": "小水滴"}, "defaultClip": "idle",
        "designWidth": WIDTH, "designHeight": HEIGHT, "bounds": [0, 0, WIDTH, HEIGHT], "padding": 0,
        "hitZones": {"head": [.14, .12, .86, .58], "body": [.1, .58, .9, .9]},
        "clips": clips, "atlases": {},
    }
    # Assemble privately before publishing. mkdir(exist_ok=False) also guards
    # against a second generator finishing between our initial check and here.
    with tempfile.TemporaryDirectory(prefix=".drop-", dir=root) as stage:
        folder = Path(stage)
        masks = bytearray()
        for page, image in pages.items():
            filename = f"{page}.png"
            image.save(folder / filename)
            manifest["atlases"][page] = {"file": filename, "mime": "image/png",
                                        "width": image.width, "height": image.height}
            with Image.open(folder / filename) as decoded:
                masks.extend(decoded.getchannel("A").tobytes())
        validate_manifest(manifest, folder)
        path = folder / "manifest.json"
        path.write_text(json.dumps(manifest, ensure_ascii=False, indent=2), encoding="utf-8")
        subprocess.run(["node", Path(__file__).with_name("drop_check.mjs"), path], input=masks, check=True)
        final.mkdir()
        for file in [*(f"{page}.png" for page in pages), "manifest.json"]:
            with (final / file).open("xb") as output:
                output.write((folder / file).read_bytes())
    return final


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--out", type=Path, required=True, help="Parent directory for a new drop-demo pack")
    try:
        print(generate(parser.parse_args().out))
    except FileExistsError as error:
        parser.error(str(error))
