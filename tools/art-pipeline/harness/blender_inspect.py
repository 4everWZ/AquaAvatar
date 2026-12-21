"""Blender 5.x background inspector & studio QA renderer for the Aqua Modeling Harness.

Opens a saved `.blend` read-only (never overwrites it), runs Gate G1 (tail curvature,
anti-kink, symmetry, anti-flip, grounding) and Gate G2 (manifoldness, textures, skin
weights <= 4 influences, AI Care BlendShapes), and optionally renders high-resolution
Cycles GPU views, tail-fluke junction macros, and posed deformation stress shots.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Matrix, Vector

HARNESS_DIR = Path(__file__).resolve().parent
BLENDER_DIR = HARNESS_DIR.parent / "blender"
for p in (str(HARNESS_DIR), str(BLENDER_DIR)):
    if p not in sys.path:
        sys.path.insert(0, p)

from blender_spatial_gates import (  # noqa: E402
    check_bloomers_and_tail_hole,
    check_floating_assemblies,
    check_hair_bounds,
    extract_anchors_and_tail_slices,
)
from tail_metrics import analyze_tail_mesh, evaluate_tail_gates  # noqa: E402

AI_CARE_KEYS = ("Mouth_Gulp_Open", "Cheek_Puff_Chew", "Eye_Peek_Curious", "Eye_Happy_Arc")

FORM_CONFIG = {
    "chibi": {
        "tail_name": "Aqua Q reference caudal skin",
        "face_obj": "Mzkagami | Original full body, with native vertex IDs",
        "arm_name": "Prefab rig | 171 ordered original bind matrices",
        "tail_chain": [
            "J_Opt_C_FoxTail1_01",
            "J_Opt_C_FoxTail2_01",
            "J_Opt_C_FoxTail3_01",
            "J_Opt_C_FoxTail4_01",
            "J_Opt_C_FoxTail5_01",
            "J_Opt_C_FoxTail5_end_01",
        ],
        "fluke_bones": ["Q fluke.L", "Q fluke.R"],
        "full_target": (0.0, 0.06, 0.64),
        "full_ortho": 1.48,
        "root_target": (0.0, 0.14, 0.33),
        "root_ortho": 0.68,
        "fluke_target": (0.0, 0.27, 0.10),
        "fluke_ortho": 0.66,
        "face_target": (0.0, -0.02, 0.85),
        "face_ortho": 0.64,
    },
    "mature": {
        "tail_name": "Aqua Mature | Pelvis-to-flukes",
        "face_obj": "Head",
        "arm_name": "Aqua | Mature character rig",
        "tail_chain": [f"Aqua_caudal_{i:02d}" for i in range(1, 8)],
        "fluke_bones": ["Aqua_fluke.L", "Aqua_fluke.R"],
        "full_target": (0.0, 0.16, 0.83),
        "full_ortho": 1.82,
        "root_target": (0.0, 0.14, 0.82),
        "root_ortho": 0.74,
        "fluke_target": (0.0, 0.32, 0.14),
        "fluke_ortho": 0.90,
        "face_target": (0.0, -0.02, 1.43),
        "face_ortho": 0.36,
    },
}


def _configure_cycles(scene, samples: int, gpu: bool) -> None:
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = False
    scene.cycles.seed = 0
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.render.use_persistent_data = True
    if gpu:
        try:
            from q_actions import configure_fast_cycles

            configure_fast_cycles(scene)
            scene.cycles.samples = samples
        except Exception:
            scene.cycles.device = "CPU"
    else:
        scene.cycles.device = "CPU"


def _eval_world_mesh(obj) -> tuple[list[tuple[float, float, float]], list[tuple[int, int, int]]]:
    deps = bpy.context.evaluated_depsgraph_get()
    ev = obj.evaluated_get(deps)
    me = ev.to_mesh()
    try:
        me.calc_loop_triangles()
        n = len(me.vertices)
        co = np.empty(n * 3, dtype=np.float32)
        me.vertices.foreach_get("co", co)
        pts = co.reshape((-1, 3))
        m = np.asarray(ev.matrix_world, dtype=np.float64)
        world = pts @ m[:3, :3].T + m[:3, 3]
        tris = [(int(t.vertices[0]), int(t.vertices[1]), int(t.vertices[2])) for t in me.loop_triangles]
        return [(float(p[0]), float(p[1]), float(p[2])) for p in world], tris
    finally:
        ev.to_mesh_clear()


def _check_tail_manifold(tail_obj) -> dict:
    bm = bmesh.new()
    bm.from_mesh(tail_obj.data)
    non_manifold = sum(1 for e in bm.edges if not e.is_manifold)
    loose_verts = sum(1 for v in bm.verts if len(v.link_edges) == 0)
    zero_area = sum(1 for f in bm.faces if f.calc_area() < 1e-12)
    bm.free()
    return {
        "non_manifold_edges": non_manifold,
        "loose_verts": loose_verts,
        "zero_area_faces": zero_area,
        "pass": non_manifold == 0 and loose_verts == 0,
    }


def _check_skin_weights(tail_obj, arm_obj) -> dict:
    if arm_obj is None:
        return {"pass": False, "error": "armature_missing"}
    has_mod = any(m.type == "ARMATURE" and m.object == arm_obj for m in tail_obj.modifiers)
    valid_bones = {b.name for b in arm_obj.data.bones}
    vg_names = {vg.index: vg.name for vg in tail_obj.vertex_groups}

    unweighted = 0
    over_4 = 0
    bad_sum = 0
    max_inf = 0
    unknown_groups: set[str] = set()
    used_bones: set[str] = set()

    for v in tail_obj.data.vertices:
        infs = []
        for g in v.groups:
            if g.weight > 1e-5:
                bname = vg_names.get(g.group, "")
                if bname in valid_bones:
                    infs.append((bname, g.weight))
                    used_bones.add(bname)
                else:
                    unknown_groups.add(bname)
        if not infs:
            unweighted += 1
        else:
            max_inf = max(max_inf, len(infs))
            if len(infs) > 4:
                over_4 += 1
            tot = sum(w for _, w in infs)
            if abs(tot - 1.0) > 0.02:
                bad_sum += 1

    return {
        "has_armature_modifier": has_mod,
        "used_bone_count": len(used_bones),
        "used_bones": sorted(used_bones),
        "unweighted_verts": unweighted,
        "over_4_influences": over_4,
        "unnormalized_verts": bad_sum,
        "max_influences": max_inf,
        "unknown_groups": sorted(unknown_groups),
        "pass": has_mod and unweighted == 0 and over_4 == 0 and bad_sum == 0 and len(used_bones) >= 3,
    }


def _check_shape_keys(face_obj) -> dict:
    if face_obj is None or not face_obj.data.shape_keys:
        return {"pass": False, "error": "shape_keys_missing"}
    kbs = face_obj.data.shape_keys.key_blocks
    basis = kbs.get("Basis")
    if basis is None:
        return {"pass": False, "error": "basis_missing"}
    n = len(basis.data)
    base_co = np.empty(n * 3, dtype=np.float32)
    basis.data.foreach_get("co", base_co)
    base_co = base_co.reshape((-1, 3))

    non_zero_rest = [kb.name for kb in kbs if kb.name != "Basis" and abs(kb.value) > 1e-4 and not kb.name.startswith("Q05 ")]
    key_deltas: dict[str, float] = {}
    missing = []
    too_small = []
    for key_name in AI_CARE_KEYS:
        kb = kbs.get(key_name)
        if kb is None:
            missing.append(key_name)
            continue
        arr = np.empty(n * 3, dtype=np.float32)
        kb.data.foreach_get("co", arr)
        delta_mm = float(np.linalg.norm(arr.reshape((-1, 3)) - base_co, axis=1).max() * 1000.0)
        key_deltas[key_name] = round(delta_mm, 2)
        if delta_mm < 2.5:
            too_small.append(key_name)

    return {
        "total_shape_keys": len(kbs) - 1,
        "missing_ai_care_keys": missing,
        "too_small_ai_care_keys": too_small,
        "ai_care_max_delta_mm": key_deltas,
        "non_zero_rest_keys": non_zero_rest,
        "pass": not missing and not too_small and not non_zero_rest,
    }


def _check_missing_images() -> list[str]:
    missing = []
    for img in bpy.data.images:
        if img.source == "FILE" and img.filepath and not img.packed_file:
            p = Path(bpy.path.abspath(img.filepath))
            if not p.is_file():
                missing.append(img.name)
    return missing


def _ensure_camera(scene):
    cam = scene.camera
    if cam is None or cam.type != "CAMERA":
        cam_data = bpy.data.cameras.new("Harness_Cam")
        cam = bpy.data.objects.new("Harness_Cam", cam_data)
        scene.collection.objects.link(cam)
        scene.camera = cam
    cam.rotation_mode = "XYZ"
    cam.data.type = "ORTHO"
    cam.data.sensor_fit = "VERTICAL"
    cam.data.shift_x = 0.0
    cam.data.shift_y = 0.0
    cam.data.clip_start = 0.05
    cam.data.clip_end = 30.0
    return cam


def _aim_ortho(cam, target: tuple[float, float, float], az_deg: float, el_deg: float, ortho_scale: float, dist: float = 4.2) -> None:
    az, el = math.radians(az_deg), math.radians(el_deg)
    axis = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
    cam.location = Vector(target) + axis * dist
    cam.rotation_euler = (-axis).to_track_quat("-Z", "Y").to_euler()
    cam.data.ortho_scale = ortho_scale
    bpy.context.view_layer.update()


def _render_shot(scene, cam, out_path: Path, target, az: float, el: float, ortho: float, w: int, h: int) -> None:
    scene.render.resolution_x = w
    scene.render.resolution_y = h
    _aim_ortho(cam, target, az, el, ortho)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    scene.render.filepath = str(out_path.resolve())
    bpy.ops.render.render(write_still=True)


def _apply_tail_stress_pose(arm_obj, cfg: dict, mode: str) -> dict:
    """Apply non-destructive pose-bone rotations on tail chain + flukes and return restore map."""
    saved = {}
    if arm_obj is None:
        return saved
    bones = arm_obj.pose.bones
    chain = [b for b in cfg["tail_chain"] if b in bones]
    flukes = [b for b in cfg["fluke_bones"] if b in bones]

    for bname in chain + flukes:
        pb = bones[bname]
        saved[bname] = (pb.rotation_mode, pb.rotation_quaternion.copy(), pb.rotation_euler.copy())

    def _rot_world(bname: str, axis: str, deg: float) -> None:
        pb = bones[bname]
        rest = pb.bone.matrix_local.to_3x3()
        delta = Matrix.Rotation(math.radians(deg), 3, axis)
        local_q = (rest.transposed() @ delta @ rest).to_quaternion()
        if pb.rotation_mode == "QUATERNION":
            pb.rotation_quaternion = (pb.rotation_quaternion @ local_q).normalized()
        else:
            q = pb.rotation_euler.to_quaternion() @ local_q
            pb.rotation_euler = q.to_euler(pb.rotation_mode)

    if mode in ("wag_L", "wag_R"):
        sign = 1.0 if mode == "wag_L" else -1.0
        for idx, bname in enumerate(chain):
            w = 0.35 + 0.65 * (idx / max(1, len(chain) - 1))
            _rot_world(bname, "Z", sign * 9.0 * w)
        if len(flukes) == 2:
            _rot_world(flukes[0], "Z", sign * 6.0)
            _rot_world(flukes[1], "Z", sign * 6.0)
    elif mode == "lift":
        for idx, bname in enumerate(chain):
            deg = 6.5 if idx >= 1 else 3.0
            _rot_world(bname, "X", deg)
        if len(flukes) == 2:
            _rot_world(flukes[0], "X", 8.0)
            _rot_world(flukes[1], "X", 8.0)
    bpy.context.view_layer.update()
    return saved


def _restore_pose(arm_obj, saved: dict) -> None:
    if arm_obj is None:
        return
    for bname, (rmode, rq, re) in saved.items():
        pb = arm_obj.pose.bones.get(bname)
        if pb is not None:
            pb.rotation_mode = rmode
            pb.rotation_quaternion = rq
            pb.rotation_euler = re
    bpy.context.view_layer.update()


def _render_expressions_2x2(scene, cam, face_obj, cfg: dict, out_path: Path, tile_res: int = 448) -> None:
    if face_obj is None or not face_obj.data.shape_keys:
        return
    kbs = face_obj.data.shape_keys.key_blocks
    orig_vals = {k: kbs[k].value for k in AI_CARE_KEYS if k in kbs}
    tmp_files = []
    try:
        for name in AI_CARE_KEYS:
            for k in AI_CARE_KEYS:
                if k in kbs:
                    kbs[k].value = 1.0 if k == name else 0.0
            p = out_path.parent / f"_tmp_expr_{name}.png"
            _render_shot(scene, cam, p, cfg["face_target"], 6.0, 1.5, cfg["face_ortho"], tile_res, tile_res)
            tmp_files.append(p)
    finally:
        for k, v in orig_vals.items():
            kbs[k].value = v

    imgs = [bpy.data.images.load(str(p.resolve()), check_existing=False) for p in tmp_files]
    w, h = imgs[0].size[0], imgs[0].size[1]
    sheet = bpy.data.images.new("_HarnessExpr2x2", width=w * 2, height=h * 2, alpha=True)
    canvas = np.zeros((h * 2, w * 2, 4), dtype=np.float32)
    for img, (ox, oy) in zip(imgs, ((0, h), (w, h), (0, 0), (w, 0))):
        buf = np.empty(w * h * 4, dtype=np.float32)
        img.pixels.foreach_get(buf)
        canvas[oy : oy + h, ox : ox + w, :] = buf.reshape((h, w, 4))
    sheet.pixels.foreach_set(canvas.ravel())
    sheet.filepath_raw = str(out_path.resolve())
    sheet.file_format = "PNG"
    sheet.save()
    for img in imgs:
        bpy.data.images.remove(img)
    bpy.data.images.remove(sheet)
    for p in tmp_files:
        p.unlink(missing_ok=True)


def _check_leg_clearance(tail_verts: list[tuple[float, float, float]], form: str) -> dict:
    """Verify zero penetration between steeper J-curve tail ventral surface and calves/socks/shoes."""
    body_name = "Mzkagami | Original full body, with native vertex IDs" if form == "chibi" else "Body"
    body_obj = bpy.data.objects.get(body_name)
    if body_obj is None:
        return {"pass": False, "error": f"body_obj_missing:{body_name}"}
    body_verts, _ = _eval_world_mesh(body_obj)
    if form == "chibi":
        slices = ((0.02, 0.06), (0.06, 0.10), (0.10, 0.15))
        x_lim = 0.12
        min_req_mm = 5.0
    else:
        slices = ((0.03, 0.09), (0.09, 0.16), (0.16, 0.26), (0.26, 0.36), (0.36, 0.48))
        x_lim = 0.14
        min_req_mm = 6.0

    slice_results = []
    worst_mm = 999.0
    for z0, z1 in slices:
        leg_ys = [p[1] for p in body_verts if z0 <= p[2] < z1 and abs(p[0]) <= x_lim]
        tail_ys = [p[1] for p in tail_verts if z0 <= p[2] < z1 and abs(p[0]) <= x_lim]
        if not leg_ys or not tail_ys:
            continue
        leg_max_y = max(leg_ys)
        tail_min_y = min(tail_ys)
        gap_mm = (tail_min_y - leg_max_y) * 1000.0
        worst_mm = min(worst_mm, gap_mm)
        slice_results.append({
            "z_band_m": [z0, z1],
            "leg_max_y_mm": round(leg_max_y * 1000.0, 2),
            "tail_min_y_mm": round(tail_min_y * 1000.0, 2),
            "gap_mm": round(gap_mm, 2),
        })

    if not slice_results:
        return {"pass": False, "error": "no_overlap_slices_found"}
    return {
        "body_object": body_name,
        "min_required_gap_mm": min_req_mm,
        "worst_gap_mm": round(worst_mm, 2),
        "slices": slice_results,
        "pass": worst_mm >= min_req_mm,
    }


def _check_bow_root_clearance(verts: list[tuple[float, float, float]], form: str) -> dict:
    """Verify zero blue tail bleed-through above/in-front-of Chibi waist bow or through Mature waist bow."""
    if form == "chibi":
        # Rear skirt top shelf & front of white bow knot sit at y <= 0.140, z >= 0.448 (harmonized 2.5-head Chibi)
        intruders = [p for p in verts if abs(p[0]) < 0.065 and p[1] <= 0.140 and p[2] > 0.448]
        max_z_mm = round(max((p[2] for p in verts if abs(p[0]) < 0.065 and p[1] <= 0.140), default=0.0) * 1000.0, 2)
        return {
            "intruding_verts": len(intruders),
            "front_of_bow_max_z_mm": max_z_mm,
            "limit_z_mm": 448.0,
            "pass": len(intruders) == 0,
        }
    # Mature: 06 | Rear waist wrap & Spring_61/62 bow loops occupy z >= 0.990, y >= 0.142;
    # upper Spring_63/64 ribbons drape at z in [0.94, 0.99], y >= 0.170.
    upper_intruders = [p for p in verts if abs(p[0]) < 0.12 and p[2] >= 0.985 and p[1] > 0.140]
    mid_intruders = [p for p in verts if abs(p[0]) < 0.12 and 0.94 <= p[2] < 0.985 and p[1] > 0.168]
    max_y_high_mm = round(max((p[1] for p in verts if abs(p[0]) < 0.12 and p[2] >= 0.985), default=0.0) * 1000.0, 2)
    return {
        "upper_bow_intruding_verts": len(upper_intruders),
        "ribbon_intruding_verts": len(mid_intruders),
        "upper_bow_max_y_mm": max_y_high_mm,
        "limit_y_mm": 140.0,
        "pass": len(upper_intruders) == 0 and len(mid_intruders) == 0,
    }


def _check_accessory_skin_weights(arm_obj, form: str) -> dict:
    """Verify rebuilt rear-bow/ribbon accessories also satisfy <=4 normalized WebGL2 skinning."""
    if form != "chibi" or arm_obj is None:
        return {"checked": [], "pass": True}
    parts = (
        "Ivory bow center wrap",
        "Ivory rear satin bow loop",
        "Ivory rear satin bow loop.001",
        "Ivory rear ribbon swallowtail",
        "Ivory rear ribbon swallowtail.001",
    )
    checked = {}
    all_ok = True
    for name in parts:
        obj = bpy.data.objects.get(name)
        if obj is None or obj.type != "MESH":
            continue
        res = _check_skin_weights(obj, arm_obj)
        # Single-bone Hips binding is valid for knot/loops -> override >=3 bone threshold for small accessories.
        ok = bool(res.get("has_armature_modifier") and res.get("unweighted_verts") == 0 and res.get("over_4_influences") == 0 and res.get("unnormalized_verts") == 0)
        checked[name] = {"unweighted": res.get("unweighted_verts"), "over_4": res.get("over_4_influences"), "pass": ok}
        if not ok:
            all_ok = False
    return {"checked": checked, "pass": all_ok}


def _render_motion_clip(scene, cam, tail_obj, arm_obj, face_obj, form: str, motion_dir: Path, width: int, samples: int, gpu: bool) -> dict:
    """Render continuous motion frames (Chibi 30f walk / Mature 75f look-back) & check anti-flip on sampled frames."""
    motion_dir.mkdir(parents=True, exist_ok=True)
    _configure_cycles(scene, samples=samples, gpu=gpu)
    # Keep fast direct-emission Cycles settings so 30/75 motion frames render cleanly on GPU
    scene.cycles.max_bounces = 0
    scene.cycles.diffuse_bounces = 0
    scene.cycles.glossy_bounces = 0
    scene.cycles.transmission_bounces = 0
    scene.cycles.volume_bounces = 0
    scene.cycles.transparent_max_bounces = 32
    checked_frames = {}
    frame_count = 0

    if form == "chibi":
        from q_actions_core import PoseCtx
        from q_actions_qq import WALK_ANGLE, WALK_FPS, pose_walk

        arm_obj.animation_data_clear()
        ctx = PoseCtx(arm_obj, face_obj)
        # Move spatial dress cleanup modifier before Armature during walk so striding legs aren't clipped
        mods = face_obj.modifiers
        cleanup_idx = mods.find("Q cleanup redundant rear dress and bow")
        if cleanup_idx > 0:
            mods.move(cleanup_idx, 0)
        scene.render.resolution_x = width
        scene.render.resolution_y = width
        _aim_ortho(cam, (0.0, 0.05, 0.67), WALK_ANGLE, 2.0, 1.56)
        for fi in range(WALK_FPS):
            t = fi / float(WALK_FPS)
            pose_walk(ctx, t)
            # Keep structural Q05 fit shape keys active while keeping expressions clean
            if face_obj.data.shape_keys:
                for kb in face_obj.data.shape_keys.key_blocks:
                    if kb.name.startswith("Q05 "):
                        kb.value = 1.0
            bpy.context.view_layer.update()
            if fi in (0, 8, 15, 21, 29):
                pv, pt = _eval_world_mesh(tail_obj)
                pm = analyze_tail_mesh(pv, pt, form)
                checked_frames[f"{fi:02d}"] = {
                    "flipped": pm["dorsal_flipped_faces"] + pm["ventral_flipped_faces"],
                    "min_thick_mm": pm["min_fluke_thickness_mm"],
                    "min_z_mm": pm["min_z_mm"],
                    "checked_cells": pm["dorsal_faces_checked"],
                }
            scene.render.filepath = str((motion_dir / f"{fi:02d}.png").resolve())
            bpy.ops.render.render(write_still=True)
            frame_count += 1
    else:
        from mature_06 import keyed_poses
        from mature_tail_study import END, camera as mature_camera, contact_plane

        basis = {pb.name: pb.rotation_quaternion.copy() for pb in arm_obj.pose.bones}
        face_keys = face_obj.data.shape_keys.key_blocks
        contact_plane()
        mature_camera(scene, 32)
        scene.render.resolution_x = width
        scene.render.resolution_y = round(width * 1.35)
        for fi, _ in keyed_poses(scene, arm_obj, tail_obj, face_keys, basis, end=END):
            if fi in (1, 10, 19, 30, 43, 60, 75):
                pv, pt = _eval_world_mesh(tail_obj)
                pm = analyze_tail_mesh(pv, pt, form)
                checked_frames[f"{fi:02d}"] = {
                    "flipped": pm["dorsal_flipped_faces"] + pm["ventral_flipped_faces"],
                    "min_thick_mm": pm["min_fluke_thickness_mm"],
                    "min_z_mm": pm["min_z_mm"],
                    "checked_cells": pm["dorsal_faces_checked"],
                }
            scene.render.filepath = str((motion_dir / f"{fi:02d}.png").resolve())
            bpy.ops.render.render(write_still=True)
            frame_count += 1

    motion_ok = frame_count > 0 and all(
        v["flipped"] == 0 and v["checked_cells"] >= 4 and v["min_thick_mm"] > 0.3 and v["min_z_mm"] >= -3.5
        for v in checked_frames.values()
    )
    return {"frames_rendered": frame_count, "sampled_checks": checked_frames, "pass": motion_ok}


def run_inspect(
    blend_path: Path,
    form: str,
    out_json: Path,
    render_dir: Path | None,
    render_standard: bool,
    render_macros: bool,
    render_motion: bool,
    motion_width: int,
    motion_samples: int,
    width: int,
    samples: int,
    gpu: bool,
) -> dict:
    cfg = FORM_CONFIG[form]
    bpy.ops.wm.open_mainfile(filepath=str(blend_path.resolve()), load_ui=False, use_scripts=False)
    scene = bpy.context.scene
    bpy.context.view_layer.update()

    tail_obj = bpy.data.objects.get(cfg["tail_name"])
    face_obj = bpy.data.objects.get(cfg["face_obj"])
    arm_obj = bpy.data.objects.get(cfg["arm_name"])
    if tail_obj is None:
        raise RuntimeError(f"Tail object not found: {cfg['tail_name']}")

    verts, tris = _eval_world_mesh(tail_obj)
    tail_metrics = analyze_tail_mesh(verts, tris, form)
    tail_metrics["fluke_profile"] = tail_obj.data.get("fluke_profile", "legacy")
    tail_gate = evaluate_tail_gates(tail_metrics, form)
    manifold = _check_tail_manifold(tail_obj)
    weights = _check_skin_weights(tail_obj, arm_obj)
    acc_weights = _check_accessory_skin_weights(arm_obj, form)
    bow_clear = _check_bow_root_clearance(verts, form)
    leg_clear = _check_leg_clearance(verts, form)
    skeys = _check_shape_keys(face_obj)
    missing_imgs = _check_missing_images()
    floating = check_floating_assemblies(form)
    hair_bounds = check_hair_bounds(form)
    bloomer_check = check_bloomers_and_tail_hole(form, arm_obj, verts)
    body_anchors, tail_slices = extract_anchors_and_tail_slices(form, verts)

    # Stress-pose deformation audit (real bone wag + lift). Require >=4 verified two-sided blade cells!
    stress_results = {}
    for mode in ("wag_L", "wag_R", "lift"):
        saved = _apply_tail_stress_pose(arm_obj, cfg, mode)
        try:
            p_verts, p_tris = _eval_world_mesh(tail_obj)
            pm = analyze_tail_mesh(p_verts, p_tris, form)
            stress_results[mode] = {
                "dorsal_faces_checked": pm["dorsal_faces_checked"],
                "ventral_faces_checked": pm["ventral_faces_checked"],
                "dorsal_flipped_faces": pm["dorsal_flipped_faces"],
                "ventral_flipped_faces": pm["ventral_flipped_faces"],
                "min_fluke_thickness_mm": pm["min_fluke_thickness_mm"],
                "dorsal_junction_max_turn_deg": pm["dorsal_junction_max_turn_deg"],
                "pass": (
                    pm["dorsal_faces_checked"] >= 4
                    and pm["ventral_faces_checked"] >= 4
                    and pm["dorsal_flipped_faces"] == 0
                    and pm["ventral_flipped_faces"] == 0
                    and pm["min_fluke_thickness_mm"] > 0.4
                ),
            }
        finally:
            _restore_pose(arm_obj, saved)

    rendered_files: list[str] = []
    if render_dir is not None and (render_standard or render_macros):
        render_dir.mkdir(parents=True, exist_ok=True)
        _configure_cycles(scene, samples=samples, gpu=gpu)
        cam = _ensure_camera(scene)
        # Hide shadow plane on closeup/macro views so silhouette reads cleanly; keep clean full framing.
        full_h = width if form == "chibi" else round(width * 1.35)
        if render_standard:
            std_shots = [
                ("front.png", cfg["full_target"], 0, 1, cfg["full_ortho"], width, full_h),
                ("angle.png", cfg["full_target"], 42, 2, cfg["full_ortho"], width, full_h),
                ("side.png", cfg["full_target"], 90, 1, cfg["full_ortho"], width, full_h),
                ("back-angle.png", cfg["full_target"], 135, 3, cfg["full_ortho"], width, full_h),
                ("rear.png", cfg["full_target"], 180, 1, cfg["full_ortho"], width, full_h),
                ("hero.png", cfg["full_target"], 120, 10, cfg["full_ortho"], width, full_h),
                ("root-side.png", cfg["root_target"], 90, 2, cfg["root_ortho"], width, round(width * 0.78)),
                ("root-angle.png", cfg["root_target"], 135, 6, cfg["root_ortho"], width, round(width * 0.78)),
                ("root-rear.png", cfg["root_target"], 180, 4, cfg["root_ortho"], width, round(width * 0.78)),
                ("desktop-320.png", cfg["full_target"], 26, 4, cfg["full_ortho"], 320 if form == "chibi" else 240, 320),
            ]
            for fname, tgt, az, el, sc, rw, rh in std_shots:
                p = render_dir / fname
                _render_shot(scene, cam, p, tgt, az, el, sc, rw, rh)
                rendered_files.append(fname)
            _render_expressions_2x2(scene, cam, face_obj, cfg, render_dir / "expressions.png", tile_res=min(448, width // 2))
            rendered_files.append("expressions.png")

        if render_macros:
            macro_res = max(512, round(width * 0.85))
            macros = [
                ("fluke-side.png", cfg["fluke_target"], 90, 4, cfg["fluke_ortho"], macro_res, round(macro_res * 0.75)),
                ("fluke-top.png", cfg["fluke_target"], 180, 62, cfg["fluke_ortho"] * 1.12, macro_res, round(macro_res * 0.75)),
                ("fluke-rear-3q.png", cfg["fluke_target"], 142, 18, cfg["fluke_ortho"] * 1.05, macro_res, round(macro_res * 0.75)),
                ("face-closeup.png", cfg["face_target"], 10, 2, cfg["face_ortho"], macro_res, macro_res),
                (
                    "hair-side.png",
                    (0.0, 0.08, 0.80) if form == "chibi" else (0.0, 0.10, 1.32),
                    90,
                    2,
                    0.78 if form == "chibi" else 0.72,
                    macro_res,
                    macro_res,
                ),
            ]
            for fname, tgt, az, el, sc, rw, rh in macros:
                p = render_dir / fname
                _render_shot(scene, cam, p, tgt, az, el, sc, rw, rh)
                rendered_files.append(fname)

            # Structure-4K Row 4 verification shots: lifted-tail under-skirt bloomers & ruffled tail-hole macro!
            saved_lift = _apply_tail_stress_pose(arm_obj, cfg, "lift")
            try:
                _render_shot(
                    scene,
                    cam,
                    render_dir / "bloomer-lift.png",
                    (0.0, 0.12, 0.28) if form == "chibi" else (0.0, 0.12, 0.68),
                    146,
                    -24,
                    0.66 if form == "chibi" else 0.80,
                    macro_res,
                    round(macro_res * 0.80),
                )
                rendered_files.append("bloomer-lift.png")
                # Temporary cutaway of outer overskirt ONLY for anatomical tail-hole ruffle verification
                cutaway_names = (
                    ("Pleated navy overskirt • rear caudal opening", "Q05 skirt lining", "Q05 pleated underskirt",
                     "Ruffled gathered petticoat tier 1", "Ruffled gathered petticoat tier 2",
                     "Rounded ruffle piping 1", "Rounded ruffle piping 2",
                     "Continuous hem border", "Continuous hem border.001", "Continuous hem border.002",
                     "Ivory bow center wrap", "Ivory rear satin bow loop", "Ivory rear satin bow loop.001",
                     "Ivory rear ribbon swallowtail", "Ivory rear ribbon swallowtail.001")
                    if form == "chibi"
                    else ("Aqua | Draped skirt left", "Aqua | Draped skirt right",
                          "Aqua | Draped skirt left | inner gathered lavender", "Aqua | Draped skirt left | outer gathered ivory",
                          "Aqua | Draped skirt right | inner gathered lavender", "Aqua | Draped skirt right | outer gathered ivory",
                          "06 | Pleated rear lining", "06 | Rear waist wrap",
                          "Mature waist bow | folded silk knot", "Spring_61_ribbon_left_loop",
                          "Spring_62_ribbon_right_loop", "Spring_63_ribbon_left_tail", "Spring_64_ribbon_right_tail")
                )
                prev_hides = {}
                hide_prefixes = (
                    ("Crossed gold stems", "Fine linking arch", "Gold petal embroidery", "Tiny gold cross")
                    if form == "chibi"
                    else ()
                )
                for co in bpy.data.objects:
                    if co.name in cutaway_names or any(co.name.startswith(pf) for pf in hide_prefixes):
                        prev_hides[co.name] = co.hide_render
                        co.hide_render = True
                try:
                    _render_shot(
                        scene,
                        cam,
                        render_dir / "bloomer-hole.png",
                        (0.0, 0.10, 0.33) if form == "chibi" else (0.0, 0.10, 0.85),
                        152,
                        -6,
                        0.48 if form == "chibi" else 0.58,
                        macro_res,
                        round(macro_res * 0.82),
                    )
                    rendered_files.append("bloomer-hole.png")
                finally:
                    for cname, ph in prev_hides.items():
                        co = bpy.data.objects.get(cname)
                        if co is not None:
                            co.hide_render = ph
            finally:
                _restore_pose(arm_obj, saved_lift)

            # Render real bone-driven stress poses for visual deformation QA.
            pose_res = max(512, round(width * 0.75))
            pose_h = pose_res if form == "chibi" else round(pose_res * 1.25)
            for mode, fname, az, el in (
                ("wag_L", "pose-wag-L.png", 142, 14),
                ("wag_R", "pose-wag-R.png", -142, 14),
                ("lift", "pose-lift.png", 98, 6),
            ):
                saved = _apply_tail_stress_pose(arm_obj, cfg, mode)
                try:
                    p = render_dir / fname
                    _render_shot(scene, cam, p, cfg["full_target"], az, el, cfg["full_ortho"] * 1.05, pose_res, pose_h)
                    rendered_files.append(fname)
                finally:
                    _restore_pose(arm_obj, saved)

    motion_report = None
    if render_dir is not None and render_motion:
        cam = _ensure_camera(scene)
        motion_report = _render_motion_clip(
            scene,
            cam,
            tail_obj,
            arm_obj,
            face_obj,
            form,
            render_dir / "motion",
            width=motion_width,
            samples=motion_samples,
            gpu=gpu,
        )

    g2_pass = (
        manifold["pass"]
        and weights["pass"]
        and acc_weights["pass"]
        and bow_clear["pass"]
        and leg_clear["pass"]
        and skeys["pass"]
        and len(missing_imgs) == 0
        and floating["pass"]
        and hair_bounds["pass"]
        and bloomer_check["pass"]
    )
    stress_pass = all(v["pass"] for v in stress_results.values())
    motion_ok = True if motion_report is None else bool(motion_report["pass"])
    report = {
        "form": form,
        "blend": blend_path.name,
        "blender_version": bpy.app.version_string,
        "body_anchors": body_anchors,
        "tail_slices": tail_slices,
        "g1_tail_metrics": tail_metrics,
        "g1_tail_gate": tail_gate,
        "g2_manifold": manifold,
        "g2_skin_weights": weights,
        "g2_accessory_weights": acc_weights,
        "g2_bow_clearance": bow_clear,
        "g2_leg_clearance": leg_clear,
        "g2_shape_keys": skeys,
        "g2_missing_images": missing_imgs,
        "g2_floating_check": floating,
        "g2_hair_bounds": hair_bounds,
        "g2_bloomer_check": bloomer_check,
        "g2_pass": g2_pass,
        "g2_stress_poses": stress_results,
        "g2_stress_pass": stress_pass,
        "motion_report": motion_report,
        "rendered_files": rendered_files,
        "overall_pass": bool(tail_gate["pass"] and g2_pass and stress_pass and motion_ok),
    }
    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print("HARNESS_INSPECT:", json.dumps({
        "form": form,
        "g1_pass": tail_gate["pass"],
        "g1_failures": tail_gate["failures"],
        "g2_pass": g2_pass,
        "stress_pass": stress_pass,
        "overall_pass": report["overall_pass"],
    }, ensure_ascii=False), flush=True)
    return report


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    p = argparse.ArgumentParser(description="Inspect Aqua .blend and render harness QA views")
    p.add_argument("--blend", type=Path, required=True)
    p.add_argument("--form", choices=("chibi", "mature"), required=True)
    p.add_argument("--out-json", type=Path, required=True)
    p.add_argument("--render-dir", type=Path, default=None)
    p.add_argument("--render-standard", action="store_true")
    p.add_argument("--render-macros", action="store_true")
    p.add_argument("--render-motion", action="store_true")
    p.add_argument("--motion-width", type=int, default=640)
    p.add_argument("--motion-samples", type=int, default=14)
    p.add_argument("--width", type=int, default=896)
    p.add_argument("--samples", type=int, default=20)
    p.add_argument("--gpu", action="store_true")
    return p.parse_args(argv)


if __name__ == "__main__":
    args = _parse_args()
    run_inspect(
        blend_path=args.blend,
        form=args.form,
        out_json=args.out_json,
        render_dir=args.render_dir,
        render_standard=args.render_standard,
        render_macros=args.render_macros,
        render_motion=args.render_motion,
        motion_width=args.motion_width,
        motion_samples=args.motion_samples,
        width=args.width,
        samples=args.samples,
        gpu=args.gpu,
    )
