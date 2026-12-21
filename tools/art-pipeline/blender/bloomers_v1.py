"""Parametric under-skirt pumpkin bloomers & ruffled elastic tail-hole collar (v1.1).

Modeled directly against `chibi-3view-structure-4k.png` & `mature-3view-structure-4k.png`
(Row 2 layering diagrams & Row 4 lifted-tail / tail-hole macro close-ups):
  - Full snowy-white puffy pleated pumpkin bloomers with twin gathered thigh-hem lace cuffs
    and a smooth oval posterior tail opening, seated strictly inside the outer overskirt.
  - Plump gathered white elastic band + scalloped pleated lace ruffle collar snugly
    encircling the whale tail root, so high tail-lift poses and low-angle close-ups reveal
    anatomically complete under-skirt detailing with zero void or clipping.
  - Zero loose vertices, inverse-pose bind calibration for pre-posed armatures (Mature),
    non-overlapping UVs, crisp emission toon shading, and normalized <= 3-bone skin weights.
"""

from __future__ import annotations

import math
from typing import Any

import bmesh
import bpy
import numpy as np
from mathutils import Vector

BLOOMER_SPEC = {
    "chibi": {
        "bloomer_name": "Aqua Chibi | Under-skirt bloomers",
        "ruffle_name": "Aqua Chibi | Tail-hole ruffle",
        "mat_name": "Q13 | crisp snowy bloomers",
        "hip_bone": "J_Bip_C_Hips",
        "leg_l": "J_Bip_L_UpperLeg",
        "leg_r": "J_Bip_R_UpperLeg",
        "tail_bone": "J_Opt_C_FoxTail1_01",
        "waist_z": 0.438,
        "hem_z": 0.264,
        "pelvis_cy": 0.015,
        "waist_rx": 0.110,
        "waist_ry": 0.088,
        "puff_rx": 0.172,
        "puff_ry": 0.128,
        "puff_bias": 1.0,
        "leg_cx": 0.068,
        "leg_rx": 0.068,
        "leg_ry": 0.064,
        "cuff_z_h": 0.024,
        "hole_center": (0.0, 0.100, 0.362),
        "hole_normal": (0.0, 0.86, -0.51),
        "hole_rx": 0.112,
        "hole_rz": 0.064,
        "band_tube": 0.011,
        "frill_rad": 0.016,
        "frill_pleats": 28,
    },
    "mature": {
        "bloomer_name": "Aqua Mature | Under-skirt bloomers",
        "ruffle_name": "Aqua Mature | Tail-hole ruffle",
        "mat_name": "Aqua Mature v13 | Crisp snowy bloomers",
        "hip_bone": "hips",
        "leg_l": "upper_leg.L",
        "leg_r": "upper_leg.R",
        "tail_bone": "Aqua_caudal_01",
        # Full snowy Victorian bloomers seated STRICTLY outside Body hips/thighs AND inside Mature's tailored overskirt,
        # reaching cleanly up to the bodice waist ribbon & tucked well above raised mid-thigh skirt hem (~555-595mm).
        "waist_z": 0.998,
        "hem_z": 0.722,
        "pelvis_cy": 0.006,
        "waist_rx": 0.112,
        "waist_ry": 0.074,
        "puff_rx": 0.174,
        "puff_ry": 0.122,
        "puff_bias": 1.02,
        "leg_cx": 0.068,
        "leg_rx": 0.104,
        "leg_ry": 0.100,
        "cuff_z_h": 0.038,
        # Tail-hole ruffled collar seated snugger/lower inside the rear skirt split so ZERO white ruffle peeks
        # above the blue tail root under the bow knot in standing Rear 180° / Rear 3/4 / WebGL2!
        "hole_center": (0.0, 0.096, 0.866),
        "hole_normal": (0.0, 0.74, -0.67),
        "hole_rx": 0.106,
        "hole_rz": 0.062,
        "band_tube": 0.011,
        "frill_rad": 0.014,
        "frill_pleats": 32,
    },
}


