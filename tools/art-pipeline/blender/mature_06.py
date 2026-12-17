"""Render the 07 gravity-loaded stance and the supported turn."""

import argparse
import json
import math
from pathlib import Path
import sys

import bpy
from mathutils import Matrix, Vector
import numpy as np

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
OUT = ROOT / ".local/reviews/tail-07/mature"
sys.path.insert(0, str(HERE))
from check_mature_tail import sections, self_hits, tree, triangles  # noqa: E402
from mature_detail import detail  # noqa: E402
from mature_waist_06 import KNOT, LINING, LOOPS, SASH, STREAMERS, refit  # noqa: E402
from tail_contact import look_back, weights  # noqa: E402
from mature_tail_study import (  # noqa: E402
    CHAIN, END, LEAVES, camera, contact_plane, pose, key_pose, setup, vertices,
)

VIEWS = {"front": 0, "side": 90, "rear": 180, "angle": 45, "back-angle": 135}


def prepare(width, samples, gpu, model=None):
    if model is None:
        import mature_fluke_06 as model

    if not bpy.app.background:
        raise RuntimeError("Use an independent Blender background process")
    source = ROOT / ".local/source-assets/blender/Aqua_成熟版.blend"
    bpy.ops.wm.open_mainfile(filepath=str(source), load_ui=False, use_scripts=False)
    scene = bpy.context.scene
    # Apply the prior look to the original model, then replace its entire tail
    # mesh and material. The new surface has its own rest-space pigmentation.
    rig, tail, face, basis = setup(scene, True, width, samples, original=True, gpu=gpu)
    model.fit_skeleton(rig, CHAIN, LEAVES)
    model.build(tail, CHAIN, LEAVES)
    detail(scene, rig, basis)
    refit(scene, rig)
    for name in CHAIN + LEAVES:
        bone = rig.pose.bones[name]
        bone.matrix_basis = Matrix.Identity(4)
        basis[name] = bone.rotation_quaternion.copy()
    bpy.context.view_layer.update()
    return scene, rig, tail, face, basis


def fit_turntable(scene, center, width, height, span):
    # One framing for the entire sweep, including the most oblique views.
    graph = bpy.context.evaluated_depsgraph_get()
    points = np.concatenate([vertices(obj, graph) for obj in scene.objects
                             if obj.type == "MESH" and not obj.hide_render])
    x, y, z = (points - np.asarray(center)).T
    span = max(span, 2 * np.abs(z).max() / .94)
    scene.camera.data.ortho_scale = span
    scene.render.resolution_x = width
    scene.render.resolution_y = min(height, int(width * span * .94 / (2 * np.hypot(x, y).max())))


def render(scene, tail, views, width, tail_only=False, frame=None, sweep=False):
    cam = scene.camera
    cam.rotation_mode = "XYZ"
    cam.data.type = "ORTHO"
    cam.data.sensor_fit = "VERTICAL"
    cam.data.shift_x = cam.data.shift_y = 0
    height = width if tail_only else width * 2
    directory = OUT / "sweep" if sweep else OUT
    shots = ((f"{i:03d}", i) for i in range(0, 181, 5)) if sweep else (
        (v, 120 if v == "hero" else VIEWS[v]) for v in views)
    center = Vector((0, .342, .53) if tail_only else (0, .226, .826))
    if frame is not None:
        center.x = .11
        directory /= f"turn-{frame:02d}"
        if not tail_only:
            height = round(width * 1.55)
    hidden = []
    if tail_only:
        directory /= "geometry"
        for obj in scene.objects:
            if obj.type == "MESH" and obj != tail and not obj.hide_render:
                hidden.append(obj)
                obj.hide_render = True
    try:
        fit_turntable(scene, center, width, height, 1.14 if tail_only else 1.76)
        directory.mkdir(parents=True, exist_ok=True)
        for view, degrees in shots:
            yaw = math.radians(degrees)
            ray = Vector((math.sin(yaw), -math.cos(yaw), math.tan(math.radians(8)) if view == "hero" else 0))
            cam.location = center + ray * 4
            cam.rotation_euler = (-ray).to_track_quat("-Z", "Y").to_euler()
            scene.render.filepath = str(directory / (view + ".png"))
            bpy.ops.render.render(write_still=True)
    finally:
        for obj in hidden:
            obj.hide_render = False


