"""Register and pack approved local reading plates without changing their source files.

The private recipe uses .local-relative source names. 'crop' is an optional
source [x, y, w, h]. 'target' places that crop on the design canvas. All other
coordinates (seat anchor, joint paths, keep/erase polygons) use canvas pixels.
Each layer takes one source, or a list of plates in back-to-front order. The
default body includes the hands, book and resting face. Expression plates
replace only their feathered eye/mouth regions when selected by the player.
"""

from __future__ import annotations

import argparse
import hashlib
import json
from pathlib import Path
import re
import sys

from PIL import Image, ImageChops, ImageDraw, ImageFilter

from assess_layers import compare_pixels, compare_support, read_raster
from pack_atlas import ALPHA_THRESHOLD, DEFAULT_PADDING
from preflight import ConfigError, ROOT, read_json


LOCAL = ROOT / ".local"
DEFAULT_OUTPUT = "reading/mature/reading"
PORTRAIT = "reading/mature-reading.png"
OVERLAYS = {"eyes_up", "eyes_half", "eyes_closed", "mouth_open", "mouth_small"}
MOVING = re.compile(r"(?:tail|(?:front|back)_hair(?:_[a-z0-9]+)?)")
FORMATS = {".png": "PNG", ".webp": "WEBP", ".jpg": "JPEG", ".jpeg": "JPEG"}


def local_path(root: Path, value: str) -> Path:
    """Keep private assets below the local root, including on Windows."""
    if not isinstance(value, str) or not value or ":" in value or "\\" in value:
        raise ValueError("expected a local relative filename")
    name = Path(value)
    if name.anchor or ".." in name.parts or not name.parts:
        raise ValueError("unsafe local filename")
    path = root.resolve() / name
    if path.resolve() != path:
        raise ValueError("linked files and directories are not supported")
    return path


def source_image(root: Path, name: str) -> Image.Image:
    path = local_path(root, name)
    fmt = FORMATS.get(path.suffix.lower())
    if not fmt or not path.is_file() or path.stat().st_size > 64 * 1024**2:
        raise ValueError("invalid or missing portrait plate")
    image, _, _ = read_raster(path.read_bytes(), fmt)
    return image


def numbers(value, count: int) -> bool:
    return isinstance(value, list) and len(value) == count and all(type(v) is int for v in value)


def point(value, size: tuple[int, int]) -> tuple[int, int]:
    if not numbers(value, 2) or not (0 <= value[0] < size[0] and 0 <= value[1] < size[1]):
        raise ValueError("anchor, path or mask point outside the design canvas")
    return tuple(value)


def rect(value, size: tuple[int, int]) -> tuple[int, int, int, int]:
    if not numbers(value, 4):
        raise ValueError("expected an integer [x, y, w, h] rectangle")
    x, y, w, h = value
    if x < 0 or y < 0 or min(w, h) < 1 or x + w > size[0] or y + h > size[1]:
        raise ValueError("registration rectangle outside image")
    return x, y, x + w, y + h


def mask_region(image: Image.Image, spec: dict) -> None:
    """Trim mattes locally. Keep true semitransparent hair edges in the interior."""
    if not ("keep" in spec or "erase" in spec):
        return
    matte = Image.new("L", image.size, 0 if "keep" in spec else 255)
    draw = ImageDraw.Draw(matte)
    for field, color in (("keep", 255), ("erase", 0)):
        for polygon in spec.get(field, []):
            if len(polygon) < 3:
                raise ValueError("a mask polygon needs three or more points")
            draw.polygon([point(p, image.size) for p in polygon], fill=color)
    feather = spec.get("feather", 1)
    if type(feather) is not int or not 0 <= feather <= 24:
        raise ValueError("invalid feather radius")
    if feather:
        matte = matte.filter(ImageFilter.GaussianBlur(feather))
    image.putalpha(ImageChops.darker(image.getchannel("A"), matte))