def _make_bloomer_material(mat_name: str) -> bpy.types.Material:
    old = bpy.data.materials.get(mat_name)
    if old is not None:
        return old
    mat = bpy.data.materials.new(mat_name)
    mat.pass_index = 3
    mat.cycles.emission_sampling = "NONE"
    nt = mat.node_tree
    nt.nodes.clear()

    geom = nt.nodes.new("ShaderNodeNewGeometry")
    dot = nt.nodes.new("ShaderNodeVectorMath")
    dot.operation = "DOT_PRODUCT"
    nt.links.new(geom.outputs["Normal"], dot.inputs[0])
    dot.inputs[1].default_value = Vector((-0.36, -0.54, 0.76)).normalized()

    ramp = nt.nodes.new("ShaderNodeMapRange")
    ramp.clamp = True
    ramp.interpolation_type = "SMOOTHSTEP"
    nt.links.new(dot.outputs["Value"], ramp.inputs["Value"])
    ramp.inputs["From Min"].default_value = -0.35
    ramp.inputs["From Max"].default_value = 0.72

    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    nt.links.new(ramp.outputs["Result"], mix.inputs[0])
    mix.inputs[6].default_value = (0.81, 0.84, 0.98, 1.0)
    mix.inputs[7].default_value = (0.995, 0.995, 1.00, 1.0)

    facing = nt.nodes.new("ShaderNodeVectorMath")
    facing.operation = "DOT_PRODUCT"
    nt.links.new(geom.outputs["Normal"], facing.inputs[0])
    nt.links.new(geom.outputs["Incoming"], facing.inputs[1])
    rim = nt.nodes.new("ShaderNodeMapRange")
    rim.clamp = True
    nt.links.new(facing.outputs["Value"], rim.inputs["Value"])
    rim.inputs["From Min"].default_value = 0.05
    rim.inputs["From Max"].default_value = 0.24
    rim.inputs["To Min"].default_value = 0.52
    rim.inputs["To Max"].default_value = 0.0

    edge = nt.nodes.new("ShaderNodeMix")
    edge.data_type = "RGBA"
    nt.links.new(rim.outputs["Result"], edge.inputs[0])
    nt.links.new(mix.outputs[2], edge.inputs[6])
    edge.inputs[7].default_value = (0.38, 0.44, 0.72, 1.0)

    emit = nt.nodes.new("ShaderNodeEmission")
    emit.inputs["Strength"].default_value = 1.0
    nt.links.new(edge.outputs[2], emit.inputs["Color"])
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])
    return mat


def _prune_unused_verts(
    verts: list[tuple[float, float, float]],
    faces: list[tuple[int, ...]],
) -> tuple[list[tuple[float, float, float]], list[tuple[int, ...]]]:
    """Compact vertices so carved holes leave ZERO loose/unreferenced vertices."""
    used = sorted({vi for f in faces for vi in f})
    remap = {old_i: new_i for new_i, old_i in enumerate(used)}
    new_verts = [verts[i] for i in used]
    new_faces = [tuple(remap[vi] for vi in f) for f in faces]
    return new_verts, new_faces


