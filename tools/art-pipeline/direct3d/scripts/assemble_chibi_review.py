"""Build the private Chibi body review from its cleared Y-tail, pigment and native skirt grid.

The input GLB already carries the seated-rear response. The native grid refits the
reviewed garment weights on that exact body; no posed garment is transplanted.
"""
import argparse
import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile

from bake_flowing_marks import replay_accepted_leaf_bead_reduction
from compact_review_glb import compact

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
PRIVATE = ROOT / ".local" / "reviews"
sys.path.insert(0, str(HERE.parents[1] / "blender"))
from chibi_expression_basis import repair, split_glb


def destination(path, private=PRIVATE):
    root = private.resolve()
    out = path.resolve()
    if path.is_symlink() or not out.is_relative_to(root) or out.suffix.lower() != ".glb":
        raise ValueError("Write a GLB under the repository's private .local/reviews directory")
    if out.exists() and not out.is_file():
        raise ValueError("Review destination is not a regular file")
    return out


def publish_review(out, data):
    # Publish only a complete file; a simultaneous writer never loses its output.
    if out.exists():
        if out.read_bytes() == data:
            return "unchanged"
        raise ValueError("A different review occupies this destination; it has been preserved")
    with tempfile.NamedTemporaryFile(prefix=".body-output-", delete=False, dir=out.parent) as stage:
        staged = Path(stage.name)
        try:
            stage.write(data)
        except BaseException:
            stage.close()
            staged.unlink(missing_ok=True)
            raise
    try:
        if os.name == "nt":
            os.rename(staged, out)  # Windows refuses an existing destination.
        else:
            os.link(staged, out)
        return "written"
    except FileExistsError:
        if out.read_bytes() == data:
            return "unchanged"
        raise ValueError("Another writer published a different review; it has been preserved")
    finally:
        staged.unlink(missing_ok=True)


def build(source, pigment, grid, output):
    src, delta, lattice = (p.resolve(strict=True) for p in (source, pigment, grid))
    out = destination(output)
    if out in (src, delta, lattice):
        raise ValueError("Source inputs are never outputs")
    out.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".chibi-assembly-", dir=out.parent) as work:
        stage = Path(work)
        painted = stage / "painted.glb"
        refit = stage / "refit.glb"
        weights = stage / "weights.json"
        color = replay_accepted_leaf_bead_reduction(src, delta, painted)
        subprocess.run([sys.executable, "-B", "-X", "utf8", str(HERE / "fit_chibi_primary_weight_band.py"),
                        "--repo", str(ROOT), "--source", str(painted), "--grid", str(lattice),
                        "--output", str(refit), "--report", str(weights), "--mask", str(stage / "mask.npz")],
                       check=True)
        garment = json.loads(weights.read_text(encoding="utf-8"))["modified"]
        repaired, expression = repair(*split_glb(refit.read_bytes()))
        if len(garment) != 24 or len(expression) != 10:
            raise ValueError("The audited 24 garment surfaces and 10 expression surfaces are required")
        packed, _ = compact(repaired)
        final = repaired if packed is None else packed
        state = publish_review(out, final)
    return {"destination": str(out), "result": state, "bytes": len(final),
            "paintedRows": color["painted"], "garmentSurfaces": len(garment),
            "expressionSurfaces": len(expression), "expressionVertices": sum(x["vertices"] for x in expression)}


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    for flag in ("source", "pigment-delta", "grid", "output"):
        parser.add_argument("--" + flag, type=Path, required=True)
    args = parser.parse_args()
    try:
        result = build(args.source, args.pigment_delta, args.grid, args.output)
    except (OSError, ValueError, subprocess.CalledProcessError) as exc:
        parser.exit(1, str(exc) + "\n")
    print(json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
