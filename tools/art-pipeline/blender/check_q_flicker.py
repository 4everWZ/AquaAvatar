"""Compare isolated frame excursions in the same quiet areas of two Q takes."""

from __future__ import annotations

import argparse
import json
import math
from collections import Counter
from pathlib import Path

from PIL import Image, ImageChops, ImageFilter


def stable_region(before, current, after):
    """Ignore transparent edges, moving contours and coherent changes to a 3×3 patch."""
    frames = (before, current, after)
    alpha = [image.getchannel("A") for image in frames]
    opaque = ImageChops.darker(ImageChops.darker(*alpha[:2]), alpha[2]).point(lambda a: 255 if a == 255 else 0)
    left, center, right = (image.convert("L") for image in frames)
    agreement = ImageChops.difference(left, right).point(lambda d: 255 if d <= 4 else 0)
    quiet = ImageChops.darker(opaque, agreement).filter(ImageFilter.MinFilter(3))
    reference = Image.blend(left, right, 0.5)
    contrast = ImageChops.subtract(reference.filter(ImageFilter.MaxFilter(3)),
                                   reference.filter(ImageFilter.MinFilter(3)))
    quiet = ImageChops.darker(quiet, contrast.point(lambda d: 255 if d <= 32 else 0))
    change = ImageChops.difference(reference, center).filter(ImageFilter.BoxBlur(1))
    quiet = ImageChops.darker(quiet, change.point(lambda d: 255 if d <= 4 else 0))
    delta = ImageChops.darker(ImageChops.difference(left, center), ImageChops.difference(right, center))
    return quiet, delta


def measure(takes):
    """Only include opaque samples judged stable by both versions."""
    (mask_a, a), (mask_b, b) = (stable_region(*take) for take in takes)
    mask = ImageChops.darker(mask_a, mask_b)
    left, right = (im.histogram(mask) for im in (a, b))
    return Counter(samples=sum(left), old=sum(left[8:]), new=sum(right[8:]),
                   old2=sum(i*i*n for i, n in enumerate(left)), new2=sum(i*i*n for i, n in enumerate(right)))


def compare(roots, name, left, right):
    for key in ("loop", "fps", "facing", "faceOverlay"):
        if left[key] != right[key]:
            raise ValueError(f"Unmatched {name} {key}")
    paths = [f["file"] for f in left["frames"]]
    if paths != [f["file"] for f in right["frames"]]:
        raise ValueError(f"Unmatched {name} frames")
    if left["loop"]:
        paths = [paths[-1], *paths, paths[0]]
    windows = ([], [])
    total = Counter()
    for rel in paths:
        for root, window in zip(roots, windows, strict=True):
            with Image.open(root / rel) as src:
                if src.mode != "RGBA" or src.size != (512, 512):
                    raise ValueError(f"Expected 512px RGBA at {src.filename}")
                window.append(src.copy())
        if len(windows[0]) == 3:
            total.update(measure(windows))
            for window in windows:
                window.pop(0)
    return total


def report(name, stats):
    size = stats["samples"]
    if not size:
        raise ValueError(f"No comparable samples in {name}")
    old, new = (math.sqrt(stats[key] / size) for key in ("old2", "new2"))
    print(f"{name:12} {size:9d}   {stats['old']:5d} -> {stats['new']:5d}   {old:.3f} -> {new:.3f}")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("roots", type=Path, nargs=2, help="Earlier and candidate raw_frames directories")
    parser.add_argument("--clips", nargs="+", help="Only compare selected clips")
    args = parser.parse_args()
    left, right = [json.loads((root / "raw_manifest.json").read_text(encoding="utf-8"))["clips"]
                   for root in args.roots]
    if not args.clips and left.keys() != right.keys():
        raise ValueError("Use --clips to select matched clips")
    total = Counter()
    print("clip           samples    >=8 levels      RMS levels")
    for name in args.clips or left:
        result = compare(args.roots, name, left[name], right[name])
        report(name, result)
        total.update(result)
    report("all", total)


if __name__ == "__main__":
    main()