def _build_bloomer_mesh_data(cfg: dict[str, Any]) -> tuple[list[tuple[float, float, float]], list[tuple[int, ...]], list]:
    """Build puffy pleated pumpkin shorts + twin ruffled thigh cuffs with smooth oval tail opening."""
    verts: list[tuple[float, float, float]] = []
    faces: list[tuple[int, ...]] = []
    fuvs: list[tuple[tuple[float, float], ...]] = []

    z_top = cfg["waist_z"]
    z_bot = cfg["hem_z"]
    cy0 = cfg["pelvis_cy"]
    hc = cfg["hole_center"]
    h_rx = cfg["hole_rx"] * 0.90
    h_rz = cfg["hole_rz"] * 0.90

    # 1. Main pleated puffy bloomer body (UV island [0.03..0.48, 0.04..0.96])
    n_u, n_v = 60, 22
    grid = np.zeros((n_v + 1, n_u), dtype=np.int64)
    in_hole = np.zeros((n_v + 1, n_u), dtype=bool)
    puff_bias = float(cfg.get("puff_bias", 1.0))
    # Lower pumpkin hem radius meets twin thigh cuffs smoothly so lower shell never pinches into thighs!
    bot_rx_min = max(cfg["waist_rx"] * 0.92, cfg["leg_cx"] + cfg["leg_rx"] * 0.88)
    bot_ry_min = max(cfg["waist_ry"] * 0.92, cfg["leg_ry"] * 0.96)
    for iv in range(n_v + 1):
        t = iv / n_v
        z = z_top * (1.0 - t) + z_bot * t
        t_p = t ** puff_bias
        puff = math.sin(t_p * math.pi) ** 0.78
        base_rx = cfg["waist_rx"] * (1.0 - t * 0.08) + (bot_rx_min - cfg["waist_rx"] * 0.92) * (t ** 2.2)
        base_ry = cfg["waist_ry"] * (1.0 - t * 0.08) + (bot_ry_min - cfg["waist_ry"] * 0.92) * (t ** 2.2)
        rx = base_rx + max(0.0, cfg["puff_rx"] - base_rx) * puff
        ry = base_ry + max(0.0, cfg["puff_ry"] - base_ry) * puff
        crotch_pinch = (max(0.0, (t - 0.55) / 0.45) ** 1.4)
        for iu in range(n_u):
            ang = iu * math.tau / n_u
            ca, sa = math.cos(ang), math.sin(ang)
            pleat = 1.0 + 0.036 * math.sin(ang * 14.0) * (0.35 + 0.65 * puff)
            x = rx * ca * pleat
            y_local = ry * sa * pleat * (1.0 - 0.30 * crotch_pinch * (sa ** 2))
            y = cy0 + y_local
            idx = len(verts)
            if sa > 0.35:
                d_hole = math.hypot((x - hc[0]) / max(1e-4, h_rx), (z - hc[2]) / max(1e-4, h_rz))
                if d_hole < 0.88:
                    in_hole[iv, iu] = True
                elif d_hole < 1.08:
                    # Smoothly conform hole-rim vertices onto the oval elastic collar ring
                    scale = 0.96 / max(1e-4, d_hole)
                    x = hc[0] + (x - hc[0]) * scale
                    z = hc[2] + (z - hc[2]) * scale
            verts.append((x, y, z))
            grid[iv, iu] = idx

    for iv in range(n_v):
        v0 = 0.04 + 0.92 * (iv / n_v)
        v1 = 0.04 + 0.92 * ((iv + 1) / n_v)
        for iu in range(n_u):
            iu2 = (iu + 1) % n_u
            if in_hole[iv, iu] and in_hole[iv, iu2] and in_hole[iv + 1, iu2] and in_hole[iv + 1, iu]:
                continue
            a, b = int(grid[iv, iu]), int(grid[iv, iu2])
            c, d = int(grid[iv + 1, iu2]), int(grid[iv + 1, iu])
            u0 = 0.03 + 0.44 * (iu / n_u)
            u1 = 0.03 + 0.44 * ((iu + 1) / n_u)
            faces.append((a, b, c, d))
            fuvs.append(((u0, v0), (u1, v0), (u1, v1), (u0, v1)))

    # 2. Twin ruffled gathered elastic leg-hem cuffs (UV islands [0.52..0.96, 0.04..0.46] & [0.52..0.96, 0.52..0.96])
    cuff_h = cfg["cuff_z_h"]
    nu_c, nv_c = 36, 7
    for side_idx, sign in enumerate((-1.0, 1.0)):
        base_v = len(verts)
        box_v0 = 0.04 if side_idx == 0 else 0.52
        lcx = sign * cfg["leg_cx"]
        for iv in range(nv_c + 1):
            t = iv / nv_c
            z = z_bot + cuff_h * 0.55 - t * cuff_h
            flare = 1.0 + 0.20 * (t ** 1.2)
            for iu in range(nu_c):
                ang = iu * math.tau / nu_c
                scallop = 1.0 + 0.092 * math.sin(ang * 12.0) * (0.25 + 0.75 * t)
                x = lcx + cfg["leg_rx"] * flare * scallop * math.cos(ang)
                y = cy0 + cfg["leg_ry"] * flare * scallop * math.sin(ang)
                z_w = z + 0.004 * math.sin(ang * 12.0) * t
                verts.append((x, y, z_w))
        for iv in range(nv_c):
            v0 = box_v0 + 0.42 * (iv / nv_c)
            v1 = box_v0 + 0.42 * ((iv + 1) / nv_c)
            for iu in range(nu_c):
                iu2 = (iu + 1) % nu_c
                a = base_v + iv * nu_c + iu
                b = base_v + iv * nu_c + iu2
                c = base_v + (iv + 1) * nu_c + iu2
                d = base_v + (iv + 1) * nu_c + iu
                u0 = 0.52 + 0.44 * (iu / nu_c)
                u1 = 0.52 + 0.44 * ((iu + 1) / nu_c)
                faces.append((a, b, c, d))
                fuvs.append(((u0, v0), (u1, v0), (u1, v1), (u0, v1)))

    verts, faces = _prune_unused_verts(verts, faces)
    return verts, faces, fuvs


