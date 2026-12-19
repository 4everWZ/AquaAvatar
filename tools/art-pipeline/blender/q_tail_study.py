"""Isolated Q walk study. Compare a grounded trailing tail under a longer lens with 03."""
from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from model_render import (
    CAM_TARGET, CLIPS_SPEC, DESIGN_SIZE, ORTHO_SCALE, REPO_ROOT, PoseCtx,
    apply_clip_frame, clip_angle, configure_fast_cycles, ensure_props, ensure_shadow_plane,
    make_mat_caches, point_camera, render_file, set_shadow_visible, set_visibility_mode,
    setup_inner_lineart_compositor, walk_phases, walk_sample,
)
from check_q_reading import Surface
from check_q_walk import verify_frame
from q_illustration import illustrate

OUTPUT = REPO_ROOT / ".local/reviews/chibi-tail-04"
N = CLIPS_SPEC["walk"]["frames"]
LENS_DISTANCE = 6.3
ELEVATION = math.radians(3.2)


def lens(camera):
    """Match the design scale on the plane through the subject. Use real perspective."""
    angle = math.radians(clip_angle(CLIPS_SPEC["walk"]))
    axis = Vector((math.sin(angle) * math.cos(ELEVATION), -math.cos(angle) * math.cos(ELEVATION),
                   math.sin(ELEVATION)))
    camera.location = CAM_TARGET + axis * LENS_DISTANCE
    camera.rotation_euler = (-axis).to_track_quat("-Z", "Y").to_euler()
    camera.data.type = "PERSP"
    camera.data.sensor_fit = "HORIZONTAL"
    camera.data.lens = camera.data.sensor_width * LENS_DISTANCE / ORTHO_SCALE
    bpy.context.view_layer.update()


def screen(camera, points):
    mat = np.asarray(camera.matrix_world.inverted())
    p = points @ mat[:3, :3].T + mat[:3, 3]
    scale = DESIGN_SIZE / ORTHO_SCALE
    if camera.data.type == "PERSP":
        scale = scale * LENS_DISTANCE / -p[:, 2:3]
    return DESIGN_SIZE / 2 + p[:, :2] * np.array([1, -1]) * scale


def positions(mesh):
    out = np.empty((len(mesh.vertices), 3), dtype=np.float32)
    mesh.vertices.foreach_get("co", out.ravel())
    return out


def put(mesh, coords):
    mesh.vertices.foreach_set("co", np.ascontiguousarray(coords, dtype=np.float32).ravel())
    mesh.update()
    bpy.context.view_layer.update()


def glide(points, phase):
    """Apply a smooth post-skin bend, with flukes following the loaded hip through the turn."""
    p = points.copy()
    x, y, z = points.T
    v = np.clip((0.285 - z) / 0.203, 0, 1)
    bend = v * v * (3 - 2 * v)
    swing = math.sin(phase - 0.95)
    drag = math.cos(2 * phase - 0.94)
    twist = math.radians(22.0 - 4.0 * math.cos(phase - 1.2)) * bend
    sin, cos = np.sin(twist), np.cos(twist)
    # The grounded leaves rotate together in the ground plane. Never apply a billboarding roll.
    p[:, 0] = x * cos - (y - 0.352) * sin + bend * (0.049 + 0.012 * swing)
    p[:, 1] = 0.352 + x * sin + (y - 0.352) * cos + bend * (0.095 + 0.005 * drag)
    # Soften the underside against the floor while keeping both load-bearing edges planted.
    rise = np.maximum(0, z - 0.0025)
    load = 0.31 + 0.07 * np.tanh(x / 0.085) * math.sin(phase - 1.18)
    p[:, 2] -= load * rise * np.exp(-np.square(rise / 0.036))
    return p


