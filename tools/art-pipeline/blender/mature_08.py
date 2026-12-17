"""Standalone 08 silhouette comparison, based on the original private scene."""
import argparse
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parent))
import mature_06 as studio
from mature_fluke_08 import FORMS, Profile


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--form", choices=FORMS, default="arc")
    parser.add_argument("--width", type=int, default=640)
    parser.add_argument("--samples", type=int, default=10)
    parser.add_argument("--gpu", action="store_true")
    action = parser.add_mutually_exclusive_group(required=True)
    action.add_argument("--views", nargs="+", choices=(*studio.VIEWS, "hero"))
    action.add_argument("--waist", action="store_true")
    action.add_argument("--check", action="store_true")
    action.add_argument("--save", action="store_true")
    args = parser.parse_args(sys.argv[sys.argv.index("--")+1:])
    studio.OUT = studio.ROOT / ".local/reviews/tail-08" / ("mature" if args.form == "arc" else args.form)
    scene, rig, tail, face, basis = studio.prepare(args.width, args.samples, args.gpu, Profile(args.form))
    if args.views:
        studio.render(scene, tail, args.views, args.width)
    elif args.waist:
        studio.render_waist(scene, args.width)
    elif args.check:
        studio.check(scene, rig, tail, face, basis)
    elif args.save:
        studio.turn(scene, rig, tail, face, basis, False, True)


if __name__ == "__main__":
    main()