def _build_tail_hole_ruffle_data(cfg: dict[str, Any]) -> tuple[list[tuple[float, float, float]], list[tuple[int, ...]], list]:
    """Build plump gathered elastic band + pleated scalloped lace ruffle ring hugging the tail root."""
    verts: list[tuple[float, float, float]] = []
    faces: list[tuple[int, ...]] = []
    fuvs: list[tuple[tuple[float, float], ...]] = []

    cx, cy, cz = cfg["hole_center"]
    n_vec = Vector(cfg["hole_normal"]).normalized()
    e_x = Vector((1.0, 0.0, 0.0))
    e_z = n_vec.cross(e_x).normalized()
    e_x = e_z.cross(n_vec).normalized()

    rx, rz = cfg["hole_rx"], cfg["hole_rz"]
    r_tube = cfg["band_tube"]
    pleats = cfg["frill_pleats"]
    n_u, n_v = 72, 14

    for iu in range(n_u):
        a = iu * math.tau / n_u
        ca, sa = math.cos(a), math.sin(a)
        ring_p = Vector((cx, cy, cz)) + e_x * (rx * ca) + e_z * (rz * sa)
        rad_dir = (e_x * (ca / max(1e-4, rx)) + e_z * (sa / max(1e-4, rz))).normalized()
        gather = 1.0 + 0.16 * math.sin(a * pleats)
        for iv in range(n_v):
            b = iv * math.tau / n_v
            cb, sb = math.cos(b), math.sin(b)
            outer_flare = 1.0 + 0.42 * max(0.0, cb) * gather
            p = ring_p + rad_dir * (r_tube * cb * outer_flare) + n_vec * (r_tube * sb * 1.15)
            verts.append((p.x, p.y, p.z))

    for iu in range(n_u):
        iu2 = (iu + 1) % n_u
        u0 = 0.04 + 0.44 * (iu / n_u)
        u1 = 0.04 + 0.44 * ((iu + 1) / n_u)
        for iv in range(n_v):
            iv2 = (iv + 1) % n_v
            v0 = 0.04 + 0.92 * (iv / n_v)
            v1 = 0.04 + 0.92 * ((iv + 1) / n_v)
            faces.append((iu * n_v + iv, iu2 * n_v + iv, iu2 * n_v + iv2, iu * n_v + iv2))
            fuvs.append(((u0, v0), (u1, v0), (u1, v1), (u0, v1)))

    base_v = len(verts)
    nf_v = 5
    frill_w = cfg["frill_rad"]
    for iu in range(n_u):
        a = iu * math.tau / n_u
        ca, sa = math.cos(a), math.sin(a)
        ring_p = Vector((cx, cy, cz)) + e_x * ((rx + r_tube * 0.55) * ca) + e_z * ((rz + r_tube * 0.55) * sa)
        rad_dir = (e_x * (ca / max(1e-4, rx)) + e_z * (sa / max(1e-4, rz))).normalized()
        wave = math.sin(a * pleats)
        for iv in range(nf_v + 1):
            t = iv / nf_v
            out_d = frill_w * t * (1.0 + 0.14 * wave)
            ax_d = -r_tube * 0.35 - 0.008 * t + 0.006 * wave * t
            p = ring_p + rad_dir * out_d + n_vec * ax_d
            verts.append((p.x, p.y, p.z))

    for iu in range(n_u):
        iu2 = (iu + 1) % n_u
        u0 = 0.52 + 0.44 * (iu / n_u)
        u1 = 0.52 + 0.44 * ((iu + 1) / n_u)
        for iv in range(nf_v):
            v0 = 0.04 + 0.92 * (iv / nf_v)
            v1 = 0.04 + 0.92 * ((iv + 1) / nf_v)
            faces.append((
                base_v + iu * (nf_v + 1) + iv,
                base_v + iu2 * (nf_v + 1) + iv,
                base_v + iu2 * (nf_v + 1) + (iv + 1),
                base_v + iu * (nf_v + 1) + (iv + 1),
            ))
            fuvs.append(((u0, v0), (u1, v0), (u1, v1), (u0, v1)))

    return verts, faces, fuvs