def narrow_tip(points, rest):
    """Taper only the outside third, preserving root, fork, and both existing contacts."""
    x = rest[:, 0]
    ends = points[[x.argmin(), x.argmax()], :2]
    lateral = ends[1] - ends[0]
    lateral /= np.linalg.norm(lateral)
    back = np.array([-lateral[1], lateral[0]])
    depth = (points[:, :2] - ends.mean(axis=0)) @ back
    u = np.clip((np.abs(x) - 0.166) / (np.max(abs(x)) - 0.166), 0, 1)
    taper = u**2
    result = points.copy()
    result[:, :2] += (0.017 * np.sign(x) * taper)[:, None] * lateral
    result[:, :2] -= (0.53 * depth * taper)[:, None] * back
    result[:, 2] -= 0.64 * taper * np.maximum(points[:, 2] - 0.0025, 0)
    return result


def belly_color(tail):
    """Rest-space underside stripe terminating under the split, with a cool leaf edge."""
    from q_illustration import mix

    def smooth(a):
        t = np.clip(a, 0, 1)
        return t * t * (3 - 2 * t)

    mesh = tail.data
    pts = positions(mesh)
    x, y, z = pts.T
    n = np.empty_like(pts)
    mesh.vertices.foreach_get("normal", n.ravel())
    belly = smooth((-n[:, 1] - 0.15 - np.abs(x) * 2.4) / 0.78) * smooth((z - 0.072) / 0.065)
    underside = smooth((-n[:, 2] - 0.18) / 0.63) * smooth((0.12 - z) / 0.05)
    edge = smooth((np.abs(x) - 0.048) / 0.19) * smooth((0.126 - z) / 0.094)
    # Paint through the transition, softening the seam where the caudal
    # underside meets the leaf edge without sending the stripe up the back.
    join = np.exp(-np.square(x / 0.085) - np.square((z - 0.094) / 0.048))
    ventral = np.maximum(belly, underside)
    ventral = ventral * (1 - join) + join * smooth((0.33 - y) / 0.13) * 0.85
    edges = np.empty((len(mesh.edges), 2), dtype=np.int32)
    mesh.edges.foreach_get("vertices", edges.ravel())
    a, b = edges.T
    count = np.bincount(edges.ravel())
    for _ in range(12):
        mean = (np.bincount(a, ventral[b], minlength=len(count)) +
                np.bincount(b, ventral[a], minlength=len(count))) / count
        ventral += 0.8 * (mean - ventral)
    colors = np.stack([ventral, edge, np.zeros_like(x), np.ones_like(x)], axis=1)
    attr = mesh.color_attributes.new("Q ventral band", "FLOAT_COLOR", "POINT")
    attr.data.foreach_set("color", colors.astype(np.float32).ravel())
    # Reserve the external hull and skip the normal-Sobel crease at the fork.
    tail.material_slots[0].material.pass_index = 1
    tree = tail.material_slots[0].material.node_tree
    source = tree.nodes.new("ShaderNodeVertexColor")
    source.layer_name = attr.name
    channels = tree.nodes.new("ShaderNodeSeparateColor")
    tree.links.new(source.outputs["Color"], channels.inputs["Color"])
    emit = next(node for node in tree.nodes if node.type == "EMISSION")
    socket = emit.inputs["Color"]
    color = mix(tree, channels.outputs[1], socket.links[0].from_socket, (0.08, 0.28, 0.55), "SCREEN")
    color = mix(tree, channels.outputs[0], color, (0.53, 0.58, 0.88))
    tree.links.new(color, socket)


def design_features(rest):
    x, y, z = rest.T
    def far(mask):
        return int(np.argmax(np.where(mask, y, -np.inf)))
    return [far((abs(x) < 0.005) & (z < 0.14)), far(x > 0.17), far(x < -0.17)]


