"""Pack the Mature front view, including its own tail, in one coordinate frame."""

import json
from pathlib import Path
import sys
from tempfile import TemporaryDirectory

from PIL import Image, ImageChops, ImageDraw, ImageFilter

from preflight import ConfigError
from reading_layers import LOCAL, local_path, source_image


MARKER = {"format": "aqua-standing-portrait", "apiVersion": 1}
WORK = "standing/v2"
MODEL = "reading/a3/atlas/aqua-model-02.png"
TARGET = f"{WORK}/rig-assets/mature/png"
CANVAS = (1664, 2496)
FRONT = (30, 50, 430, 950)
# The expression sources are 4x renders of the same 256px crop at (74, 53).
EYES = ((353, 425, 481, 519), (509, 375, 638, 470))
MOUTH = ((457, 502, 581, 584),)


def _plate(rgb, mask):
    # A common crop, scale and translation for every part, including the flukes.
    image = rgb.crop(FRONT)
    image.putalpha(mask.crop(FRONT))
    result = Image.new("RGBA", CANVAS)
    result.paste(image.resize((1080, 2430), Image.Resampling.LANCZOS), (181, 15))
    return result


def _expression(src, regions):
    if src.size != (1024, 1024):
        raise ValueError("expression is not registered to the face crop")
    mask = Image.new("L", src.size)
    draw = ImageDraw.Draw(mask)
    for box in regions:
        draw.ellipse(box, fill=255)
    patch = src.copy()
    patch.putalpha(mask.filter(ImageFilter.GaussianBlur(7)))
    result = Image.new("RGBA", CANVAS)
    result.paste(patch.resize((691, 691), Image.Resampling.LANCZOS), (300, 23))
    return result


def layers(root: Path):
    model = source_image(root, MODEL)
    actor, tail = (source_image(root, f"{WORK}/{name}.png").convert("L")
                   for name in ("actor", "tail"))
    if not model.size == actor.size == tail.size == (1536, 1024):
        raise ValueError("model sheet and masks must use the same native canvas")
    if ImageChops.subtract(tail, actor).getbbox():
        raise ValueError("tail exceeds the front silhouette")
    body = ImageChops.subtract(actor, tail)
    for matte, bounds in ((body, (40, 54, 380, 944)), (tail, (170, 582, 430, 940))):
        box = matte.getbbox()
        if not box or box[0] < bounds[0] or box[1] < bounds[1] or box[2] > bounds[2] or box[3] > bounds[3]:
            raise ValueError("mask extends outside the registered standing layer")
    # Check the shaft behind the calf and the two flukes by the heels.
    if any(tail.getpixel(p) < 128 for p in ((251, 665), (278, 757), (234, 882), (361, 881))):
        raise ValueError("standing tail landmarks are missing")

    def face(name, regions):
        return _expression(source_image(root, f"{WORK}/{name}.png"), regions)

    figure = _plate(model, actor)
    # Split *after* resampling. Resizing two adjacent mattes independently
    # opens a translucent seam along the calf and the front shoe. Duplicate
    # a few opaque pixels under the fixed edge to cover texture filtering.
    alpha = figure.getchannel("A")
    # Assign antialiased exterior pixels to the moving silhouette too.
    outside = ImageChops.subtract(tail.crop(FRONT).filter(ImageFilter.MaxFilter(9)),
                                  body.crop(FRONT).point(lambda a: 255 if a else 0))
    mask = ImageChops.lighter(tail.crop(FRONT), outside).resize((1080, 2430), Image.Resampling.NEAREST)
    select = Image.new("L", CANVAS)
    select.paste(mask.point(lambda a: 255 if a else 0), (181, 15))
    underlap = ImageChops.multiply(select.filter(ImageFilter.MaxFilter(7)),
                                  alpha.point(lambda a: 255 if a == 255 else 0))
    shaft = figure.copy()
    shaft.putalpha(ImageChops.lighter(underlap, ImageChops.multiply(alpha, select)))
    figure.putalpha(ImageChops.subtract(alpha, select))
    # Derive the wide smile from the unmodified front view before closing the mouth.
    smile = figure.copy()
    smile.putalpha(_expression(Image.new("RGBA", (1024, 1024)), MOUTH).getchannel("A"))
    figure.alpha_composite(face("calm", MOUTH))
    return [shaft, face("blink", EYES), figure,
            face("talk", MOUTH), smile, face("half", EYES)]


def build(root: Path):
    directory = local_path(root, TARGET)
    if directory.exists():
        marker = local_path(directory, "01.reading.json")
        if not marker.is_file() or json.loads(marker.read_text(encoding="utf-8")) != MARKER:
            raise ValueError("refusing to overwrite another rig")
    plates = layers(root)
    directory.parent.mkdir(parents=True, exist_ok=True)
    with TemporaryDirectory(dir=directory.parent) as scratch:
        for idx, plate in enumerate(plates, 1):
            plate.save(Path(scratch) / f"{idx:02}.png")
        (Path(scratch) / "01.reading.json").write_text(json.dumps(MARKER) + "\n", encoding="utf-8")
        directory.mkdir(exist_ok=True)
        for path in Path(scratch).iterdir():
            path.replace(local_path(directory, path.name))
    review = local_path(root, f"{WORK}/review")
    review.mkdir(exist_ok=True)
    rest = Image.alpha_composite(plates[0], plates[2])
    for name, patch in (("stand", None), ("blink", 1), ("speak", 3), ("smile", 4), ("half", 5)):
        frame = rest if patch is None else Image.alpha_composite(rest, plates[patch])
        frame.crop((170, 35, 1230, 2425)).resize((424, 956), Image.Resampling.LANCZOS).save(
            local_path(review, name + ".png"))


if __name__ == "__main__":
    try:
        build(LOCAL)
    except (ConfigError, OSError, TypeError, ValueError) as exc:
        print(f"Cannot register standing portrait ({type(exc).__name__}).", file=sys.stderr)
        raise SystemExit(1)
    print("Packed six Mature standing layers from the same front view.")