def _create_skinned_obj(
    name: str,
    verts_world: list[tuple[float, float, float]],
    faces: list[tuple[int, ...]],
    fuvs: list,
    mat: bpy.types.Material,
    arm: bpy.types.Object,
    weight_fn,
) -> bpy.types.Object:
    old = bpy.data.objects.get(name)
    if old is not None:
        bpy.data.objects.remove(old, do_unlink=True)

    # Precompute exact per-bone pose-to-rest deformation matrices in world space so skinned
    # vertices authored in posed world space evaluate to EXACT target world coordinates!
    mw = arm.matrix_world
    mw_inv = mw.inverted()
    valid = {b.name for b in arm.data.bones}
    bone_pose_world = {}
    for bname in valid:
        pb = arm.pose.bones.get(bname)
        if pb is not None:
            bone_pose_world[bname] = np.asarray(mw @ pb.matrix @ pb.bone.matrix_local.inverted() @ mw_inv, dtype=np.float64)

    inv_arm = np.asarray(mw_inv, dtype=np.float64)
    local_verts = np.zeros((len(verts_world), 3), dtype=np.float64)
    weights_per_v: list[list[tuple[str, float]]] = []

    for vi, co in enumerate(verts_world):
        ws = [(b, w) for b, w in weight_fn(co) if w > 1e-4 and b in valid]
        if not ws:
            ws = [(next(iter(valid)), 1.0)]
        tot = sum(w for _, w in ws)
        norm_ws = [(b, w / tot) for b, w in ws]
        weights_per_v.append(norm_ws)
        # Invert linear blend skinning matrix M = sum(w_i * M_i) so posed mesh lands exactly at `co`!
        M = np.zeros((4, 4), dtype=np.float64)
        for b, w in norm_ws:
            M += w * bone_pose_world[b]
        p_h = np.array([co[0], co[1], co[2], 1.0], dtype=np.float64)
        rest_w = np.linalg.solve(M, p_h)[:3]
        local_verts[vi] = rest_w @ inv_arm[:3, :3].T + inv_arm[:3, 3]

    mesh = bpy.data.meshes.new(name + "_mesh")
    mesh.from_pydata(local_verts.tolist(), [], faces)
    uv_layer = mesh.uv_layers.new(name="UVMap")
    uv_data = uv_layer.data
    for poly, fuv in zip(mesh.polygons, fuvs, strict=True):
        for li, uv_pt in zip(poly.loop_indices, fuv, strict=True):
            uv_data[li].uv = uv_pt

    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(mesh)
    bm.free()
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.materials.append(mat)
    mesh.update()

    obj = bpy.data.objects.new(name, mesh)
    bpy.context.scene.collection.objects.link(obj)
    obj.parent = arm
    obj.matrix_parent_inverse.identity()
    obj.matrix_basis.identity()

    vgs: dict[str, bpy.types.VertexGroup] = {}
    for vi, norm_ws in enumerate(weights_per_v):
        for bname, w in norm_ws:
            vg = vgs.get(bname) or obj.vertex_groups.new(name=bname)
            vgs[bname] = vg
            vg.add([vi], w, "REPLACE")

    mod = obj.modifiers.new(name="Bloomer_Armature", type="ARMATURE")
    mod.object = arm
    return obj