def check_fork(before, after, tris, ids, camera, rest):
    # Inspect the actual physical skin, excluding its inverted ink shell.
    def normals(mesh):
        a, b, c = mesh[tris].transpose(1, 0, 2)
        n = np.cross(b - a, c - a)
        return n / np.maximum(np.linalg.norm(n, axis=1, keepdims=True), 1e-12)
    old, new = normals(before), normals(after)
    leaf = before[tris, 2].max(axis=1) < 0.145
    dorsal = leaf & (old[:, 2] > 0.55)
    ventral = leaf & (old[:, 2] < -0.55)
    zmin = float(new[dorsal, 2].min())
    zmax = float(new[ventral, 2].max())
    alignment = (old * new).sum(axis=1)
    agreement = float(alignment[dorsal].min())
    lower = float(alignment[ventral].min())
    # Compare the same 4 mm rest-space strip near each tip, not a screen bounding box.
    sections = [np.abs(rest[:, 0] - x) < 0.002 for x in (-0.24, 0.24)]
    thickness = [float(np.ptp(after[s, 2])) * 1000 for s in sections]
    original = [float(np.ptp(before[s, 2])) * 1000 for s in sections]
    if zmax >= 0 or lower < 0.65 or min(thickness) <= 0:
        raise ValueError(f"Inverted underside or collapsed leaf: {zmax}, {lower}, {thickness}")
    notch, near, far = after[ids]
    if zmin <= 0 or agreement < 0.65 or (near[1] + far[1]) / 2 < notch[1]:
        raise ValueError(f"Reversed dorsal surface or lost notch: {zmin}, {agreement}, {after[ids]}")
    proj = screen(camera, after[ids])
    return {"dorsal_min_z": zmin, "normal_dot": agreement, "ventral_max_z": zmax,
            "ventral_dot": lower, "outer_height_mm": thickness, "original_outer_height_mm": original,
            "near_far_px": proj.tolist(),
            "fork_depth_mm": float(((near[1] + far[1]) / 2 - notch[1]) * 1000),
            "tip_depth_px": abs(float(proj[1, 1] - proj[2, 1]))}


def isolate(scene, tail, before, rest, folder):
    """Render the same evaluated skin from four physical directions. Keep its dorsal side identifiable."""
    for obj in scene.objects:
        if obj.type == "MESH":
            obj.hide_render = obj != tail
    outer = before[[rest[:, 0].argmin(), rest[:, 0].argmax()]]
    axis = Vector(outer[1] - outer[0])
    axis.z = 0
    axis.normalize()
    back = Vector((-axis.y, axis.x, 0))
    up = Vector((0, 0, 1))
    target = Vector((before.min(axis=0) + before.max(axis=0)) * 0.5)
    camera = scene.camera
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = 0.83
    for key, direction in (("rear", back + 0.075 * up), ("side", axis + 0.075 * up),
                           ("dorsal", up + 0.015 * back), ("ventral", -up + 0.015 * back)):
        camera.location = target + direction.normalized() * 5.0
        camera.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()
        bpy.context.view_layer.update()
        render_file(scene, folder / (key + ".png"))