def register(root: Path, spec: dict, size: tuple[int, int]) -> Image.Image:
    src = source_image(root, spec["source"])
    if "crop" in spec:
        src = src.crop(rect(spec["crop"], src.size))
    x, y, right, bottom = rect(spec.get("target", [0, 0, *size]), size)
    target = right - x, bottom - y
    if src.size != target:
        src = src.resize(target, Image.Resampling.LANCZOS)
    canvas = Image.new("RGBA", size)
    canvas.paste(src, (x, y))
    mask_region(canvas, spec)
    return canvas


def prepare_layer(root: Path, spec: dict, size: tuple[int, int]) -> Image.Image:
    if "plates" not in spec:
        return register(root, spec, size)
    combined = Image.new("RGBA", size)
    for plate in spec["plates"]:
        combined.alpha_composite(register(root, plate, size))
    mask_region(combined, spec)
    return combined


def crop_layer(image: Image.Image) -> tuple[Image.Image, list[int]]:
    alpha = image.getchannel("A")
    visible = alpha.point(lambda a: 255 if a > ALPHA_THRESHOLD else 0).getbbox()
    if not visible:
        raise ValueError("empty portrait layer after cropping")
    x = max(0, visible[0] - DEFAULT_PADDING)
    y = max(0, visible[1] - DEFAULT_PADDING)
    right = min(image.width, visible[2] + DEFAULT_PADDING)
    bottom = min(image.height, visible[3] + DEFAULT_PADDING)
    cropped = image.crop((x, y, right, bottom))
    # Erased regions can still contain RGB from an overlapping hand or page.
    # Keep no hidden painting in a part's rectangular PNG.
    invisible = cropped.getchannel("A").point(lambda a: 0 if a > ALPHA_THRESHOLD else 255)
    cropped.paste((0, 0, 0, 0), mask=invisible)
    return cropped, [x, y, right - x, bottom - y]


def scene_plates(root: Path, recipe: dict, painting: Image.Image):
    """Split a registered scene without resampling or repainting visible pixels."""
    scene = recipe["scene"]
    if max(painting.size) > 4096 or painting.getchannel("A").getextrema()[0] != 255:
        raise ValueError("expected an opaque scene up to 4096 pixels per side")
    box = rect(scene["crop"], painting.size)
    if max(scene["crop"][2:]) > 2048 or "height" in recipe:
        raise ValueError("a scene uses the original resolution and a portrait crop up to 2048")

    def matte(name):
        mask = source_image(root, name)
        if mask.size != painting.size:
            raise ValueError("all mattes must match the scene canvas")
        return mask.convert("L")

    actor = matte(scene["actor"])
    bounds = actor.getbbox()
    if not bounds:
        raise ValueError("missing seated actor")
    if not (box[0] <= bounds[0] and box[1] <= bounds[1] and
            box[2] >= bounds[2] and box[3] >= bounds[3]):
        raise ValueError("the portrait crop would clip the actor")
    room = source_image(root, scene["room"])
    if room.size != painting.size or room.getchannel("A").getextrema()[0] != 255:
        raise ValueError("empty room must be opaque and registered to the scene")
    # Only use inpainting under the character and its antialiased perimeter.
    # Original contact shadows and the rest of the room remain untouched.
    fill = actor.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.GaussianBlur(1))
    background = Image.composite(room, painting, fill)
    master = painting.crop(box)
    actor = actor.crop(box)
    master.putalpha(actor)
    body = actor.copy()
    parts = {}
    for layer in recipe["layers"]:
        name = layer["id"]
        if not MOVING.fullmatch(name):
            continue
        region = matte(layer["matte"]).crop(box)
        # Assign each edge sample to one layer only. Doubling fractional alpha
        # would darken the static silhouette and make a seam on the book.
        # A low-alpha fringe belongs to the moving strand, never to the stationary body.
        selected = region.point(lambda a: 255 if a > 0 else 0)
        part = master.copy()
        part.putalpha(ImageChops.multiply(body, selected))
        body.paste(0, mask=selected)
        parts[name] = part
    parts["body"] = master.copy()
    parts["body"].putalpha(body)
    registration = {"width": painting.width, "height": painting.height, "origin": list(box[:2])}
    return master, parts, registration, background