def render_waist(scene, width):
    cam = scene.camera
    cam.rotation_mode = "XYZ"
    cam.data.type = "ORTHO"
    cam.data.sensor_fit = "VERTICAL"
    cam.data.ortho_scale = .74
    scene.render.resolution_x = width
    scene.render.resolution_y = 3*width//4
    OUT.mkdir(parents=True, exist_ok=True)
    for label, degrees in (("side", 90), ("angle", 135), ("rear", 180)):
        yaw = math.radians(degrees)
        ray = Vector((math.sin(yaw), -math.cos(yaw), 0))
        cam.location = Vector((0, .113, .820)) + ray * 4
        cam.rotation_euler = (-ray).to_track_quat("-Z", "Y").to_euler()
        scene.render.filepath = str(OUT / f"root-{label}.png")
        bpy.ops.render.render(write_still=True)


def contact_keys(tail):
    """Bake the driven bend and the passive contact reaction independently."""
    tail.shape_key_add(name="Basis", from_mix=False)
    coords = np.array([v.co[:] for v in tail.data.vertices])
    masks = np.array([weights(z) for z in coords[:, 2]])
    keys = []
    for index, label in enumerate(("Bend", "Floor")):
        for axis in (0, 1):
            key = tail.shape_key_add(name=f"{label} {'XY'[axis]}", from_mix=False)
            shifted = coords.copy()
            shifted[:, axis] += .20 * masks[:, index]
            key.data.foreach_set("co", shifted.astype(np.float32).ravel())
            key.slider_min = -1.
            keys.append(key)
    return keys


def keyed_poses(scene, rig, tail, face, basis, end=END):
    # The reference pose is accessible at 0, outside playback (1..75).
    keys = contact_keys(tail)
    for key in keys:
        # New keys can start at full influence in the source scene.
        key.value = 0.
        key.keyframe_insert("value", frame=0)
    key_pose(rig, face, 0)
    for frame, sample in enumerate(look_back(end), 1):
        scene.frame_set(frame)
        pose(rig, face, frame, basis, drive_tail=False)
        for key, value in zip(keys, (*sample["target"], *sample["lag"]), strict=True):
            key.value = value/.20
            key.keyframe_insert("value", frame=frame)
        key_pose(rig, face, frame)
        yield frame, vertices(tail, bpy.context.evaluated_depsgraph_get())


def turn(scene, rig, tail, face, basis, motion, save):
    rest = vertices(tail, bpy.context.evaluated_depsgraph_get())
    contact_plane()
    camera(scene, 32)
    directory = OUT / "motion"
    (directory if motion else OUT).mkdir(parents=True, exist_ok=True)
    for frame, _ in keyed_poses(scene, rig, tail, face, basis):
        if motion:
            scene.render.filepath = str(directory / f"{frame:02d}.png")
            bpy.ops.render.render(write_still=True)
    if save:
        scene.timeline_markers.new("Centered stand", frame=0)
        scene.frame_set(0)
        if not np.allclose(vertices(tail, bpy.context.evaluated_depsgraph_get()), rest, rtol=0, atol=1e-5):
            raise ValueError("Frame 0 must restore the unposed standing tail")
        scene.render.filepath = "//motion/"
        bpy.ops.wm.save_as_mainfile(filepath=str(OUT / "mature.blend"), copy=True, compress=True)


def normals(points, faces):
    a, b, c = points[faces].transpose(1, 0, 2)
    vectors = np.cross(b - a, c - a)
    return vectors / np.maximum(np.linalg.norm(vectors, axis=1, keepdims=True), 1e-15)


