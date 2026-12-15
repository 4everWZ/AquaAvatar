"""Build small settings portraits from the two approved local runtime stacks."""

import argparse
from pathlib import Path

from PIL import Image


FRAME = {
    "q": (300, 225, 1324, 1249),
    "mature": (355, 82, 1027, 754),
}


def main():
    repo = Path(__file__).resolve().parents[2]
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--source", type=Path, default=repo / ".local" / "p1" / "v1")
    parser.add_argument("--output", type=Path, default=repo / ".local" / "desktop-portraits")
    args = parser.parse_args()
    args.output.mkdir(parents=True, exist_ok=True)

    for form, crop in FRAME.items():
        size = (crop[2] - crop[0], crop[3] - crop[1])
        portrait = Image.new("RGBA", size)
        for number in range(1, 7):
            path = args.source / form / "png" / f"{number:02}.png"
            with Image.open(path, formats=("PNG",)) as layer:
                portrait.alpha_composite(layer.crop(crop).convert("RGBA"))
        portrait.resize((128, 128), Image.Resampling.LANCZOS).save(args.output / f"{form}.png", optimize=True)


if __name__ == "__main__":
    main()