def assemble(root: Path, recipe: dict) -> tuple[dict, dict[str, Image.Image], Image.Image]:
    manifest, outputs, reference, _ = assemble_pack(root, recipe)
    return manifest, outputs, reference


def assemble_pack(root: Path, recipe: dict):
    reference = source_image(root, recipe["master"])
    parts, scene, room = {}, None, None
    if "scene" in recipe:
        reference, parts, scene, room = scene_plates(root, recipe, reference)
    height = reference.height if scene else recipe.get("height", 1536)
    if type(height) is not int or not 1 <= height <= 2048 or height > reference.height:
        raise ValueError("height must not upscale the master or exceed 2048")
    size = round(reference.width * height / reference.height), height
    if not 1 <= size[0] <= 2048:
        raise ValueError("invalid portrait width")
    if reference.getchannel("A").getextrema()[0] > ALPHA_THRESHOLD:
        raise ValueError("the reading master must have real transparency")
    if size != reference.size:
        reference = reference.resize(size, Image.Resampling.LANCZOS)
    manifest = {
        "apiVersion": 1, "format": "aqua-reading-portrait",
        "width": size[0], "height": size[1],
        "anchor": list(point(recipe["anchor"], size)), "layers": [],
    }
    if scene:
        manifest["scene"] = scene
    outputs = {}
    body_alpha = None
    if not isinstance(recipe["layers"], list) or not 1 <= len(recipe["layers"]) <= 24:
        raise ValueError("invalid number of reading layers")
    for spec in recipe["layers"]:
        name = spec["id"]
        if not isinstance(name, str) or len(name) > 96:
            raise ValueError("invalid reading layer name")
        moving = MOVING.fullmatch(name)
        if not moving and name != "body" and name not in OVERLAYS:
            raise ValueError("invalid reading layer name")
        if name in outputs:
            raise ValueError("duplicate reading layer name")
        image = parts[name] if name in parts else prepare_layer(root, spec, size)
        if name not in OVERLAYS and image.getchannel("A").getextrema()[0] > ALPHA_THRESHOLD:
            raise ValueError("full-canvas character layers need transparency")
        if name == "body":
            body_alpha = image.getchannel("A")
        elif name in OVERLAYS:
            if body_alpha is None:
                raise ValueError("face overlays must follow the body")
            # Never reveal expression pixels beyond the opaque, stationary face.
            mask = body_alpha.point(lambda a: 255 if a >= 250 else 0)
            image.putalpha(ImageChops.darker(image.getchannel("A"), mask))
        cropped, bounds = crop_layer(image)
        layer = {"id": name, "file": name + ".png", "rect": bounds}
        if moving:
            path = spec.get("path", [])
            if not 2 <= len(path) <= 8:
                raise ValueError("animated layers need a path of 2–8 joints")
            joints = [point(p, size) for p in path]
            if len(set(joints)) != len(joints):
                raise ValueError("repeated joint in motion path")
            layer["path"] = path
        elif "path" in spec:
            raise ValueError("do not move the body, book or facial patches")
        if "ground" in spec:
            contact = point(spec["ground"], size)
            if name != "tail" or len(path) < 3 or not path[0][1] < path[-2][1] < path[-1][1] < contact[1]:
                raise ValueError("a grounded tail must descend from root to neck, fork and ground")
            layer["ground"] = list(contact)
        if name in OVERLAYS and cropped.width * cropped.height > size[0] * size[1] // 5:
            raise ValueError("facial patch extends outside its local feature")
        manifest["layers"].append(layer)
        outputs[name] = cropped
    if body_alpha is None:
        raise ValueError("missing body layer")
    return manifest, outputs, reference, room


def composite(manifest: dict, images: dict, enabled=()) -> Image.Image:
    frame = Image.new("RGBA", (manifest["width"], manifest["height"]))
    for layer in manifest["layers"]:
        name = layer["id"]
        if name not in OVERLAYS or name in enabled:
            frame.alpha_composite(images[name], tuple(layer["rect"][:2]))
    return frame


