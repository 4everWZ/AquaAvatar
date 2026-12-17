"""Check the Mature study in a fresh Blender background process.

blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P tools/art-pipeline/blender/check_mature_tail.py

Compares horizontal cuts of the two rest meshes, then checks the evaluated
study throughout the motion. Root contacts are reported separately. The BVH
detects intersecting surfaces, not containment, clearance or image quality.
"""

from pathlib import Path
import json
import sys

import bpy
from mathutils.bvhtree import BVHTree
import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))
from mature_caudal import RING, STEPS, SECTIONS  # noqa: E402
from mature_tail_study import END, TAIL, grounded_pose, setup, vertices  # noqa: E402

HEIGHTS_MM = (990, 950, 910, 850, 810, 750, 680, 600, 565, 500, 450, 400, 345,
              300, 250, 190, 150, 120, 100, 85, 70, 55, 40, 30, 20, 10)
FREE_STATION = 4


def triangles(mesh):
    mesh.calc_loop_triangles()
    faces = np.empty((len(mesh.loop_triangles), 3), dtype=np.int32)
    mesh.loop_triangles.foreach_get("vertices", faces.ravel())
    return faces


def tree(points, faces):
    if not len(faces) or not np.isfinite(points).all():
        raise ValueError("Empty or invalid collision surface")
    return BVHTree.FromPolygons(points.tolist(), faces.tolist(), all_triangles=True)


def sections(points, faces):
    """Use triangle/plane intersections, independent of station spacing or vertex density."""
    first = points[faces.ravel()]
    second = points[np.roll(faces, 1, axis=1).ravel()]
    result = {}
    for mm in HEIGHTS_MM:
        z = mm / 1000
        crossing = (first[:, 2] < z) != (second[:, 2] < z)
        p = first[crossing]
        delta = second[crossing] - p
        cut = p + delta * ((z - p[:, 2]) / delta[:, 2])[:, None]
        if not len(cut):
            raise ValueError(f"No tail at height {mm} mm")
        width, depth = np.ptp(cut[:, :2], axis=0) * 1000
        result[mm] = {"width_x": round(float(width), 2), "depth_y": round(float(depth), 2)}
    return result