def _clamp_inside_outer_skirt(
    verts: list[tuple[float, float, float]],
    form: str,
    clearance_m: float = 0.010,
) -> list[tuple[float, float, float]]:
    """Keep bloomer strictly inside outer navy skirt pleat valleys AND outside Mature's Body pelvis."""
    skirt_names = (
        ("Pleated navy overskirt • rear caudal opening",)
        if form == "chibi"
        else ("Aqua | Draped skirt left", "Aqua | Draped skirt right")
    )
    deps = bpy.context.evaluated_depsgraph_get()

    def _eval_pts(obj) -> np.ndarray:
        ev = obj.evaluated_get(deps)
        me = ev.to_mesh()
        try:
            co = np.empty(len(me.vertices) * 3, dtype=np.float32)
            me.vertices.foreach_get("co", co)
            pts = co.reshape((-1, 3)).astype(np.float64)
            m = np.asarray(ev.matrix_world, dtype=np.float64)
            return pts @ m[:3, :3].T + m[:3, 3]
        finally:
            ev.to_mesh_clear()

    chunks = [_eval_pts(bpy.data.objects[s]) for s in skirt_names if bpy.data.objects.get(s) is not None and bpy.data.objects[s].type == "MESH"]
    if not chunks:
        return verts
    sk = np.vstack(chunks)
    sk_ang = np.arctan2(sk[:, 1], sk[:, 0])
    sk_r = np.hypot(sk[:, 0], sk[:, 1])
    y_front_lim = 0.085 if form == "mature" else 0.070

    # For Mature, extract hip/leg/spine Body vertices PLUS thigh triangle centroids/midpoints so
    # tall thigh quads (spanning z=0.74..0.79) can NEVER poke through the bloomer shell!
    bp = bp_ang = bp_r = None
    if form == "mature" and bpy.data.objects.get("Body") is not None:
        bobj = bpy.data.objects["Body"]
        ev_b = bobj.evaluated_get(deps)
        me_b = ev_b.to_mesh()
        try:
            me_b.calc_loop_triangles()
            co_b = np.empty(len(me_b.vertices) * 3, dtype=np.float32)
            me_b.vertices.foreach_get("co", co_b)
            mb = np.asarray(ev_b.matrix_world, dtype=np.float64)
            bw = co_b.reshape((-1, 3)).astype(np.float64) @ mb[:3, :3].T + mb[:3, 3]
            btris = [(int(t.vertices[0]), int(t.vertices[1]), int(t.vertices[2])) for t in me_b.loop_triangles]
        finally:
            ev_b.to_mesh_clear()
        bvgn = {vg.index: vg.name for vg in bobj.vertex_groups}
        id_set = {
            v.index for v in bobj.data.vertices
            if (best := max(v.groups, key=lambda g: g.weight, default=None)) is not None
            and any(k in bvgn.get(best.group, "").lower() for k in ("hip", "pelvis", "leg", "spine"))
        }
        chunks_b = [bw[sorted(id_set)]]
        extra_b = []
        for i0, i1, i2 in btris:
            if i0 in id_set and i1 in id_set and i2 in id_set:
                p0, p1, p2 = bw[i0], bw[i1], bw[i2]
                if max(p0[2], p1[2], p2[2]) >= 0.68 and min(p0[2], p1[2], p2[2]) <= 1.03:
                    extra_b.append((p0 + p1 + p2) / 3.0)
                    extra_b.append(0.5 * (p0 + p1))
                    extra_b.append(0.5 * (p1 + p2))
                    extra_b.append(0.5 * (p2 + p0))
        if extra_b:
            chunks_b.append(np.asarray(extra_b, dtype=np.float64))
        bp = np.vstack(chunks_b)
        bp_ang = np.arctan2(bp[:, 1], bp[:, 0])
        bp_r = np.hypot(bp[:, 0], bp[:, 1])

    clamped: list[tuple[float, float, float]] = []
    for vx, vy, vz in verts:
        ang = math.atan2(vy, vx)
        rad = math.hypot(vx, vy)
        # 1. Push rear/side/outer-front bloomer vertices cleanly outside Body hip & thigh faces
        r_floor = 0.04
        if bp is not None and vy >= -0.09 and rad > 0.04:
            da_b = np.abs(np.arctan2(np.sin(bp_ang - ang), np.cos(bp_ang - ang)))
            mb = (np.abs(bp[:, 2] - vz) < 0.028) & (da_b < 0.18)
            if np.any(mb):
                r_floor = float(bp_r[mb].max()) + 0.009
        r_ceil = 9.0
        if vy < y_front_lim:
            d_ang = np.abs(np.arctan2(np.sin(sk_ang - ang), np.cos(sk_ang - ang)))
            mask = (np.abs(sk[:, 2] - vz) < 0.022) & (d_ang < 0.18)
            if np.any(mask):
                eff_clear = max(clearance_m, 0.034) if (form == "chibi" and vy < -0.02 and vz < 0.36) else clearance_m
                r_ceil = max(0.024, float(sk_r[mask].min()) - eff_clear)
        target_r = rad
        if target_r < r_floor:
            target_r = min(r_floor, r_ceil) if r_ceil < 8.0 else r_floor
        if r_ceil < 8.0 and target_r > r_ceil:
            target_r = r_ceil
        if rad > 1e-5 and abs(target_r - rad) > 1e-6:
            sc = target_r / rad
            vx *= sc
            vy *= sc
        clamped.append((vx, vy, vz))
    return clamped