def write_json(path: Path, value: dict) -> None:
    path.write_text(json.dumps(value, indent=2, allow_nan=False) + "\n", encoding="utf-8")


def build(root: Path, recipe_name="reading/recipe.json") -> dict:
    recipe = read_json(local_path(root, recipe_name), "private reading recipe")
    manifest, images, master, room = assemble_pack(root, recipe)
    output = local_path(root, DEFAULT_OUTPUT)
    portrait = local_path(root, PORTRAIT)
    review = local_path(root, "reading/review")
    # Resolve every destination before writing to avoid aliased files and overwriting inputs.
    files = [output / item["file"] for item in manifest["layers"]] + [output / "manifest.json", portrait]
    files += [review / name for name in ("rest.png", "reply.png", "blink.png", "quality.json")]
    if room is not None:
        files.extend([output / "room.png", review / "scene.png"])
    if any(path.resolve() != path or (path.exists() and path.stat().st_nlink != 1) for path in files):
        raise ValueError("invalid output destination")
    sources = {local_path(root, recipe_name), local_path(root, recipe["master"])}
    if room is not None:
        sources.update(local_path(root, recipe["scene"][key]) for key in ("actor", "room"))
    for layer in recipe["layers"]:
        if room is not None and layer["id"] not in OVERLAYS:
            if "matte" in layer:
                sources.add(local_path(root, layer["matte"]))
            continue
        for plate in layer.get("plates", [layer]):
            sources.add(local_path(root, plate["source"]))
    if sources.intersection(files):
        raise ValueError("input and output files must be distinct")
    rest = composite(manifest, images)
    changes = {}
    for name in sorted(OVERLAYS.intersection(images)):
        expression = composite(manifest, images, {name})
        diff = ImageChops.difference(rest.convert("RGB"), expression.convert("RGB"))
        if not diff.getbbox():
            raise ValueError("facial patch has no visible effect")
        changes[name] = list(diff.getbbox())
    report = {
        "canvas": list(master.size),
        "support": compare_support(rest, master),
        "colors": compare_pixels(rest, master),
        "layers": list(images),
        "expression_bounds": changes,
    }
    if not report["support"]["overlap_pixels"]:
        raise ValueError("no opaque overlap with the original portrait")
    if room is not None:
        restored = room.copy()
        restored.alpha_composite(rest, tuple(manifest["scene"]["origin"]))
        original = source_image(root, recipe["master"])
        report["scene"] = compare_pixels(restored, original)
    output.mkdir(parents=True, exist_ok=True)
    review.mkdir(parents=True, exist_ok=True)
    if room is not None:
        room.convert("RGB").save(output / "room.png")
        restored.save(review / "scene.png")
    for item in manifest["layers"]:
        images[item["id"]].save(output / item["file"])
    write_json(output / "manifest.json", manifest)
    rest.save(review / "rest.png")
    portrait.write_bytes((review / "rest.png").read_bytes())
    # Only these exact assembled plates may seed another NB3 request.
    report["reference_sha256"] = {
        path.name: hashlib.sha256(path.read_bytes()).hexdigest()
        for path in [portrait, *([output / "tail.png"] if "tail" in images else [])]
    }
    composite(manifest, images, {"eyes_up", "mouth_open"}).save(review / "reply.png")
    composite(manifest, images, {"eyes_closed"}).save(review / "blink.png")
    write_json(review / "quality.json", report)
    return report


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--recipe", default="reading/recipe.json", help="path relative to the workspace")
    parser.add_argument("--workspace", help="isolated build directory inside .local, including inputs")
    args = parser.parse_args(argv)
    try:
        root = local_path(LOCAL, args.workspace) if args.workspace else LOCAL
        report = build(root, args.recipe)
    except (ConfigError, KeyError, OSError, TypeError, ValueError) as exc:
        print(f"Unable to build the local reading portrait ({type(exc).__name__}).", file=sys.stderr)
        return 1
    print(json.dumps(report))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