def ring_axes(points):
    from mature_fluke_06 import RING

    # Last row is welded, with no independent dorsal and ventral samples.
    start = np.arange(len(points) // RING) * RING
    back = points[start] - points[start + RING // 2]
    left = points[start + RING // 4] - points[start + 3 * RING // 4]
    axes = np.stack((back, left), axis=1)
    return axes / np.maximum(np.linalg.norm(axes, axis=2, keepdims=True), 1e-15)


def extent(points, faces):
    from mature_fluke_06 import RING, STEPS

    ids = faces.ravel()
    xyz = points[ids] * 1000
    return {
        "count": len(faces),
        "stations": [round(int(i) // RING / STEPS, 3) for i in (ids.min(), ids.max())],
        "low_mm": xyz.min(axis=0).round(2).tolist(),
        "high_mm": xyz.max(axis=0).round(2).tolist(),
    }


def footprint(points, faces, sides):
    """Only complete triangles below the tolerance count towards the support."""
    supported = (points[:, 2][faces] <= .0003001).all(axis=1)
    result = []
    for sign in (-1, 1):
        # Membership follows the rest triangles even when they cross X=0.
        pad = points[faces[supported & (sides == sign)]]
        if not len(pad):
            result.append({"area_mm2": 0, "depth_mm": 0})
            continue
        a, b, c = (1000*pad).transpose(1, 0, 2)
        area = .5*np.abs(np.cross(b-a, c-a)[:, 2])
        result.append({"area_mm2": round(float(area.sum()), 2),
                       "depth_mm": round(float(1000*np.ptp(pad[:, :, 1])), 2),
                       "center_mm": np.average((a+b+c)/3, axis=0, weights=area).round(3).tolist()})
    return result


def audit(scene, tail, points, reference, surfaces, frame):
    from mature_fluke_06 import RING, STEPS

    deps = bpy.context.evaluated_depsgraph_get()
    faces = triangles(tail.evaluated_get(deps).data)
    bvh = tree(points, faces)
    collisions = self_hits(bvh, faces)
    root, free, joints = {}, {}, {}
    cloth = {}
    for obj in surfaces:
        mesh = obj.evaluated_get(deps).data
        other = tree(vertices(obj, deps), triangles(mesh))
        if obj.name in (LINING, "Body"):
            cloth[obj.name] = other
        pairs = bvh.overlap(other)
        if obj.name == "Body":
            for _, j in pairs:
                material = mesh.materials[mesh.loop_triangles[j].material_index].name
                joints[material] = joints.get(material, 0) + 1
        ids = [i for i, _ in pairs]
        if not ids:
            continue
        hit = faces[ids]
        outside = hit.max(axis=1) >= 4 * STEPS * RING
        for part, selection in ((free, hit[outside]), (root, hit[~outside])):
            if len(selection):
                part[obj.name] = extent(points, selection)

    # Use the exact same rest triangles at every pose. Blender can change
    # the diagonal it uses to triangulate a moving quad.
    rest_faces, rest_normals, leaf, axes, sides = reference
    section_cosine = (axes * ring_axes(points)).sum(axis=2)
    station, axis = np.unravel_index(section_cosine.argmin(), section_cosine.shape)
    current = normals(points, rest_faces)
    cosine = (rest_normals * current).sum(axis=1)
    reversed_faces = rest_faces[cosine <= 0]
    vertical = rest_faces[leaf & (rest_normals[:, 2] * current[:, 2] <= 0)]
    result = {
        "frame": frame,
        "pads": footprint(points, rest_faces, sides),
        "width_mm": round(float(np.ptp(points[:, 0]) * 1000), 3),
        "minimum_z_mm": round(float(points[:, 2].min() * 1000), 6),
        "root_contacts": root,
        "body_seams": joints,
        "lining_body_pairs": len(cloth[LINING].overlap(cloth["Body"])),
        "free_contacts": free,
        "self": extent(points, faces[np.asarray(collisions)]) if collisions else None,
        "minimum_leaf_dot": round(float(cosine[leaf].min()), 6),
        "minimum_surface_dot": round(float(cosine.min()), 6),
        "minimum_axis_dot": round(float(section_cosine.min()), 6),
        "axis": ["back", "left"][axis],
        "station": round(int(station) / STEPS, 3),
        "over_90_degrees": extent(points, reversed_faces) if len(reversed_faces) else None,
        "z_sign_change": extent(points, vertical) if len(vertical) else None,
    }
    if frame in (0, 1, 30, 44, END) or failed(result):
        print("frame", frame, {k: v for k, v in result.items() if k != "root_contacts"}, flush=True)
    return result


def failed(row):
    # The master has an internal opening between the waist and upper legs.
    # Both overlaps must stay engaged. No ribbon may cut through the tail.
    if not {"Material_upper_body", "Aqua mature | skin below knee"} <= row["body_seams"].keys():
        return True
    for name, contact in row["root_contacts"].items():
        if name != "Body" and (not name.startswith("Aqua | Draped skirt ") or contact["low_mm"][2] < 990):
            return True
    if any(p["area_mm2"] <= 0 or p["depth_mm"] <= 0 for p in row["pads"]):
        return True
    return bool(row["self"] or row["lining_body_pairs"] or row["free_contacts"] or row["over_90_degrees"] or row["z_sign_change"]
                or row["minimum_axis_dot"] <= 0 or row["minimum_z_mm"] < 0)


def check(scene, rig, tail, face, basis):
    # Sample 0 precedes both the attention cue and the first active key.
    deps = bpy.context.evaluated_depsgraph_get()
    points = vertices(tail, deps)
    faces = triangles(tail.evaluated_get(deps).data)
    rest = normals(points, faces)
    leaf = (points[faces, 2].mean(axis=1) < .145) & (np.abs(rest[:, 2]) > .55)
    axes = ring_axes(points)
    if not leaf.any() or np.any(axes[:, 0, 1:].sum(axis=1) <= 0) or np.any(axes[:, 1, 0] <= 0):
        raise ValueError("Standing tail has missing leaf faces or reversed station axes")
    reference = (faces, rest, leaf, axes, np.sign(points[faces, 0].mean(axis=1)))
    surfaces = [scene.objects[n] for n in ("Body", KNOT, LINING, SASH, *LOOPS, *STREAMERS)]
    for side in ("left", "right"):
        for tier in ("", " | inner gathered lavender", " | outer gathered ivory"):
            surfaces.append(scene.objects[f"Aqua | Draped skirt {side}{tier}"])
    surfaces.extend(scene.objects["05 | Buckle " + side] for side in ("L", "R"))
    rows = [audit(scene, tail, points, reference, surfaces, 0)]
    for frame, moved in keyed_poses(scene, rig, tail, face, basis):
        rows.append(audit(scene, tail, moved, reference, surfaces, frame))
    failures = [r["frame"] for r in rows if failed(r)]
    report = {
        "rest_sections_mm": sections(points, faces),
        "surface_triangles": len(faces),
        "leaf_triangles": int(leaf.sum()),
        "failed_samples": failures,
        "drive": list(look_back(END)),
        "samples": rows,
    }
    OUT.mkdir(parents=True, exist_ok=True)
    (OUT / "check.json").write_text(json.dumps(report, indent=2), encoding="utf8")
    if failures:
        raise ValueError(f"Inspect Mature 07 samples {failures}")
    print("Checked centered stand and", END, "motion frames. Inspect root contacts and leaf orientation separately.")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--width", type=int)
    parser.add_argument("--samples", type=int)
    parser.add_argument("--gpu", action="store_true")
    parser.add_argument("--views", nargs="+", choices=VIEWS)
    parser.add_argument("--tail-only", action="store_true")
    parser.add_argument("--frame", type=int, choices=range(1, END + 1))
    parser.add_argument("--check", action="store_true")
    parser.add_argument("--sweep", action="store_true", help="37 orthographic views, 0 to 180 degrees")
    parser.add_argument("--save", action="store_true", help="Save keyed motion as mature.blend")
    parser.add_argument("--waist", action="store_true", help="Three dressed close-ups of the pelvic joint")
    parser.add_argument("--motion", action="store_true", help="Render the 05 look-back motion")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    animation = args.save or args.motion
    if sum((bool(args.views), args.sweep, args.check, animation, args.waist)) != 1:
        parser.error("Choose --views, --sweep, --check, --waist or --motion/--save")
    if (args.check or animation or args.waist) and (args.frame or args.tail_only):
        parser.error("Use --frame and --tail-only only with --views or --sweep")
    if args.width is None:
        args.width = 704 if animation else (450 if args.sweep else 480)
    if args.samples is None:
        args.samples = 24 if animation else 8
    if args.width < 16 or args.samples < 1:
        parser.error("Use positive samples and width >= 16")
    scene, rig, tail, face, basis = prepare(args.width, args.samples, args.gpu)
    if args.views or args.sweep:
        if args.frame:
            for _ in keyed_poses(scene, rig, tail, face, basis, args.frame):
                pass
        render(scene, tail, args.views, args.width, args.tail_only, args.frame, args.sweep)
    elif args.waist:
        render_waist(scene, args.width)
    elif args.check:
        check(scene, rig, tail, face, basis)
    else:
        turn(scene, rig, tail, face, basis, args.motion, args.save)


if __name__ == "__main__":
    main()
