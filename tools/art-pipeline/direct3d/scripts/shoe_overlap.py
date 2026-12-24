"""Offline full-shoe contact geometry from actual posed indexed vertices.

Input is temporary, finite f32 coordinates already produced by the runtime
loader/FK. Only summary and the first real pair witness are written.
This is a sampled surface-intersection test, not a swept or solid-volume test.
"""
import json
from pathlib import Path
import sys

import numpy as np
from mathutils.bvhtree import BVHTree


def main():
    args = sys.argv[sys.argv.index("--") + 1:]
    if len(args) != 2:
        raise SystemExit("Expected temporary manifest and output JSON")
    manifest_path, output = map(Path, args)
    spec = json.loads(manifest_path.read_text())
    counts = spec["counts"]
    triangles = spec["triangles"]
    frames = spec["frames"]
    vertices = np.memmap(manifest_path.parent / "vertices.f32", dtype="<f4",
                         mode="r", shape=(frames, sum(counts), 3))
    if not np.isfinite(vertices).all():
        raise ValueError("Non-finite actual skinned vertices")
    broadphase_survivors = 0
    overlap_frames = 0
    pair_count = 0
    first = None
    maximum_pairs = 0
    for tick, frame in enumerate(vertices):
        left, right = frame[:counts[0]], frame[counts[0]:]
        # If an axis separates both actual endpoint clouds, it separates
        # every linearly skinned triangle at this sampled pose.
        gap = np.maximum(left.min(axis=0) - right.max(axis=0),
                         right.min(axis=0) - left.max(axis=0)).max()
        if gap > 0:
            continue
        broadphase_survivors += 1
        a, b = [BVHTree.FromPolygons(v.tolist(), t, all_triangles=True, epsilon=0)
                for v, t in zip((left, right), triangles)]
        pairs = sorted(a.overlap(b))
        if not pairs:
            continue
        overlap_frames += 1
        pair_count += len(pairs)
        maximum_pairs = max(maximum_pairs, len(pairs))
        if first is None:
            i, j = pairs[0]
            first = {"tick": tick, "trianglePair": [i, j],
                     "leftTriangle": left[triangles[0][i]].tolist(),
                     "rightTriangle": right[triangles[1][j]].tolist(),
                     "count": len(pairs)}
    result = {"frames": frames, "broadphaseSurvivors": broadphase_survivors,
              "overlapFrames": overlap_frames, "trianglePairs": pair_count,
              "maximumPairsAtOneTick": maximum_pairs, "firstOverlap": first}
    output.write_text(json.dumps(result, indent=2), encoding="utf-8")


if __name__ == "__main__":
    main()