def build_bloomers_and_tail_hole(arm: bpy.types.Object, form: str) -> dict[str, Any]:
    """Build and skin both under-skirt bloomers and ruffled tail-hole collar for `form`."""
    cfg = BLOOMER_SPEC[form]
    mat = _make_bloomer_material(cfg["mat_name"])
    hip, leg_l, leg_r, tail_b = cfg["hip_bone"], cfg["leg_l"], cfg["leg_r"], cfg["tail_bone"]
    z_top, z_bot = cfg["waist_z"], cfg["hem_z"]

    def _bloomer_weights(co: tuple[float, float, float]):
        t_down = max(0.0, min(1.0, (z_top - co[2]) / max(1e-4, z_top - z_bot)))
        # Keep upper/outer pumpkin puff hip-anchored so outer overskirt never clips during stride;
        # couple lower thigh cuffs smoothly with C1 L/R blend across x in [-0.04, +0.04] (zero crotch tear!)
        cuff_t = max(0.0, (t_down - 0.65) / 0.35)
        max_leg_w = 0.09 if form == "chibi" else 0.18
        w_leg = max_leg_w * (cuff_t ** 1.6)
        w_hip = 1.0 - w_leg
        if w_leg <= 1e-4:
            return [(hip, 1.0)]
        s_lr = max(0.0, min(1.0, (co[0] + 0.04) / 0.08))
        w_l = w_leg * s_lr
        w_r = w_leg * (1.0 - s_lr)
        out = [(hip, w_hip)]
        if w_l > 1e-4:
            out.append((leg_l, w_l))
        if w_r > 1e-4:
            out.append((leg_r, w_r))
        return out

    def _ruffle_weights(_co: tuple[float, float, float]):
        return [(hip, 0.72), (tail_b, 0.28)]

    bv, bf, buv = _build_bloomer_mesh_data(cfg)
    bv = _clamp_inside_outer_skirt(bv, form, clearance_m=(0.018 if form == "chibi" else 0.010))
    rv, rf, ruv = _build_tail_hole_ruffle_data(cfg)
    b_obj = _create_skinned_obj(cfg["bloomer_name"], bv, bf, buv, mat, arm, _bloomer_weights)
    r_obj = _create_skinned_obj(cfg["ruffle_name"], rv, rf, ruv, mat, arm, _ruffle_weights)
    return {
        "bloomer": b_obj.name,
        "bloomer_verts": len(bv),
        "ruffle": r_obj.name,
        "ruffle_verts": len(rv),
    }
