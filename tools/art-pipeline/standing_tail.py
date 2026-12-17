"""Register the approved grounded reading tail for the desktop Mature fallback."""

import json
from math import dist
from pathlib import Path
import sys
from tempfile import NamedTemporaryFile

from PIL import Image

from preflight import ConfigError, read_json
from reading_layers import DEFAULT_OUTPUT, LOCAL, local_path, point, rect, source_image


MARKER = {"format": "aqua-standing-tail", "apiVersion": 1}
TARGET = "rig-assets/mature/png"
CANVAS = (1664, 2496)
SOURCE = (1024, 1536)
STATURE = 2412 - 144  # soles to hair cap, excluding the headband and loose tuft


def register(plate: Image.Image, tail: dict) -> Image.Image:
    """Uniform scale and translation only. Keep the original fork and both flukes."""
    alpha = plate.getchannel("A")
    if alpha.getextrema()[0] or not alpha.getbbox():
        raise ValueError("tail needs a transparent surround and visible pigment")
    # Both illustrations use a 2:3 artboard. Keep the approved design scale
    # and the whole footprint, with the upper shaft hidden behind the skirt.
    scale = CANVAS[1] / SOURCE[1]
    width, height = round(plate.width * scale), round(plate.height * scale)
    left, top = 1658 - width, 2418 - height
    if left < 720 or top < 1080:
        raise ValueError("tail proportions require a different standing registration")
    x, y, right, bottom = rect(tail["rect"], SOURCE)
    if (right - x, bottom - y) != plate.size:
        raise ValueError("reading tail dimensions disagree with the manifest")
    path = [point(p, SOURCE) for p in tail["path"]]
    contact = point(tail["ground"], SOURCE)
    if not 3 <= len(path) <= 8 or not path[0][1] < path[-2][1] < path[-1][1] < contact[1]:
        raise ValueError("expected a grounded reading tail")
    path.append(contact)
    length = scale * sum(dist(a, b) for a, b in zip(path, path[1:]))
    if not 0.55 <= length / STATURE <= 0.67:
        raise ValueError("tail centre line falls outside the adult proportions")
    image = Image.new("RGBA", CANVAS)
    image.paste(plate.resize((width, height), Image.Resampling.LANCZOS), (left, top))
    neck = round(top + (path[-3][1] - y) * scale)
    if not 1950 <= neck <= 2130 or not 1200 <= top + (path[0][1] - y) * scale <= 1400:
        raise ValueError("tail does not fit the standing pelvis and fork")
    fluke = image.getchannel("A").crop((0, neck, *CANVAS)).point(lambda a: 255 if a >= 128 else 0).getbbox()
    if not fluke or (fluke[2] - fluke[0]) < 0.33 * STATURE or fluke[3] + neck < 2390:
        raise ValueError("standing flukes need a broad span and floor contact")
    return image


def build(root: Path) -> None:
    manifest = read_json(local_path(root, f"{DEFAULT_OUTPUT}/manifest.json"), "reading manifest")
    if (not isinstance(manifest, dict) or manifest.get("format") != "aqua-reading-portrait"
            or manifest.get("apiVersion") != 1 or (manifest["width"], manifest["height"]) != SOURCE):
        raise ValueError("unsupported reading manifest")
    tail, = [layer for layer in manifest["layers"] if layer["id"] == "tail"]
    if tail["file"] != "tail.png":
        raise ValueError("expected the approved tail plate")
    plate = source_image(root, f"{DEFAULT_OUTPUT}/tail.png")
    image = register(plate, tail)
    output = local_path(root, f"{TARGET}/01.png")
    marker = local_path(root, f"{TARGET}/01.reading.json")
    if marker.exists():
        if read_json(marker, "standing tail marker") != MARKER:
            raise ValueError("unknown standing tail marker")
    elif output.exists():
        raise ValueError("refusing to replace an unmarked asset")
    output.parent.mkdir(parents=True, exist_ok=True)
    # A failed write must never leave a partially encoded PNG in the pack.
    with NamedTemporaryFile(dir=output.parent, delete=False) as temp:
        scratch = Path(temp.name)
    try:
        image.save(scratch, format="PNG")
        if not marker.exists():
            marker.write_text(json.dumps(MARKER) + "\n", encoding="utf-8")
        scratch.replace(output)
    finally:
        scratch.unlink(missing_ok=True)


if __name__ == "__main__":
    try:
        build(LOCAL)
    except (ConfigError, IndexError, KeyError, OSError, TypeError, ValueError) as exc:
        print(f"Cannot register the local standing tail ({type(exc).__name__}).", file=sys.stderr)
        raise SystemExit(1)
    print("Registered the grounded Mature tail at 1664 x 2496.")
