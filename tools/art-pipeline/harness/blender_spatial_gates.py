"""3D Spatial Hard Gates for Blender Inspector: Zero-Floating, Hair Bounds, Bloomers & Anchors.

Runs inside headless Blender 5.x (uses `bpy`, `bmesh`, `numpy`, `mathutils.bvhtree.BVHTree`).
Enforces Q1/Q2/Q3 guarantees:
  - Zero floating accessories/bows/hair chunks (graph connectivity to Core + direct anchor seating)
  - Rear hair protrusion bounds aligned to 4K Side 90° pixels
  - Under-skirt bloomers + ruffled elastic tail-hole collar integrity, skinning, and zero poke-through
  - Exact 3D body anchors (`crown_z_m`, `heel_back_y_m`, `skirt_max_w_m`, `head_w_m`, `waist_bow_w_mm`)
    and stratified 3D tail slices for SVG blueprints in `audit_workbench.py`.
"""

from __future__ import annotations

import math
from collections import deque
from typing import Any

import bmesh
import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

CORE_OBJECTS = {
    "chibi": {
        "Mzkagami | Original full body, with native vertex IDs",
        "Pleated navy overskirt • rear caudal opening",
        "Aqua Q reference caudal skin",
    },
    "mature": {
        "Body",
        "Head",
        "Hair",
        "Aqua Mature | Pelvis-to-flukes",
        "Aqua | Draped skirt left",
        "Aqua | Draped skirt right",
        "06 | Rear waist wrap",
    },
}

BLOOMER_NAMES = {
    "chibi": ("Aqua Chibi | Under-skirt bloomers", "Aqua Chibi | Tail-hole ruffle"),
    "mature": ("Aqua Mature | Under-skirt bloomers", "Aqua Mature | Tail-hole ruffle"),
}

HAIR_MAX_Y_LIMIT_MM = {
    "chibi": 345.0,   # True 4K heel-calibrated target 325.5 mm (was wrongly clamped to 268mm on stale heel anchor)
    "mature": 325.0,  # True 4K heel-calibrated target 304.5 mm (was wrongly clamped to 268mm on stale heel anchor)
}

SKIP_KEYWORDS = ("shadow", "floor", "plane", "contact")
FORM_BODY = {"chibi": "Mzkagami | Original full body, with native vertex IDs", "mature": "Body"}


def lower_tail_body_intersections(form: str, vertices, triangles) -> int:
    """Test the moving tail against the lower body, excluding the seated root."""
    body = bpy.data.objects[FORM_BODY[form]]
    deps = bpy.context.evaluated_depsgraph_get()
    body_tree = BVHTree.FromObject(body, deps)
    # FromObject is in object coordinates. Select the lower bands in world
    # space first to include shoes and socks, regardless of the rig origin.
    z_limit = 0.16 if form == "chibi" else 0.48
    points = np.asarray(vertices)
    faces = np.asarray(triangles)
    low = faces[(points[faces, 2] < z_limit).any(axis=1)]
    inv = np.asarray(body.matrix_world.inverted())
    local = points @ inv[:3, :3].T + inv[:3, 3]
    tail_tree = BVHTree.FromPolygons(local.tolist(), low.tolist(), all_triangles=True)
    return len(tail_tree.overlap(body_tree))


def _eval_world(obj, deps) -> tuple[np.ndarray, list[tuple[int, int, int]]]:
    ev = obj.evaluated_get(deps)
    me = ev.to_mesh()
    try:
        me.calc_loop_triangles()
        n = len(me.vertices)
        if n == 0:
            return np.zeros((0, 3), dtype=np.float64), []
        co = np.empty(n * 3, dtype=np.float32)
        me.vertices.foreach_get("co", co)
        pts = co.reshape((-1, 3)).astype(np.float64)
        m = np.asarray(ev.matrix_world, dtype=np.float64)
        world = pts @ m[:3, :3].T + m[:3, 3]
        tris = [(int(t.vertices[0]), int(t.vertices[1]), int(t.vertices[2])) for t in me.loop_triangles]
        return world, tris
    finally:
        ev.to_mesh_clear()