def describe(points, faces, indices):
    # Each ring is contiguous, including the welded last row. These are bounds
    # of the involved tail triangles, not the exact lines of intersection.
    ids = faces[indices].ravel()
    xyz = points[ids] * 1000
    return {
        "pairs": len(indices),
        "station_range": [round(int(i) // RING / STEPS, 3) for i in (ids.min(), ids.max())],
        "min_xyz_mm": xyz.min(axis=0).round(2).tolist(),
        "max_xyz_mm": xyz.max(axis=0).round(2).tolist(),
    }


def self_hits(bvh, faces):
    # Adjacent triangles legitimately share edges and vertices. BVH returns
    # both orders of every pair. Count each non-adjacent collision once.
    return [(i, j) for i, j in bvh.overlap(bvh)
            if i < j and set(faces[i]).isdisjoint(faces[j])]


def rest(tail, study):
    local = np.empty((len(tail.data.vertices), 3), dtype=np.float32)
    tail.data.vertices.foreach_get("co", local.ravel())
    world = np.asarray(tail.matrix_world)
    points = local @ world[:3, :3].T + world[:3, 3]
    faces = triangles(tail.data)
    hits = self_hits(tree(points, faces), faces)
    result = {
        "vertices": len(points), "width_mm": round(float(np.ptp(points[:, 0])) * 1000, 3),
        "sections_mm": sections(points, faces), "self_pairs": len(hits),
    }
    if hits:
        pairs = np.asarray(hits)
        affected = points[faces[pairs].ravel(), 2]
        result["self_z_mm"] = [round(float(value) * 1000, 2) for value in (affected.min(), affected.max())]
        if study:
            result["self_bounds"] = describe(points, faces, pairs)
    return result


def normals(points, faces):
    a, b, c = points[faces].transpose(1, 0, 2)
    n = np.cross(b - a, c - a)
    return n / np.maximum(1e-10, np.linalg.norm(n, axis=1)[:, None])


def leaf_surfaces(tail):
    # Follow the same triangles across the shot, excluding nearly vertical rims.
    points = np.array([list(tail.matrix_world @ u.co) for u in tail.data.vertices])
    faces = triangles(tail.data)
    n = normals(points, faces)
    mask = (np.abs(n[:, 2]) > .55) & (points[faces, 2].max(axis=1) < .145)
    if not mask.any():
        raise ValueError("No fluke surfaces to inspect")
    return faces[mask], n[mask]


def inspect_frame(scene, rig, tail, face, basis, others, frame, leaves):
    scene.frame_set(frame)
    stretch, points = grounded_pose(rig, tail, face, frame, basis)
    deps = bpy.context.evaluated_depsgraph_get()
    faces = triangles(tail.evaluated_get(deps).data)
    if (len(points) - 1) // RING != (len(SECTIONS) - 1) * STEPS:
        raise ValueError("Tail station layout has changed")
    bvh = tree(points, faces)
    surface, before = leaves
    after = normals(points, surface)
    root, free = {}, {}
    hits = self_hits(bvh, faces)
    for obj in others:
        other = tree(vertices(obj, deps), triangles(obj.evaluated_get(deps).data))
        indices = np.asarray([i for i, _ in bvh.overlap(other)], dtype=np.int32)
        if not len(indices):
            continue
        outside = faces[indices].max(axis=1) >= FREE_STATION * STEPS * RING
        for part, contact in ((free, indices[outside]), (root, indices[~outside])):
            if len(contact):
                part[obj.name] = describe(points, faces, contact)
    return {
        "frame": frame, "stretch": float(stretch),
        "width_mm": round(float(np.ptp(points[:, 0])) * 1000, 3),
        "minimum_z_mm": round(float(points[:, 2].min()) * 1000, 6),
        "min_normal_dot": float((before * after).sum(axis=1).min()),
        "reversed": int(np.count_nonzero(before[:, 2] * after[:, 2] <= 0)),
        "self": describe(points, faces, np.asarray(hits)) if hits else None,
        "root": root, "free": free,
    }


def main():
    if not bpy.app.background:
        raise RuntimeError("Use an independent Blender background process")
    source = ROOT / ".local/source-assets/blender/Aqua_成熟版.blend"
    bpy.ops.wm.open_mainfile(filepath=str(source), load_ui=False, use_scripts=False)
    scene = bpy.context.scene
    scene.frame_set(1)
    original = rest(scene.objects[TAIL], False)
    rig, tail, face, basis = setup(scene, True, 400, 4)
    study = rest(tail, True)
    others = [scene.objects["Body"], scene.objects["Mature waist bow | folded silk knot"]]
    for side in ("left", "right"):
        for tier in ("", " | inner gathered lavender", " | outer gathered ivory"):
            others.append(scene.objects[f"Aqua | Draped skirt {side}{tier}"])
    leaves = leaf_surfaces(tail)
    frames = [inspect_frame(scene, rig, tail, face, basis, others, f, leaves)
              for f in range(1, END + 1)]
    failed = [f["frame"] for f in frames if f["self"] or f["free"] or f["reversed"]
              or f["minimum_z_mm"] < 0 or f["min_normal_dot"] <= 0]
    report = {
        "original": original, "study": study, "free_from_station": FREE_STATION,
        "checked_leaf_faces": len(leaves[0]), "failed_frames": failed, "frames": frames,
    }
    output = ROOT / ".local/reviews/mature-look-04/caudal-check.json"
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(report, indent=2), encoding="utf8")
    roots = sum(bool(f["root"]) for f in frames)
    print(f"{len(frames)} frames, {roots} with root contacts. See {output.relative_to(ROOT)}")
    if study["self_pairs"] or failed:
        raise ValueError(f"Rest self-intersections: {study['self_pairs']}. Failed motion frames: {failed}")
    print("No nonadjacent tail intersections, free-section collisions or ground penetration detected.")


if __name__ == "__main__":
    main()