def main():
    args = argparse.ArgumentParser()
    args.add_argument("--tip", action="store_true", help="Study tapered tips and a continuous ventral stripe.")
    args.add_argument("--turnaround", action="store_true", help="Check the rear, side, top and bottom at second contact.")
    args.add_argument("--frames", type=int, choices=range(N), nargs="+", help="Render selected poses under samples/.")
    args.add_argument("--cpu", action="store_true", help="Use CPU when the GPU is occupied.")
    args.add_argument("--check", action="store_true", help="Only measure geometry, do not render.")
    opts = args.parse_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])
    if opts.turnaround:
        if opts.check or opts.frames:
            args.error("--turnaround renders only the isolated tail")
        opts.frames = [22]
    output = OUTPUT / "tapered" if opts.tip else OUTPUT
    if not bpy.app.background:
        raise RuntimeError("Use an independent background process")
    bpy.ops.wm.open_mainfile(filepath=str(REPO_ROOT / ".local/sprite-build/q/aqua_q_master.blend"))
    arm = bpy.data.objects["Prefab rig | 171 ordered original bind matrices"]
    body = bpy.data.objects["Mzkagami | Original full body, with native vertex IDs"]
    tail = bpy.data.objects["Aqua Q reference caudal skin"]
    arm.animation_data_clear()
    ctx, props = PoseCtx(arm, body), ensure_props(arm)
    scene = bpy.context.scene
    camera = scene.camera
    shadow = ensure_shadow_plane()
    shadow.scale = (1.6, 1.6, 1)
    for node in shadow.active_material.node_tree.nodes:
        if node.type == "MAP_RANGE" and node.inputs["From Max"].default_value == 0.5:
            node.inputs["From Min"].default_value = 0.62
            node.inputs["From Max"].default_value = 0.84
        elif node.type == "MAP_RANGE" and abs(node.inputs["From Min"].default_value - 0.18) < 0.0001:
            node.inputs["From Min"].default_value = 0.59
            node.inputs["From Max"].default_value = 1.0
    if not opts.check:
        configure_fast_cycles(scene)
        if opts.cpu:
            scene.cycles.device = "CPU"
        setup_inner_lineart_compositor(scene)
        illustrate(scene, body, production=True)
        if opts.tip:
            belly_color(tail)
        scene.render.use_persistent_data = True
    caches = make_mat_caches(body)
    rest = positions(tail.data)
    ids = design_features(rest)
    print("notch, near and far leaf", rest[ids], flush=True)
    deform = next(m for m in tail.modifiers if m.type == "ARMATURE")
    ink = next(m for m in tail.modifiers if m.type == "SOLIDIFY")
    output.mkdir(parents=True, exist_ok=True)
    reports = []
    for i in opts.frames if opts.frames is not None else range(N + 1):
        deform.show_viewport = deform.show_render = True
        put(tail.data, rest)
        apply_clip_frame(ctx, props, "walk", i)
        set_shadow_visible(shadow, "walk", i)
        set_visibility_mode(body, caches, None, None, True)
        point_camera(camera, clip_angle(CLIPS_SPEC["walk"]), tuple(CAM_TARGET), ORTHO_SCALE)
        bpy.context.view_layer.update()
        sample = walk_sample(arm, camera, i / N)
        ink.show_viewport = False
        bpy.context.view_layer.update()
        before = positions(tail.evaluated_get(bpy.context.evaluated_depsgraph_get()).data)
        baseline = screen(camera, before[ids])
        shape = narrow_tip(before, rest) if opts.tip else before
        updated = glide(shape, math.tau * walk_phases(i / N)["L"])
        ink.show_viewport = True
        deform.show_viewport = deform.show_render = False
        put(tail.data, updated)
        _, floor, _ = verify_frame(ctx, camera, sample, i, {})
        surface = Surface(tail, bpy.context.evaluated_depsgraph_get())
        lens(camera)
        report = check_fork(before, updated, surface.triangles[surface.slots == 0], ids, camera, rest)
        tips = [surface.points[surface.weighted_to("Q fluke." + side)] for side in ("L", "R")]
        ground = [points[points[:, 2].argmin()] for points in tips]
        ground_z = [float(point[2]) * 1000 for point in ground]
        # The old contact tracks use the level orthographic camera. Report the
        # uncompensated screen path to avoid reusing them blindly with this lens.
        contacts = {}
        for side in sample["contacts"]:
            bone = arm.pose.bones["J_Bip_" + side + "_Foot"]
            marker = arm.matrix_world @ bone.head.lerp(bone.tail, 0.36)
            marker.z = 0
            u, v = screen(camera, np.array([marker]))[0]
            contacts[side] = [float(u - sample["travel"] * DESIGN_SIZE), float(v)]
        report.update(index=i, contact_mm=max(float(floor), *map(abs, ground_z)),
                      leaf_contacts_mm=ground_z, ground_px=screen(camera, np.array(ground)).tolist(),
                      projected_foot=contacts, old_tip_depth_px=float(abs(baseline[1, 1] - baseline[2, 1])))
        reports.append(report)
        print("CHECK", i, round(report["normal_dot"], 3), round(report["tip_depth_px"], 3), flush=True)
        if opts.turnaround:
            isolate(scene, tail, updated, rest, output / "views")
            break
        if i == 0:
            first = updated.copy()
        if i == N:
            if not np.allclose(first, updated, atol=1e-5):
                raise ValueError("Tail does not close")
        elif not opts.check:
            folder = "samples" if opts.frames else "stage"
            render_file(scene, output / folder / f"walk_{i:03d}.png")
    if not opts.frames:
        (output / "geometry.json").write_text(json.dumps(reports, indent=2), encoding="utf-8")
    scene.render.use_persistent_data = False


if __name__ == "__main__":
    main()