def _aabb_gap(mn_a: np.ndarray, mx_a: np.ndarray, mn_b: np.ndarray, mx_b: np.ndarray) -> float:
    g = np.maximum(0.0, np.maximum(mn_a - mx_b, mn_b - mx_a))
    return float(np.linalg.norm(g))


def _min_surface_dist(pts_a: np.ndarray, bvh_b: BVHTree, max_samples: int = 240) -> float:
    if len(pts_a) == 0:
        return 999.0
    step = max(1, len(pts_a) // max_samples)
    best = 999.0
    for pt in pts_a[::step]:
        _, _, _, dist = bvh_b.find_nearest(Vector((float(pt[0]), float(pt[1]), float(pt[2]))))
        if dist is not None and dist < best:
            best = float(dist)
            if best < 0.0004:
                return best
    return best


def check_floating_assemblies(form: str, gap_limit_mm: float = 3.5) -> dict[str, Any]:
    """Verify ZERO floating hair chunks, bows, or accessory assemblies relative to the Core character."""
    deps = bpy.context.evaluated_depsgraph_get()
    core_set = CORE_OBJECTS[form]
    evals: dict[str, tuple[np.ndarray, list[tuple[int, int, int]], np.ndarray, np.ndarray]] = {}
    bvhs: dict[str, BVHTree] = {}

    for obj in bpy.data.objects:
        if obj.type != "MESH" or obj.hide_render:
            continue
        low = obj.name.lower()
        if any(k in low for k in SKIP_KEYWORDS):
            continue
        w, tris = _eval_world(obj, deps)
        if len(w) == 0 or len(tris) == 0:
            continue
        evals[obj.name] = (w, tris, w.min(axis=0), w.max(axis=0))
        bvhs[obj.name] = BVHTree.FromPolygons([Vector(p) for p in w], tris)

    # 1. BFS reachability from Core objects via <= gap_limit_m contact hops
    limit_m = gap_limit_mm / 1000.0
    attached = {n for n in evals if n in core_set}
    queue = deque(sorted(attached))
    names = sorted(evals.keys())

    # Hair meshes may only attach via Core or other hair meshes — never via a bow/ribbon!
    # Accessory sub-parts (e.g. collar ribbon -> bow wing -> bezel -> gem -> glint) CAN bridge to each other.
    def _is_bow_or_ribbon(name: str) -> bool:
        low = name.lower()
        return any(k in low for k in ("ribbon", "waist bow", "braided crown", "cerulean", "ivory rear", "bow"))

    def _is_hair(name: str) -> bool:
        return "hair" in name.lower()

    while queue:
        cur = queue.popleft()
        cw, _, cmn, cmx = evals[cur]
        cbvh = bvhs[cur]
        cur_is_bow = _is_bow_or_ribbon(cur)
        for other in names:
            if other in attached:
                continue
            # Prevent floating hair chunks from passing via a waist/head bow!
            if cur_is_bow and _is_hair(other):
                continue
            ow, _, omn, omx = evals[other]
            if _aabb_gap(cmn, cmx, omn, omx) > limit_m + 0.002:
                continue
            d1 = _min_surface_dist(ow, cbvh, 180)
            if d1 <= limit_m or _min_surface_dist(cw, bvhs[other], 180) <= limit_m:
                attached.add(other)
                queue.append(other)

    # 2. Direct structural-anchor seating check for hair bows & waist bows!
    # Prevents a 5-piece bow touching only itself (or grazing a stray hair wisp) from floating off the head/waist.
    anchor_checks: list[dict[str, Any]] = []
    if form == "mature":
        bow_specs = (
            ("Mature Rear Hair Bow", [n for n in evals if n.startswith("M braided crown back satin")], ["Hair", "Head"], 4.0),
            ("Mature Left Ear Bow", [n for n in evals if n.startswith("M cerulean L")], ["Hair", "Head", "Spring_16_hair_00028", "Spring_21_hair_00036"], 4.0),
            ("Mature Right Ear Bow", [n for n in evals if n.startswith("M cerulean R")], ["Hair", "Head", "Spring_17_hair_00029", "Spring_22_hair_00037"], 4.0),
            ("Mature Waist Bow Knot", ["Mature waist bow | folded silk knot"], ["06 | Rear waist wrap", "Spring_61_ribbon_left_loop", "Spring_62_ribbon_right_loop", "Body"], 3.5),
        )
    else:
        bow_specs = (
            ("Chibi Rear Waist Bow Knot", ["Ivory bow center wrap"], ["Pleated navy overskirt • rear caudal opening", "Q05 sash", "Mzkagami | Original full body, with native vertex IDs", "Aqua Q reference caudal skin"], 4.0),
            ("Chibi Left Ear Bow", [n for n in evals if n.startswith("Q cerulean L")], ["Mzkagami | Original full body, with native vertex IDs"], 4.0),
            ("Chibi Right Ear Bow", [n for n in evals if n.startswith("Q cerulean R")], ["Mzkagami | Original full body, with native vertex IDs"], 4.0),
        )

    floating_groups: list[dict[str, Any]] = []
    for label, part_names, anchor_names, max_mm in bow_specs:
        present = [n for n in part_names if n in evals]
        anchors = [n for n in anchor_names if n in bvhs]
        if not present or not anchors:
            continue
        pts = np.vstack([evals[n][0] for n in present])
        best_mm = 999.0
        best_anc = None
        for an in anchors:
            d = _min_surface_dist(pts, bvhs[an], 260) * 1000.0
            if d < best_mm:
                best_mm = d
                best_anc = an
        ok = best_mm <= max_mm
        rec = {"group": label, "verts": int(len(pts)), "min_gap_mm": round(best_mm, 2), "nearest_core": best_anc, "limit_mm": max_mm, "pass": ok}
        anchor_checks.append(rec)
        if not ok:
            floating_groups.append(rec)

    # 3. Record any object unreachable from Core graph
    for name in names:
        if name in attached:
            continue
        ow, _, omn, omx = evals[name]
        best_mm = 999.0
        best_tgt = None
        for cn in sorted(attached):
            if _aabb_gap(omn, omx, evals[cn][2], evals[cn][3]) * 1000.0 > best_mm:
                continue
            d = _min_surface_dist(ow, bvhs[cn], 200) * 1000.0
            if d < best_mm:
                best_mm = d
                best_tgt = cn
        floating_groups.append({
            "group": name,
            "verts": int(len(ow)),
            "min_gap_mm": round(best_mm, 2),
            "nearest_core": best_tgt,
            "limit_mm": gap_limit_mm,
            "pass": False,
        })

    floating_groups.sort(key=lambda r: -r["min_gap_mm"])
    return {
        "total_checked_meshes": len(names),
        "attached_to_core": len(attached),
        "anchor_checks": anchor_checks,
        "floating_groups": floating_groups,
        "checked_groups": [*floating_groups, *[a for a in anchor_checks if a["pass"]]],
        "pass": len(floating_groups) == 0,
    }


def check_hair_bounds(form: str) -> dict[str, Any]:
    """Measure maximum rearward hair protrusion (Side 90° Y) against 4K pixel-calibrated limit."""
    deps = bpy.context.evaluated_depsgraph_get()
    max_y = -999.0
    max_x_span = 0.0
    worst_obj = None

    if form == "chibi":
        body = bpy.data.objects.get("Mzkagami | Original full body, with native vertex IDs")
        if body is None:
            return {"pass": False, "error": "chibi_body_missing"}
        ev = body.evaluated_get(deps)
        me = ev.to_mesh()
        try:
            mats = [ms.material.name if ms.material else "" for ms in body.material_slots]
            hair_slots = {i for i, mn in enumerate(mats) if "Hair_00_HAIR" in mn or "HairBack" in mn}
            # Exclude fully transparent legacy VRoid halo slots (HAIR_12/HAIR_13)
            hair_slots = {i for i in hair_slots if not mats[i].endswith(("_HAIR_12", "_HAIR_13"))}
            hair_vis: set[int] = set()
            for poly in me.polygons:
                if poly.material_index in hair_slots:
                    hair_vis.update(poly.vertices)
            n = len(me.vertices)
            co = np.empty(n * 3, dtype=np.float32)
            me.vertices.foreach_get("co", co)
            pts = co.reshape((-1, 3)).astype(np.float64)
            m = np.asarray(ev.matrix_world, dtype=np.float64)
            world = pts @ m[:3, :3].T + m[:3, 3]
            h_pts = world[sorted(hair_vis)] if hair_vis else np.zeros((0, 3))
            if len(h_pts):
                max_y = float(h_pts[:, 1].max())
                max_x_span = float(h_pts[:, 0].max() - h_pts[:, 0].min())
                worst_obj = body.name
        finally:
            ev.to_mesh_clear()
    else:
        xs_min, xs_max = 999.0, -999.0
        for obj in bpy.data.objects:
            if obj.type != "MESH" or obj.hide_render:
                continue
            low = obj.name.lower()
            if "hair" not in low:
                continue
            w, _ = _eval_world(obj, deps)
            if len(w) == 0:
                continue
            xs_min = min(xs_min, float(w[:, 0].min()))
            xs_max = max(xs_max, float(w[:, 0].max()))
            obj_max_y = float(w[:, 1].max())
            if obj_max_y > max_y:
                max_y = obj_max_y
                worst_obj = obj.name
        max_x_span = max(0.0, xs_max - xs_min) if xs_max > xs_min else 0.0

    limit_mm = HAIR_MAX_Y_LIMIT_MM[form]
    rear_y_mm = round(max_y * 1000.0, 2) if max_y > -900.0 else 0.0
    return {
        "rear_hair_max_y_mm": rear_y_mm,
        "hair_max_width_mm": round(max_x_span * 1000.0, 2),
        "worst_object": worst_obj,
        "limit_y_mm": limit_mm,
        "pass": rear_y_mm <= limit_mm,
    }


def check_bloomers_and_tail_hole(form: str, arm_obj, tail_verts: list[tuple[float, float, float]]) -> dict[str, Any]:
    """Verify Q2 under-skirt pumpkin bloomers + ruffled elastic tail-hole collar integrity & skinning."""
    b_name, r_name = BLOOMER_NAMES[form]
    bloomer = bpy.data.objects.get(b_name)
    ruffle = bpy.data.objects.get(r_name)
    failures: list[str] = []

    if bloomer is None or bloomer.type != "MESH" or bloomer.hide_render:
        failures.append(f"bloomer_missing_or_hidden:{b_name}")
    if ruffle is None or ruffle.type != "MESH" or ruffle.hide_render:
        failures.append(f"tail_hole_ruffle_missing_or_hidden:{r_name}")
    if failures:
        return {"pass": False, "failures": failures}

    deps = bpy.context.evaluated_depsgraph_get()
    valid_bones = {b.name for b in arm_obj.data.bones} if arm_obj else set()
    details = {}

    for tag, obj in (("bloomer", bloomer), ("ruffle", ruffle)):
        bm = bmesh.new()
        bm.from_mesh(obj.data)
        loose = sum(1 for v in bm.verts if len(v.link_edges) == 0)
        bm.free()
        has_uv = len(obj.data.uv_layers) > 0
        has_arm = any(m.type == "ARMATURE" and m.object == arm_obj for m in obj.modifiers)
        vg_names = {vg.index: vg.name for vg in obj.vertex_groups}
        unweighted = over_4 = bad_sum = 0
        for v in obj.data.vertices:
            infs = [(vg_names.get(g.group, ""), g.weight) for g in v.groups if g.weight > 1e-5 and vg_names.get(g.group, "") in valid_bones]
            if not infs:
                unweighted += 1
            else:
                if len(infs) > 4:
                    over_4 += 1
                if abs(sum(w for _, w in infs) - 1.0) > 0.02:
                    bad_sum += 1
        w_pts, _ = _eval_world(obj, deps)
        details[tag] = {
            "verts": len(obj.data.vertices),
            "loose_verts": loose,
            "has_uv": has_uv,
            "has_armature": has_arm,
            "unweighted": unweighted,
            "over_4": over_4,
            "bad_sum": bad_sum,
            "min_mm": [round(float(v * 1000.0), 1) for v in w_pts.min(axis=0)],
            "max_mm": [round(float(v * 1000.0), 1) for v in w_pts.max(axis=0)],
        }
        if loose > 0:
            failures.append(f"{tag}_loose_verts:{loose}")
        if not has_uv:
            failures.append(f"{tag}_missing_uv")
        if not has_arm or unweighted > 0 or over_4 > 0 or bad_sum > 0:
            failures.append(f"{tag}_skin_error:arm={has_arm},unw={unweighted},o4={over_4},sum={bad_sum}")

    # Check bloomers stay neatly tucked inside overskirt radius (zero front/side skirt poke-through)
    b_pts, _ = _eval_world(bloomer, deps)
    r_pts, _ = _eval_world(ruffle, deps)
    t_arr = np.asarray(tail_verts, dtype=np.float64)
    # Ruffle ring center must encircle the upper tail root cleanly AND tail root must NOT poke above bloomer/ruffle!
    r_center = r_pts.mean(axis=0)
    near_t = t_arr[np.abs(t_arr[:, 2] - r_center[2]) <= 0.045]
    if len(near_t) == 0:
        failures.append("tail_hole_ruffle_not_aligned_with_tail_root_z")
    else:
        t_center_y = float(near_t[:, 1].mean())
        y_off_mm = abs(float(r_center[1]) - t_center_y) * 1000.0
        details["ruffle_to_tail_root_y_offset_mm"] = round(y_off_mm, 1)
        if y_off_mm > 45.0:
            failures.append(f"ruffle_tail_root_misaligned:{y_off_mm:.1f}mm")

    waist_cap_z = max(float(b_pts[:, 2].max()), float(r_pts[:, 2].max()))
    tail_above_mm = max(0.0, (float(t_arr[:, 2].max()) - waist_cap_z) * 1000.0)
    details["tail_above_bloomer_top_mm"] = round(tail_above_mm, 1)
    if tail_above_mm > 10.0:
        failures.append(f"tail_root_pokes_above_bloomer_waist:{tail_above_mm:.1f}mm")

    ruffle_above_mm = max(0.0, (float(r_pts[:, 2].max()) - float(b_pts[:, 2].max())) * 1000.0)
    details["ruffle_above_bloomer_waist_mm"] = round(ruffle_above_mm, 1)
    if ruffle_above_mm > 15.0:
        failures.append(f"ruffle_collar_floats_above_bloomer_waist:{ruffle_above_mm:.1f}mm")

    # Verify Mature's underlying Body hip/pelvis/thigh mesh does NOT poke through the bloomers!
    if form == "mature":
        body_obj = bpy.data.objects.get("Body")
        if body_obj is not None:
            bw, btris = _eval_world(body_obj, deps)
            bvgn = {vg.index: vg.name for vg in body_obj.vertex_groups}
            hip_leg_set = {
                v.index for v in body_obj.data.vertices
                if (best := max(v.groups, key=lambda g: g.weight, default=None)) is not None
                and any(k in bvgn.get(best.group, "").lower() for k in ("hip", "pelvis", "leg", "spine"))
            }
            # Include both vertices AND triangle centroids/edge midpoints so tall thigh quads
            # spanning z=0.74..0.79 can never slip between Z vertex rings undetected!
            hip_leg_ids = sorted(hip_leg_set)
            samples = [bw[hip_leg_ids]]
            extra_pts = []
            for i0, i1, i2 in btris:
                if i0 in hip_leg_set and i1 in hip_leg_set and i2 in hip_leg_set:
                    p0, p1, p2 = bw[i0], bw[i1], bw[i2]
                    z_hi = max(p0[2], p1[2], p2[2])
                    z_lo = min(p0[2], p1[2], p2[2])
                    if z_hi >= float(b_pts[:, 2].min()) and z_lo <= float(b_pts[:, 2].max()):
                        extra_pts.append((p0 + p1 + p2) / 3.0)
                        extra_pts.append(0.5 * (p0 + p1))
                        extra_pts.append(0.5 * (p1 + p2))
                        extra_pts.append(0.5 * (p2 + p0))
            if extra_pts:
                samples.append(np.asarray(extra_pts, dtype=np.float64))
            bp = np.vstack(samples)
            # Check rear & outer-side hip/thigh zone covered by bloomers (excluding very bottom hem edge)
            bp_zone = bp[(bp[:, 2] >= float(b_pts[:, 2].min()) + 0.025) & (bp[:, 2] <= float(b_pts[:, 2].max()) - 0.025) & (bp[:, 1] >= -0.06)]
            bl_ang = np.arctan2(b_pts[:, 1], b_pts[:, 0])
            bl_r = np.hypot(b_pts[:, 0], b_pts[:, 1])
            body_poke = 0
            for pt in bp_zone:
                # Ignore interior of the rear tail opening where the blue tail exits
                if pt[1] > 0.055 and abs(pt[0]) < 0.095 and abs(pt[2] - float(r_center[2])) < 0.075:
                    continue
                ang = float(np.arctan2(pt[1], pt[0]))
                rad = float(np.hypot(pt[0], pt[1]))
                d_ang = np.abs(np.arctan2(np.sin(bl_ang - ang), np.cos(bl_ang - ang)))
                m = (np.abs(b_pts[:, 2] - pt[2]) < 0.012) & (d_ang < 0.16)
                if np.any(m) and rad > float(bl_r[m].max()) + 0.002:
                    body_poke += 1
            details["body_hip_poke_verts"] = body_poke
            if body_poke > 0:
                failures.append(f"body_hip_pokes_through_bloomers:{body_poke}_verts")

    # Ensure bloomer stays strictly inside outer skirt envelope (zero lateral, rear, OR pleat-valley poke-through!)
    max_bloom_half_x = 0.255 if form == "chibi" else 0.255
    max_bloom_rear_y = 0.172 if form == "chibi" else 0.156
    if float(np.abs(b_pts[:, 0]).max()) > max_bloom_half_x:
        failures.append(f"bloomer_too_wide_pokes_skirt:{float(np.abs(b_pts[:,0]).max())*1000.0:.1f}mm")
    if float(b_pts[:, 1].max()) > max_bloom_rear_y:
        failures.append(f"bloomer_pokes_rear_skirt_slit:{float(b_pts[:,1].max())*1000.0:.1f}mm>{max_bloom_rear_y*1000.0:.0f}mm")

    skirt_names = (
        ("Pleated navy overskirt • rear caudal opening",)
        if form == "chibi"
        else ("Aqua | Draped skirt left", "Aqua | Draped skirt right")
    )

    def _count_skirt_pokes(cur_deps) -> int:
        cur_b, _ = _eval_world(bloomer, cur_deps)
        sk_chunks = [_eval_world(bpy.data.objects[s], cur_deps)[0] for s in skirt_names if bpy.data.objects.get(s) is not None]
        if not sk_chunks:
            return 0
        sk = np.vstack(sk_chunks)
        sk_ang = np.arctan2(sk[:, 1], sk[:, 0])
        sk_r = np.hypot(sk[:, 0], sk[:, 1])
        y_lim = 0.085 if form == "mature" else 0.070
        cnt = 0
        for pt in cur_b:
            if pt[1] >= y_lim:
                continue
            ang = float(np.arctan2(pt[1], pt[0]))
            rad = float(np.hypot(pt[0], pt[1]))
            d_ang = np.abs(np.arctan2(np.sin(sk_ang - ang), np.cos(sk_ang - ang)))
            m = (np.abs(sk[:, 2] - pt[2]) < 0.015) & (d_ang < 0.14)
            if np.any(m) and rad > float(sk_r[m].min()) - 0.002:
                cnt += 1
        return cnt

    poke_cnt = _count_skirt_pokes(deps)
    details["skirt_poke_verts"] = poke_cnt
    if poke_cnt > 0:
        failures.append(f"bloomer_pokes_outer_skirt_pleats:{poke_cnt}_verts")

    # Dynamic combined stress check: simultaneous leg stride + high tail lift must NOT poke bloomers outside skirt!
    if arm_obj is not None:
        if form == "chibi":
            dyn_bones = ("J_Opt_C_FoxTail1_01", "J_Opt_C_FoxTail1_02", "J_Opt_C_FoxTail1_03", "J_Opt_C_FoxTail1_04", "J_Opt_C_FoxTail1_05")
            leg_l_n, leg_r_n = "J_Bip_L_UpperLeg", "J_Bip_R_UpperLeg"
        else:
            dyn_bones = ("Aqua_caudal_01", "Aqua_caudal_02", "Aqua_caudal_03", "Aqua_caudal_04", "Aqua_caudal_05", "Aqua_caudal_06", "Aqua_caudal_07")
            leg_l_n, leg_r_n = "upper_leg.L", "upper_leg.R"
        saved_pose = {}
        try:
            for bn in (*dyn_bones, leg_l_n, leg_r_n):
                pb = arm_obj.pose.bones.get(bn)
                if pb is None:
                    continue
                saved_pose[bn] = (pb.rotation_mode, pb.rotation_quaternion.copy(), pb.rotation_euler.copy())
                pb.rotation_mode = "XYZ"
                if bn in dyn_bones:
                    pb.rotation_euler.x += math.radians(11.0)
                elif bn == leg_l_n:
                    pb.rotation_euler.x -= math.radians(22.0)
                elif bn == leg_r_n:
                    pb.rotation_euler.x += math.radians(18.0)
            bpy.context.view_layer.update()
            dyn_poke = _count_skirt_pokes(bpy.context.evaluated_depsgraph_get())
            details["dynamic_stride_lift_skirt_poke"] = dyn_poke
            if dyn_poke > 0:
                failures.append(f"bloomer_dynamic_stride_lift_skirt_poke:{dyn_poke}_verts")
        finally:
            for bn, (rmode, rq, re) in saved_pose.items():
                pb = arm_obj.pose.bones.get(bn)
                if pb is not None:
                    pb.rotation_mode = rmode
                    pb.rotation_quaternion = rq
                    pb.rotation_euler = re
            bpy.context.view_layer.update()

    return {"details": details, "failures": failures, "pass": len(failures) == 0}


def extract_anchors_and_tail_slices(form: str, tail_verts: list[tuple[float, float, float]]) -> tuple[dict[str, float], list[dict[str, float]]]:
    """Extract real measured 3D body anchors (Q1) and stratified tail slices for SVG blueprints."""
    deps = bpy.context.evaluated_depsgraph_get()
    t_arr = np.asarray(tail_verts, dtype=np.float64)

    if form == "chibi":
        crown_z, heel_y, head_w, skirt_w = 1.050, 0.061, 0.320, 0.550
        body_obj = bpy.data.objects.get("Mzkagami | Original full body, with native vertex IDs")
        if body_obj is not None:
            ev = body_obj.evaluated_get(deps)
            me = ev.to_mesh()
            try:
                co = np.empty(len(me.vertices) * 3, dtype=np.float32)
                me.vertices.foreach_get("co", co)
                pts = co.reshape((-1, 3)).astype(np.float64)
                m = np.asarray(ev.matrix_world, dtype=np.float64)
                bw = pts @ m[:3, :3].T + m[:3, 3]
                mats = [ms.material.name if ms.material else "" for ms in body_obj.material_slots]
                shoe_v, hair_v, face_v = set(), set(), set()
                for p in me.polygons:
                    mn = mats[p.material_index] if p.material_index < len(mats) else ""
                    if "Shoes" in mn:
                        shoe_v.update(p.vertices)
                    elif "Hair_00_HAIR" in mn and not mn.endswith(("_HAIR_12", "_HAIR_13")):
                        hair_v.update(p.vertices)
                    elif "Face" in mn:
                        face_v.update(p.vertices)
                if shoe_v:
                    heel_y = float(bw[sorted(shoe_v), 1].max())
                if hair_v:
                    hw_pts = bw[sorted(hair_v)]
                    # Scale-invariant ahoge exclusion: find highest 18mm band where full hair cap spans >= 260mm wide
                    z_hi = float(hw_pts[:, 2].max())
                    z_lo = max(0.5, z_hi - 0.45)
                    z_probe = z_hi
                    crown_z = z_hi
                    while z_probe >= z_lo:
                        band = hw_pts[(hw_pts[:, 2] >= z_probe - 0.018) & (hw_pts[:, 2] <= z_probe)]
                        if len(band) >= 60 and float(band[:, 0].max() - band[:, 0].min()) >= 0.26:
                            crown_z = float(band[:, 2].max())
                            break
                        z_probe -= 0.008
                if face_v:
                    fw_pts = bw[sorted(face_v)]
                    head_w = float(fw_pts[:, 0].max() - fw_pts[:, 0].min())
            finally:
                ev.to_mesh_clear()
        skirt_obj = bpy.data.objects.get("Pleated navy overskirt • rear caudal opening")
        if skirt_obj:
            sw, _ = _eval_world(skirt_obj, deps)
            skirt_w = float(sw[:, 0].max() - sw[:, 0].min())
        bow_parts = [bpy.data.objects.get(n) for n in ("Ivory rear satin bow loop", "Ivory rear satin bow loop.001")]
        bow_pts = [p for o in bow_parts if o for p in [_eval_world(o, deps)[0]] if len(p)]
        bow_w_mm = round(float(np.vstack(bow_pts)[:, 0].max() - np.vstack(bow_pts)[:, 0].min()) * 1000.0, 1) if bow_pts else 0.0
    else:
        crown_z, heel_y, head_w, skirt_w = 1.581, 0.101, 0.286, 0.660
        hair_obj = bpy.data.objects.get("Hair")
        if hair_obj is not None:
            hw, _ = _eval_world(hair_obj, deps)
            if len(hw):
                crown_z = float(hw[:, 2].max())
                head_w = float(hw[:, 0].max() - hw[:, 0].min())
        body_obj = bpy.data.objects.get("Body")
        if body_obj is not None:
            bw, _ = _eval_world(body_obj, deps)
            b_shoe = bw[bw[:, 2] < 0.08]
            if len(b_shoe):
                heel_y = float(b_shoe[:, 1].max())
        sk_parts = [bpy.data.objects.get(n) for n in ("Aqua | Draped skirt left", "Aqua | Draped skirt right")]
        sk_pts = [p for o in sk_parts if o for p in [_eval_world(o, deps)[0]] if len(p)]
        if sk_pts:
            skirt_w = float(np.vstack(sk_pts)[:, 0].max() - np.vstack(sk_pts)[:, 0].min())
        bow_parts = [bpy.data.objects.get(n) for n in ("Spring_61_ribbon_left_loop", "Spring_62_ribbon_right_loop")]
        bow_pts = [p for o in bow_parts if o for p in [_eval_world(o, deps)[0]] if len(p)]
        bow_w_mm = round(float(np.vstack(bow_pts)[:, 0].max() - np.vstack(bow_pts)[:, 0].min()) * 1000.0, 1) if bow_pts else 0.0

    anchors = {
        "crown_z_m": round(crown_z, 4),
        "heel_back_y_m": round(heel_y, 4),
        "skirt_max_w_m": round(skirt_w, 4),
        "head_w_m": round(head_w, 4),
        "waist_bow_w_mm": bow_w_mm,
    }

    slices = []
    for frac in (0.015, 0.03, 0.05, 0.07, 0.08, 0.09, 0.11, 0.12, 0.14, 0.16, 0.20, 0.25, 0.30, 0.35, 0.40, 0.45, 0.50):
        zt = frac * crown_z
        band = t_arr[np.abs(t_arr[:, 2] - zt) <= 0.013]
        if len(band) >= 4:
            slices.append({
                "z_frac_H": frac,
                "z_m": round(zt, 4),
                "width_x_mm": round(float((band[:, 0].max() - band[:, 0].min()) * 1000.0), 1),
                "min_y_mm": round(float(band[:, 1].min() * 1000.0), 1),
                "max_y_mm": round(float(band[:, 1].max() * 1000.0), 1),
                "depth_y_mm": round(float((band[:, 1].max() - band[:, 1].min()) * 1000.0), 1),
            })
    return anchors, slices
