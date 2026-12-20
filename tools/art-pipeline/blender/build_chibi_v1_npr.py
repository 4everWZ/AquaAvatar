"""Pure-local Blender 5.3 builder for Aqua Chibi v1 (illustration-grade NPR + rig + 56 keys).

Usage:
    blender -b --factory-startup --python-exit-code 1 -P tools/art-pipeline/blender/build_chibi_v1_npr.py -- \
        --out-blend D:/Code/PythonCurriculum/AquaAvatar/.local/models/chibi_v1/aqua_chibi_v1.blend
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

SCRIPT_DIR = Path(__file__).resolve().parent
if str(SCRIPT_DIR) not in sys.path:
    sys.path.insert(0, str(SCRIPT_DIR))

import chibi_v1_textures as texlib

DEFAULT_BLEND_OUT = Path(r"D:\Code\PythonCurriculum\AquaAvatar\.local\models\chibi_v1\aqua_chibi_v1.blend")
SPEC_PATH = SCRIPT_DIR / "v1_chibi_rig_spec.json"


# ---------------------------------------------------------------------------
# Color & Scene Utilities
# ---------------------------------------------------------------------------

def _hex_rgba(code: str, alpha: float = 1.0) -> tuple[float, float, float, float]:
    h = code.lstrip("#")
    vals = []
    for i in (0, 2, 4):
        c = int(h[i : i + 2], 16) / 255.0
        vals.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (vals[0], vals[1], vals[2], alpha)


def _clear_scene() -> None:
    bpy.ops.wm.read_factory_settings(use_empty=True)


def _get_or_make_collection(name: str) -> bpy.types.Collection:
    col = bpy.data.collections.get(name)
    if col is None:
        col = bpy.data.collections.new(name)
        bpy.context.scene.collection.children.link(col)
    return col


def _link_obj(obj: bpy.types.Object, col_name: str = "AquaChibiV1") -> bpy.types.Object:
    col = _get_or_make_collection(col_name)
    for c in list(obj.users_collection):
        c.objects.unlink(obj)
    col.objects.link(obj)
    return obj


def _make_mesh_obj(name: str, bm: bmesh.types.BMesh, mat: bpy.types.Material | None = None,
                   smooth: bool = True, col_name: str = "AquaChibiV1") -> bpy.types.Object:
    mesh = bpy.data.meshes.new(name)
    bm.normal_update()
    bm.to_mesh(mesh)
    bm.free()
    if smooth:
        mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()
    obj = bpy.data.objects.new(name, mesh)
    if mat is not None:
        obj.data.materials.append(mat)
    return _link_obj(obj, col_name)


# ---------------------------------------------------------------------------
# Anime NPR Materials + Inverted-Hull Outlines
# ---------------------------------------------------------------------------

def _make_outline_mat(name: str, hex_color: str) -> bpy.types.Material:
    old = bpy.data.materials.get(name)
    if old is not None:
        bpy.data.materials.remove(old)
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = True
    if hasattr(mat, "use_backface_culling_shadow"):
        mat.use_backface_culling_shadow = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    emit = nt.nodes.new("ShaderNodeEmission")
    emit.inputs["Color"].default_value = _hex_rgba(hex_color)
    emit.inputs["Strength"].default_value = 1.0
    nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])
    mat["is_outline"] = True
    return mat


def _make_npr_material(
    name: str,
    *,
    base_hex: str = "#FFFFFF",
    shadow_tint_hex: str = "#BCC8E8",
    image: bpy.types.Image | None = None,
    rim_hex: str = "#B8E8FF",
    rim_strength: float = 0.22,
    cel_cut: float = 0.36,
    cel_soft: float = 0.08,
    metallic: float = 0.0,
    roughness: float = 0.65,
    unlit: bool = False,
) -> bpy.types.Material:
    """Create a rich Blender 5.3 EEVEE 2-step cel NPR material preserving image for GLB export."""
    old = bpy.data.materials.get(name)
    if old is not None:
        bpy.data.materials.remove(old)
    mat = bpy.data.materials.new(name)
    mat.use_nodes = True
    mat.use_backface_culling = False
    nt = mat.node_tree
    nt.nodes.clear()

    out = nt.nodes.new("ShaderNodeOutputMaterial")
    if image is not None:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = image
        tex.extension = "EXTEND"
        tex.name = "BaseColorTexture"
        base_sock = tex.outputs["Color"]
    else:
        rgb = nt.nodes.new("ShaderNodeRGB")
        rgb.outputs[0].default_value = _hex_rgba(base_hex)
        base_sock = rgb.outputs[0]

    # Store metadata for lossless GLB export reconstruction
    mat["npr_base_hex"] = base_hex
    mat["npr_metallic"] = float(metallic)
    mat["npr_roughness"] = float(roughness)
    mat["npr_unlit"] = bool(unlit)
    if image is not None:
        mat["npr_image"] = image.name

    if unlit:
        emit = nt.nodes.new("ShaderNodeEmission")
        emit.inputs["Strength"].default_value = 1.0
        nt.links.new(base_sock, emit.inputs["Color"])
        nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])
        return mat

    # Soft diffuse response sampled into a 2-step cel ramp
    bsdf = nt.nodes.new("ShaderNodeBsdfDiffuse")
    bsdf.inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)
    bsdf.inputs["Roughness"].default_value = roughness
    s2rgb = nt.nodes.new("ShaderNodeShaderToRGB")
    nt.links.new(bsdf.outputs["BSDF"], s2rgb.inputs["Shader"])

    ramp = nt.nodes.new("ShaderNodeValToRGB")
    cr = ramp.color_ramp
    cr.interpolation = "LINEAR"
    cr.elements[0].position = max(0.0, cel_cut - cel_soft)
    cr.elements[0].color = _hex_rgba(shadow_tint_hex)
    cr.elements[1].position = min(1.0, cel_cut + cel_soft)
    cr.elements[1].color = (1.0, 1.0, 1.0, 1.0)
    nt.links.new(s2rgb.outputs["Color"], ramp.inputs["Fac"])

    mul = nt.nodes.new("ShaderNodeMix")
    mul.data_type = "RGBA"
    mul.blend_type = "MULTIPLY"
    mul.inputs["Factor"].default_value = 1.0
    nt.links.new(base_sock, mul.inputs["A"])
    nt.links.new(ramp.outputs["Color"], mul.inputs["B"])

    final_sock = mul.outputs["Result"]

    if rim_strength > 0.0:
        lw = nt.nodes.new("ShaderNodeLayerWeight")
        lw.inputs["Blend"].default_value = 0.28
        rim_ramp = nt.nodes.new("ShaderNodeValToRGB")
        rim_ramp.color_ramp.elements[0].position = 0.56
        rim_ramp.color_ramp.elements[0].color = (0.0, 0.0, 0.0, 1.0)
        rim_ramp.color_ramp.elements[1].position = 0.72
        rim_ramp.color_ramp.elements[1].color = (rim_strength, rim_strength, rim_strength, 1.0)
        nt.links.new(lw.outputs["Facing"], rim_ramp.inputs["Fac"])

        add = nt.nodes.new("ShaderNodeMix")
        add.data_type = "RGBA"
        add.blend_type = "ADD"
        add.inputs["B"].default_value = _hex_rgba(rim_hex)
        nt.links.new(rim_ramp.outputs["Color"], add.inputs["Factor"])
        nt.links.new(final_sock, add.inputs["A"])
        final_sock = add.outputs["Result"]

    emit = nt.nodes.new("ShaderNodeEmission")
    emit.inputs["Strength"].default_value = 1.0
    nt.links.new(final_sock, emit.inputs["Color"])
    nt.links.new(emit.outputs["Emission"], out.inputs["Surface"])
    return mat


def _add_outline(obj: bpy.types.Object, outline_mat: bpy.types.Material, thickness: float = 0.0028) -> None:
    if outline_mat.name not in [m.name for m in obj.data.materials if m]:
        obj.data.materials.append(outline_mat)
    mat_idx = list(obj.data.materials).index(outline_mat)
    mod = obj.modifiers.new(name="NPR_Outline", type="SOLIDIFY")
    mod.thickness = -abs(thickness)
    mod.offset = 1.0
    mod.use_rim = False
    mod.use_flip_normals = True
    mod.material_offset = mat_idx
    mod.use_even_offset = False


# ---------------------------------------------------------------------------
# Geometry Builders
# ---------------------------------------------------------------------------

def _eval_bezier(pts: list[Vector], t: float) -> Vector:
    """Evaluate arbitrary-degree Bezier curve via de Casteljau."""
    work = [p.copy() for p in pts]
    while len(work) > 1:
        work = [work[i].lerp(work[i + 1], t) for i in range(len(work) - 1)]
    return work[0]


def _make_uv_layer(bm: bmesh.types.BMesh):
    return bm.loops.layers.uv.get("UVMap") or bm.loops.layers.uv.new("UVMap")


def _build_pleated_lace_strip(
    name: str,
    sample_fn,
    n_u: int,
    n_v: int,
    mat: bpy.types.Material,
    *,
    closed: bool = False,
    thickness: float = 0.0028,
) -> bpy.types.Object:
    """Build a continuous pleated/scalloped fabric lace ribbon (zero pearl/bubble spheres!).

    sample_fn(u, v) -> (Vector position), where u in [0,1] along seam and v in [0,1] root->frill edge.
    """
    bm = bmesh.new()
    uv_layer = _make_uv_layer(bm)
    cols = n_u if closed else n_u + 1
    grid = []
    for iv in range(n_v + 1):
        tv = iv / n_v
        row = []
        for iu in range(cols):
            tu = iu / n_u
            row.append(bm.verts.new(sample_fn(tu, tv)))
        grid.append(row)

    for iv in range(n_v):
        tv0, tv1 = iv / n_v, (iv + 1) / n_v
        for iu in range(n_u):
            iun = (iu + 1) % n_u if closed else iu + 1
            tu0, tu1 = iu / n_u, (iu + 1) / n_u
            f = bm.faces.new((grid[iv][iu], grid[iv][iun], grid[iv + 1][iun], grid[iv + 1][iu]))
            f.smooth = True
            for lp, uv in zip(f.loops, ((tu0, tv0), (tu1, tv0), (tu1, tv1), (tu0, tv1))):
                lp[uv_layer].uv = uv
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=thickness)
    return _make_mesh_obj(name, bm, mat, smooth=True)


def _build_ribbon_strip(
    name: str,
    ctrl_pts: list[tuple[float, float, float]],
    widths: list[float],
    mat: bpy.types.Material,
    *,
    segs: int = 18,
    n_w: int = 6,
    thickness: float = 0.0038,
    out_hint: Vector = Vector((0.0, 1.0, 0.0)),
    notch_tip: bool = False,
) -> bpy.types.Object:
    """Build a crisp curved satin bow loop or draped fabric ribbon strip."""
    pts = [Vector(p) for p in ctrl_pts]
    bm = bmesh.new()
    centers = [_eval_bezier(pts, i / segs) for i in range(segs + 1)]

    def interp(vals: list[float], t: float) -> float:
        f = t * (len(vals) - 1)
        i = min(len(vals) - 2, int(f))
        a = f - i
        return vals[i] * (1.0 - a) + vals[i + 1] * a

    grid = []
    for i in range(segs + 1):
        t = i / segs
        pos = centers[i]
        tan = (centers[min(segs, i + 1)] - centers[max(0, i - 1)]).normalized()
        side = tan.cross(out_hint)
        if side.length < 1e-4:
            side = Vector((1.0, 0.0, 0.0))
        else:
            side.normalize()
        nrm = side.cross(tan).normalized()
        w = interp(widths, t)
        row = []
        for j in range(n_w + 1):
            u = (j / n_w - 0.5) * 2.0  # -1..+1
            arch = 0.006 * (1.0 - u * u) * math.sin(t * math.pi)
            swallow = -0.018 * (1.0 - abs(u)) if (notch_tip and i == segs) else 0.0
            p = pos + side * (u * w) + nrm * arch + tan * swallow
            row.append(bm.verts.new(p))
        grid.append(row)

    for i in range(segs):
        for j in range(n_w):
            bm.faces.new((grid[i][j], grid[i][j + 1], grid[i + 1][j + 1], grid[i + 1][j])).smooth = True
    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    bmesh.ops.solidify(bm, geom=bm.faces[:], thickness=thickness)
    return _make_mesh_obj(name, bm, mat, smooth=True)


def _build_swept_lock(
    name: str,
    ctrl_pts: list[tuple[float, float, float]],
    widths: list[float],
    thicknesses: list[float],
    mat: bpy.types.Material,
    *,
    segs: int = 18,
    ring_n: int = 10,
    twist_deg: float = 0.0,
    v_tip: float = 0.02,
    v_root: float = 0.96,
    u_offset: float = 0.0,
    u_span: float = 1.0,
) -> bpy.types.Object:
    """Build a crisp tapered anime hair lock with convex lens cross-section and smooth UVs."""
    pts = [Vector(p) for p in ctrl_pts]
    bm = bmesh.new()
    uv_layer = _make_uv_layer(bm)

    def interp(vals: list[float], t: float) -> float:
        if len(vals) == 1:
            return vals[0]
        f = t * (len(vals) - 1)
        i = min(len(vals) - 2, int(f))
        a = f - i
        return vals[i] * (1.0 - a) + vals[i + 1] * a

    rings: list[list[bmesh.types.BMVert]] = []
    centers: list[Vector] = [_eval_bezier(pts, s / segs) for s in range(segs + 1)]
    prev_side = Vector((1.0, 0.0, 0.0))

    for i in range(segs + 1):
        t = i / segs
        pos = centers[i]
        if i == 0:
            tan = (centers[1] - centers[0]).normalized()
        elif i == segs:
            tan = (centers[segs] - centers[segs - 1]).normalized()
        else:
            tan = (centers[i + 1] - centers[i - 1]).normalized()

        # Parallel-ish transport frame facing outward from head center
        radial = Vector((pos.x, pos.y - 0.01, pos.z - 0.69))
        if radial.length < 1e-4:
            radial = Vector((0.0, -1.0, 0.0))
        radial.normalize()
        side = radial.cross(tan)
        if side.length < 1e-4:
            side = prev_side
        else:
            side.normalize()
            if i > 0 and side.dot(prev_side) < 0.0:
                side = -side
        prev_side = side
        out_n = tan.cross(side).normalized()
        if out_n.dot(radial) < 0.0:
            out_n = -out_n
            side = -side

        tw = math.radians(twist_deg * t)
        cs, sn = math.cos(tw), math.sin(tw)
        side_t = side * cs + out_n * sn
        out_t = -side * sn + out_n * cs

        w = max(0.0008, interp(widths, t))
        th = max(0.0006, interp(thicknesses, t))
        ring = []
        for j in range(ring_n):
            ang = j * math.tau / ring_n
            ca, sa = math.cos(ang), math.sin(ang)
            # Soft diamond-lens anime hair strand ridge on front side
            ridge = 1.0 + 0.18 * (sa ** 2)
            local = side_t * (w * ca) + out_t * (th * sa * ridge)
            ring.append(bm.verts.new(pos + local))
        rings.append(ring)

    for i in range(segs):
        t0 = i / segs
        t1 = (i + 1) / segs
        v0 = v_root * (1.0 - t0) + v_tip * t0
        v1 = v_root * (1.0 - t1) + v_tip * t1
        for j in range(ring_n):
            jn = (j + 1) % ring_n
            u0 = u_offset + u_span * (j / ring_n)
            u1 = u_offset + u_span * ((j + 1) / ring_n)
            f = bm.faces.new((rings[i][j], rings[i][jn], rings[i + 1][jn], rings[i + 1][j]))
            f.smooth = True
            for lp, uv in zip(f.loops, ((u0, v0), (u1, v0), (u1, v1), (u0, v1))):
                lp[uv_layer].uv = uv

    # Cap root cleanly and taper tip to a silky curved point (NO blunt hexagonal slab!)
    for end_idx, reverse in ((0, True), (-1, False)):
        ring = rings[end_idx]
        c = sum((v.co for v in ring), Vector()) / len(ring)
        if end_idx == -1:
            tip_dir = (centers[-1] - centers[-2]).normalized()
            c += tip_dir * 0.018
        cv = bm.verts.new(c)
        vt = v_root if end_idx == 0 else max(0.0, v_tip - 0.01)
        for j in range(ring_n):
            jn = (j + 1) % ring_n
            verts = (ring[jn], ring[j], cv) if reverse else (ring[j], ring[jn], cv)
            f = bm.faces.new(verts)
            f.smooth = True
            for lp in f.loops:
                lp[uv_layer].uv = (u_offset + 0.5 * u_span, vt)

    return _make_mesh_obj(name, bm, mat, smooth=True)


def _build_chibi_head(mat_face: bpy.types.Material) -> bpy.types.Object:
    """Build adorable squishy-cheek chibi head (chin z=0.530, crown z=0.850, height=0.320m)."""
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=48, v_segments=36, radius=1.0)
    uv_layer = _make_uv_layer(bm)

    center_z = 0.690
    rx, ry, rz = 0.160, 0.148, 0.160
    for v in bm.verts:
        nx, ny, nz = v.co.x, v.co.y, v.co.z
        # Squishy rounded lower chibi cheeks widening slightly around nz = -0.25
        cheek_bulge = 1.0 + 0.075 * math.exp(-((nz + 0.24) / 0.34) ** 2) * (1.0 - max(0.0, ny))
        # Soft gentle chin taper
        chin_taper = 1.0 - 0.11 * max(0.0, -nz - 0.35) ** 1.35
        x = nx * rx * cheek_bulge * chin_taper
        y = ny * ry * (1.0 + 0.03 * max(0.0, -ny))
        z = center_z + nz * rz
        # Slightly flatten front face plane so big anime eyes & nose shade cleanly
        if ny < -0.15:
            y += (-ny - 0.15) * 0.015
        # Tiny adorable chibi nose bump right at center lower face
        nose_d = ((x / 0.014) ** 2 + ((z - 0.618) / 0.010) ** 2)
        if ny < -0.5:
            y -= 0.0055 * math.exp(-nose_d * 1.4)
        # Very soft cute cheek fullness forward
        for side in (-1.0, 1.0):
            cd = ((x - side * 0.078) / 0.048) ** 2 + ((z - 0.612) / 0.036) ** 2
            if ny < -0.35:
                y -= 0.006 * math.exp(-cd * 1.2)
        v.co = Vector((x, y, z))

    for f in bm.faces:
        f.smooth = True
        for lp in f.loops:
            co = lp.vert.co
            u = 0.5 + co.x / (2.0 * rx * 1.08)
            vv = (co.z - (center_z - rz)) / (2.0 * rz)
            lp[uv_layer].uv = (max(0.01, min(0.99, u)), max(0.01, min(0.99, vv)))

    obj = _make_mesh_obj("Aqua_Head", bm, mat_face, smooth=True)
    # Apply custom smoothed spherical normals on front face to kill realistic cel shadow blotches!
    mesh = obj.data
    ellip_center = Vector((0.0, 0.015, 0.688))
    custom_normals = []
    for v in mesh.vertices:
        radial = Vector((
            (v.co.x - ellip_center.x) / 0.165,
            (v.co.y - ellip_center.y) / 0.175,
            (v.co.z - ellip_center.z) / 0.170,
        ))
        if radial.length < 1e-6:
            radial = Vector((0.0, -1.0, 0.0))
        else:
            radial.normalize()
        # Stronger smoothing weight on the front face
        front_w = max(0.0, min(1.0, (-v.co.y - 0.02) / 0.10))
        blend = 0.65 + 0.33 * front_w
        n = v.normal.lerp(radial, blend).normalized()
        custom_normals.append(n)
    mesh.normals_split_custom_set_from_vertices(custom_normals)
    return obj


def _build_eyes_and_brows(mats: dict[str, bpy.types.Material]) -> dict[str, bpy.types.Object]:
    """Build large luminous layered anime eyes, curved upper lashes, brows, and sweet smile."""
    parts: dict[str, bpy.types.Object] = {}
    eye_z = 0.648
    eye_x = 0.068
    eye_y = -0.125

    for side_name, sx in (("L", 1.0), ("R", -1.0)):
        # 1. Oval/Elliptical UV-mapped anime eye iris+sclera dome (ZERO square corners!)
        bm = bmesh.new()
        uv_layer = _make_uv_layer(bm)
        n_ang, n_rad_e = 28, 10
        rx, rz = 0.044, 0.046

        def _eye_pt(rr: float, ang: float) -> tuple[float, float, float, float, float]:
            ca, sa = math.cos(ang), math.sin(ang)
            x = sx * eye_x + ca * rx * rr
            z = eye_z + sa * rz * rr
            hx = x / 0.162
            hz = (z - 0.690) / 0.160
            hy_sq = max(0.18, 1.0 - hx * hx * 0.96 - hz * hz * 0.92)
            y = -0.144 * math.sqrt(hy_sq) - 0.0055 - 0.0032 * (1.0 - rr * rr)
            u = 0.5 + 0.44 * rr * ca
            v = 0.5 + 0.46 * rr * sa
            return (x, y, z, u, v)

        cx, cy, cz, cu, cv = _eye_pt(0.0, 0.0)
        center_v = bm.verts.new((cx, cy, cz))
        rings_e = []
        for ir in range(1, n_rad_e + 1):
            rr = ir / n_rad_e
            ring = []
            for ia in range(n_ang):
                ang = ia * math.tau / n_ang
                px, py, pz, pu, pv = _eye_pt(rr, ang)
                ring.append((bm.verts.new((px, py, pz)), (pu, pv)))
            rings_e.append(ring)

        for ia in range(n_ang):
            ian = (ia + 1) % n_ang
            v1, uv1 = rings_e[0][ia]
            v2, uv2 = rings_e[0][ian]
            f = bm.faces.new((center_v, v1, v2))
            f.smooth = True
            for lp, uv in zip(f.loops, ((cu, cv), uv1, uv2)):
                lp[uv_layer].uv = uv
        for ir in range(len(rings_e) - 1):
            for ia in range(n_ang):
                ian = (ia + 1) % n_ang
                v00, uv00 = rings_e[ir][ia]
                v10, uv10 = rings_e[ir + 1][ia]
                v11, uv11 = rings_e[ir + 1][ian]
                v01, uv01 = rings_e[ir][ian]
                f = bm.faces.new((v00, v10, v11, v01))
                f.smooth = True
                for lp, uv in zip(f.loops, (uv00, uv10, uv11, uv01)):
                    lp[uv_layer].uv = uv

        eye_obj = _make_mesh_obj(f"Aqua_Eye_{side_name}", bm, mats["eye_iris"], smooth=True)
        eye_obj.data.normals_split_custom_set_from_vertices(
            [Vector((sx * 0.14, -0.98, 0.04)).normalized() for _ in eye_obj.data.vertices]
        )
        parts[f"eye_{side_name}"] = eye_obj

        # 2. Thick glossy dark-navy upper eyelash arch with adorable outer flick
        bm_l = bmesh.new()
        n_l = 22
        top_v, bot_v = [], []
        for i in range(n_l + 1):
            t = i / n_l  # 0 inner -> 1 outer
            ang = math.pi * (0.98 - 0.96 * t)  # left-to-right arc across top of oval eye
            ca, sa = math.cos(ang), math.sin(ang)
            flick_x = sx * 0.010 * max(0.0, (t - 0.78) / 0.22) ** 1.4
            flick_z = 0.009 * max(0.0, (t - 0.78) / 0.22) ** 1.2
            x = sx * eye_x + sx * (-ca) * (rx * 1.04) + flick_x
            z_b = eye_z + sa * (rz * 0.94) - 0.003 + flick_z
            thick = 0.0075 + 0.0075 * (math.sin(t * math.pi) ** 0.75)
            z_t = z_b + thick
            hx = x / 0.162
            hz = (z_b - 0.690) / 0.160
            y = -0.144 * math.sqrt(max(0.18, 1.0 - hx * hx * 0.96 - hz * hz * 0.92)) - 0.0115
            top_v.append(bm_l.verts.new((x, y, z_t)))
            bot_v.append(bm_l.verts.new((x, y + 0.001, z_b)))
        for i in range(n_l):
            verts = (bot_v[i], bot_v[i + 1], top_v[i + 1], top_v[i]) if sx > 0 else (bot_v[i + 1], bot_v[i], top_v[i], top_v[i + 1])
            bm_l.faces.new(verts).smooth = True
        bmesh.ops.solidify(bm_l, geom=bm_l.faces[:], thickness=0.0035)
        parts[f"lash_{side_name}"] = _make_mesh_obj(f"Aqua_Lash_{side_name}", bm_l, mats["lash"], smooth=True)

        # 3. Delicate arched eyebrow slightly above eye
        bm_b = bmesh.new()
        n_b = 12
        bt, bb = [], []
        for i in range(n_b + 1):
            t = i / n_b
            vx = (t - 0.5) * 1.90 * sx
            x = sx * (eye_x - 0.002) + vx * 0.033
            zb = eye_z + 0.062 + 0.008 * math.sin(t * math.pi)
            zt = zb + 0.0038 * (0.45 + 0.55 * math.sin(t * math.pi))
            hx = x / 0.162
            hz = (zb - 0.690) / 0.160
            y = -0.144 * math.sqrt(max(0.18, 1.0 - hx * hx * 0.96 - hz * hz * 0.92)) - 0.012
            bt.append(bm_b.verts.new((x, y, zt)))
            bb.append(bm_b.verts.new((x, y, zb)))
        for i in range(n_b):
            verts = (bb[i], bb[i + 1], bt[i + 1], bt[i]) if sx > 0 else (bb[i + 1], bb[i], bt[i], bt[i + 1])
            bm_b.faces.new(verts).smooth = True
        parts[f"brow_{side_name}"] = _make_mesh_obj(f"Aqua_Brow_{side_name}", bm_b, mats["brow"], smooth=True)

    # 4. Cute sweet chibi open D-smile matching v1 Design Sheet!
    bm_m = bmesh.new()
    n_m = 16
    top_lip, bot_lip = [], []
    mz0 = 0.586
    for i in range(n_m + 1):
        t = i / n_m
        u = (t - 0.5) * 2.0
        x = u * 0.025
        smile_z = mz0 + 0.0055 * (u * u)
        open_d = 0.0155 * max(0.0, 1.0 - u * u) ** 0.72
        z_t = smile_z + 0.0018
        z_b = smile_z - open_d
        hx = x / 0.162
        hz = (smile_z - 0.690) / 0.160
        y = -0.144 * math.sqrt(max(0.18, 1.0 - hx * hx * 0.96 - hz * hz * 0.92)) - 0.0075
        top_lip.append(bm_m.verts.new((x, y, z_t)))
        bot_lip.append(bm_m.verts.new((x, y, z_b)))
    for i in range(n_m):
        bm_m.faces.new((bot_lip[i], bot_lip[i + 1], top_lip[i + 1], top_lip[i])).smooth = True
    parts["mouth"] = _make_mesh_obj("Aqua_Mouth", bm_m, mats["mouth_pink"], smooth=True)

    # Crisp coral-rose upper smile rim line
    bm_ml = bmesh.new()
    vt_l, vb_l = [], []
    for i in range(n_m + 1):
        t = i / n_m
        u = (t - 0.5) * 2.0
        x = u * 0.026
        sz = mz0 + 0.0055 * (u * u) + 0.0018
        hx = x / 0.162
        hz = (sz - 0.690) / 0.160
        y = -0.144 * math.sqrt(max(0.18, 1.0 - hx * hx * 0.96 - hz * hz * 0.92)) - 0.009
        vt_l.append(bm_ml.verts.new((x, y, sz + 0.0016)))
        vb_l.append(bm_ml.verts.new((x, y, sz - 0.0012)))
    for i in range(n_m):
        bm_ml.faces.new((vb_l[i], vb_l[i + 1], vt_l[i + 1], vt_l[i])).smooth = True
    parts["mouth_line"] = _make_mesh_obj("Aqua_MouthLine", bm_ml, mats["mouth_line"], smooth=True)

    return parts


def _build_hair(mats: dict[str, bpy.types.Material], outline_mat: bpy.types.Material) -> list[bpy.types.Object]:
    """Build lush layered S-wave anime hair with seamless rounded crown & soft curved tips."""
    objs: list[bpy.types.Object] = []
    mat_h = mats["hair"]

    # 1. Full plush rounded inner scalp dome (kills any flat crown ridge in side/rear views!)
    bm = bmesh.new()
    bmesh.ops.create_uvsphere(bm, u_segments=44, v_segments=32, radius=1.0)
    uv_layer = _make_uv_layer(bm)
    to_del = []
    for v in bm.verts:
        nx, ny, nz = v.co.x, v.co.y, v.co.z
        if ny < -0.26 and nz < 0.34:
            to_del.append(v)
            continue
        # Soft gentle dome broadening nicely toward back hair fullness
        back_puff = 1.0 + 0.08 * max(0.0, ny) * (1.0 - max(0.0, nz))
        v.co = Vector((nx * 0.180 * back_puff, ny * 0.172 * back_puff + 0.012, 0.706 + nz * 0.174))
    bmesh.ops.delete(bm, geom=to_del, context="VERTS")
    for f in bm.faces:
        f.smooth = True
        for lp in f.loops:
            z = lp.vert.co.z
            lp[uv_layer].uv = (0.5 + math.atan2(lp.vert.co.x, lp.vert.co.y) / math.tau,
                               max(0.40, min(0.98, (z - 0.50) / 0.39)))
    cap = _make_mesh_obj("Aqua_Hair_Cap", bm, mat_h, smooth=True)
    _add_outline(cap, outline_mat, 0.0020)
    objs.append(cap)

    # 2. Swept rounded Bangs / Fringe (rising tangentially from dome crown, gentle curves!)
    bang_specs = [
        (0.000, -0.010, -0.020, 0.696, 0.036, 0.002, -0.008),
        (0.034,  0.024,  0.008, 0.700, 0.032, 0.002, -0.006),
        (-0.034, -0.044, -0.056, 0.696, 0.032, 0.002, -0.006),
        (0.072,  0.068,  0.050, 0.694, 0.034, 0.003, -0.004),
        (-0.072, -0.078, -0.088, 0.686, 0.034, 0.003, -0.004),
        (0.106,  0.112,  0.098, 0.664, 0.034, 0.003,  0.002),
        (-0.106, -0.114, -0.102, 0.660, 0.034, 0.003,  0.002),
        (0.132,  0.148,  0.128, 0.625, 0.032, 0.004,  0.012),
        (-0.132, -0.146, -0.126, 0.622, 0.032, 0.004,  0.012),
    ]
    for i, (x0, xm, xt, zt, wr, wt, yo) in enumerate(bang_specs):
        pts = [
            (x0 * 0.18, -0.020, 0.870),
            (x0 * 0.82, -0.145 + yo, 0.840),
            (xm, -0.176 + yo, 0.758),
            (xt, -0.156 + yo, zt),
        ]
        lk = _build_swept_lock(f"Aqua_Hair_Bang_{i}", pts, [wr * 0.55, wr * 1.05, wr * 0.68, wt],
                               [0.015, 0.019, 0.012, 0.003], mat_h, segs=20, ring_n=14, v_tip=0.28, v_root=0.96)
        _add_outline(lk, outline_mat, 0.0016)
        objs.append(lk)

    # 3. Cheek-framing Side Locks (curving gracefully INWARD hugging squishy chibi cheeks!)
    for side_name, sx in (("L", 1.0), ("R", -1.0)):
        side_defs = [
            # (x_cheek, y_front, z_end, x_tip_in, curl_y)
            (0.162, -0.088, 0.528, 0.108, -0.072),
            (0.182, -0.044, 0.468, 0.156, -0.012),
            (0.194,  0.010, 0.432, 0.218,  0.055),
        ]
        for k, (x_ch, yf, z_end, x_tip, cy) in enumerate(side_defs):
            pts = [
                (sx * 0.055, -0.008, 0.858),
                (sx * x_ch, yf - 0.018, 0.758),
                (sx * (x_ch + 0.018), yf, 0.630),
                (sx * (x_ch + 0.010), yf + 0.015, z_end + 0.065),
                (sx * x_tip, cy, z_end),
            ]
            lk = _build_swept_lock(
                f"Aqua_Hair_Side_{side_name}_{k}", pts,
                [0.026, 0.040, 0.036, 0.020, 0.003],
                [0.016, 0.022, 0.019, 0.010, 0.003],
                mat_h, segs=24, ring_n=14, twist_deg=sx * 24.0, v_tip=0.06, v_root=0.95,
            )
            _add_outline(lk, outline_mat, 0.0017)
            objs.append(lk)

    # 4. Signature playful big arching Ahoge loop (Design Sheet v1 crown antenna!)
    ahoge_pts = [
        (0.00, 0.008, 0.868),
        (0.032, -0.004, 0.962),
        (-0.020, -0.020, 1.026),
        (-0.092, -0.034, 0.978),
        (-0.106, -0.038, 0.912),
    ]
    ahoge = _build_swept_lock(
        "Aqua_Hair_Ahoge", ahoge_pts,
        [0.018, 0.021, 0.017, 0.010, 0.002],
        [0.010, 0.012, 0.010, 0.006, 0.002],
        mat_h, segs=24, ring_n=12, v_tip=0.14, v_root=0.95,
    )
    _add_outline(ahoge, outline_mat, 0.0018)
    objs.append(ahoge)

    # 5. Lush wavy S-curl Back Hair (soft rounded volume + lively outward curling tips, zero blunt bars!)
    outer_n = 11
    for i in range(outer_n):
        t = (i / (outer_n - 1)) * 2.0 - 1.0
        ang = t * math.radians(74.0)
        x0 = math.sin(ang) * 0.146
        y0 = math.cos(ang) * 0.144 + 0.012
        center_lift = 0.068 * (1.0 - min(1.0, abs(t) / 0.65))
        z_tip = 0.420 + center_lift + 0.018 * math.sin(i * 2.0)
        s_wave = (1.0 if i % 2 == 0 else -1.0) * 0.022
        flare_x = math.sin(ang) * 0.088
        pts = [
            (x0 * 0.22, y0 * 0.22 + 0.01, 0.858),
            (x0 * 1.12, y0 * 1.24, 0.725),
            (x0 * 1.18 + s_wave, y0 * 1.32 + 0.012, 0.600 + center_lift * 0.35),
            (x0 * 1.36 + flare_x * 0.55 - s_wave * 0.6, y0 * 1.56 + 0.052, 0.495 + center_lift * 0.6),
            (x0 * 1.58 + flare_x, y0 * 1.48 + 0.020, z_tip),
        ]
        lk = _build_swept_lock(
            f"Aqua_Hair_BackOut_{i}", pts,
            [0.044, 0.068, 0.060, 0.036, 0.004],
            [0.024, 0.034, 0.028, 0.016, 0.003],
            mat_h, segs=26, ring_n=14, twist_deg=t * 36.0 + s_wave * 600.0, v_tip=0.02, v_root=0.96,
        )
        _add_outline(lk, outline_mat, 0.0016)
        objs.append(lk)

    inner_n = 9
    for i in range(inner_n):
        t = (i / (inner_n - 1)) * 2.0 - 1.0
        ang = t * math.radians(64.0)
        x0 = math.sin(ang) * 0.130
        y0 = math.cos(ang) * 0.128 + 0.012
        center_lift = 0.060 * (1.0 - min(1.0, abs(t) / 0.65))
        z_tip = 0.405 + center_lift + 0.014 * math.cos(i * 2.2)
        swirl = math.sin(ang) * 0.095 + (0.024 if i % 2 == 0 else -0.024)
        pts = [
            (x0 * 0.25, y0 * 0.25 + 0.01, 0.835),
            (x0 * 1.08, y0 * 1.18, 0.678),
            (x0 * 1.16 - swirl * 0.18, y0 * 1.28 + 0.022, 0.555 + center_lift * 0.3),
            (x0 * 1.42 + swirl * 0.55, y0 * 1.52 + 0.060, 0.468 + center_lift * 0.55),
            (x0 * 1.66 + swirl, y0 * 1.44 + 0.032, z_tip),
        ]
        lk = _build_swept_lock(
            f"Aqua_Hair_BackCurl_{i}", pts,
            [0.038, 0.060, 0.052, 0.032, 0.003],
            [0.020, 0.028, 0.024, 0.014, 0.003],
            mat_h, segs=26, ring_n=14, twist_deg=swirl * 260.0, v_tip=0.01, v_root=0.84,
        )
        _add_outline(lk, outline_mat, 0.0015)
        objs.append(lk)

    return objs


def _build_headband_and_ears(mats: dict[str, bpy.types.Material],
                             out_navy: bpy.types.Material,
                             out_white: bpy.types.Material) -> dict[str, list[bpy.types.Object]]:
    """Build pleated white maid headband, twin sky-blue bows, and whale-fin ears with white frills."""
    groups: dict[str, list[bpy.types.Object]] = {"head": [], "ear_L": [], "ear_R": []}

    # 1. Curved navy inner headband arc
    bm_hb = bmesh.new()
    segs = 28
    rings = []
    for i in range(segs + 1):
        t = i / segs
        ang = (t - 0.5) * math.radians(156.0)
        cx = math.sin(ang) * 0.180
        cz = 0.715 + math.cos(ang) * 0.165
        cy = 0.010
        r_dir = Vector((math.sin(ang), 0.0, math.cos(ang))).normalized()
        y_dir = Vector((0.0, 1.0, 0.0))
        ring = []
        for j in range(10):
            pa = j * math.tau / 10
            ring.append(bm_hb.verts.new(Vector((cx, cy, cz)) + r_dir * (0.012 * math.cos(pa)) + y_dir * (0.018 * math.sin(pa))))
        rings.append(ring)
    for i in range(segs):
        for j in range(10):
            jn = (j + 1) % 10
            bm_hb.faces.new((rings[i][j], rings[i][jn], rings[i + 1][jn], rings[i + 1][j])).smooth = True
    hb = _make_mesh_obj("Aqua_Headband_Base", bm_hb, mats["navy"], smooth=True)
    _add_outline(hb, out_navy, 0.0022)
    groups["head"].append(hb)

    # 2. Continuous pleated scalloped white maid headband lace (ZERO bubble spheres!)
    def _hb_lace(u: float, v: float) -> Vector:
        ang = (u - 0.5) * math.radians(156.0)
        pleat = math.sin(u * math.pi * 36.0)
        scallop = 0.009 * abs(math.sin(u * math.pi * 18.0))
        r_base = 0.180 + v * (0.044 + scallop)
        rx = math.sin(ang) * r_base
        rz = 0.716 + math.cos(ang) * (r_base * 0.935)
        ry = 0.006 + v * pleat * 0.015
        return Vector((rx, ry, rz))

    rf = _build_pleated_lace_strip("Aqua_Headband_Ruffles", _hb_lace, 96, 5, mats["white"], closed=False, thickness=0.0032)
    _add_outline(rf, out_white, 0.0014)
    groups["head"].append(rf)

    # 3. Sculpted sky-blue satin hair bows + plush curved Whale-Fin Ears (L and R)
    for side_name, sx in (("L", 1.0), ("R", -1.0)):
        bx, by, bz = sx * 0.172, -0.028, 0.766
        # Sculpted folded bow loops (no primitive spheres!)
        bow_parts = []
        for lp in (-1.0, 1.0):
            lp_pts = [
                (bx, by - 0.004, bz),
                (bx + lp * 0.028, by - 0.016, bz + 0.020),
                (bx + lp * 0.042, by - 0.004, bz),
                (bx + lp * 0.024, by + 0.008, bz - 0.018),
                (bx, by, bz),
            ]
            bow_parts.append(_build_ribbon_strip(
                f"Aqua_HairBow_{side_name}_L{int(lp>0)}", lp_pts,
                [0.008, 0.017, 0.019, 0.016, 0.008], mats["sky_bow"],
                segs=14, n_w=4, thickness=0.004, out_hint=Vector((0.0, -1.0, 0.0)),
            ))
            tl_pts = [
                (bx + lp * 0.006, by - 0.004, bz - 0.004),
                (bx + lp * 0.018, by - 0.010, bz - 0.026),
                (bx + lp * 0.028, by - 0.004, bz - 0.052),
            ]
            bow_parts.append(_build_ribbon_strip(
                f"Aqua_HairBow_{side_name}_T{int(lp>0)}", tl_pts,
                [0.007, 0.011, 0.012], mats["sky_bow"],
                segs=10, n_w=4, thickness=0.003, out_hint=Vector((0.0, -1.0, 0.0)), notch_tip=True,
            ))
        bm_k = bmesh.new()
        bmesh.ops.create_uvsphere(bm_k, u_segments=12, v_segments=8, radius=1.0,
                                  matrix=Matrix.Translation((bx, by - 0.008, bz)) @ Matrix.Diagonal((0.011, 0.011, 0.012, 1.0)))
        bow_parts.append(_make_mesh_obj(f"Aqua_HairBow_{side_name}_K", bm_k, mats["sky_bow"], smooth=True))
        for bp in bow_parts:
            _add_outline(bp, out_navy, 0.0014)
            groups["head"].append(bp)

        # Plush curved Whale-Fin Ear (thicker cetacean flipper curving gracefully downward & back!)
        bm_fin = bmesh.new()
        n_s = 18
        r_n = 16
        rings = []
        for i in range(n_s + 1):
            t = i / n_s
            ex = sx * (0.145 + 0.140 * t)
            ey = -0.012 + 0.068 * (t ** 1.35)
            ez = 0.728 - 0.036 * t - 0.052 * (t ** 1.8)
            chord = 0.048 * (0.90 + 0.35 * math.sin(t * math.pi)) * (1.0 - 0.72 * (t ** 1.7))
            thick = 0.021 * (1.0 - 0.68 * t)
            ring = []
            for j in range(r_n):
                a = j * math.tau / r_n
                dy = math.cos(a) * chord
                dz = math.sin(a) * thick
                ring.append(bm_fin.verts.new((ex, ey + dy, ez + dz)))
            rings.append(ring)
        for i in range(n_s):
            for j in range(r_n):
                jn = (j + 1) % r_n
                verts = (rings[i][j], rings[i][jn], rings[i + 1][jn], rings[i + 1][j]) if sx > 0 else (rings[i][jn], rings[i][j], rings[i + 1][j], rings[i + 1][jn])
                bm_fin.faces.new(verts).smooth = True
        bmesh.ops.contextual_create(bm_fin, geom=rings[-1])
        bmesh.ops.contextual_create(bm_fin, geom=rings[0])
        fin = _make_mesh_obj(f"Aqua_FinEar_{side_name}", bm_fin, mats["tail_solid"], smooth=True)
        _add_outline(fin, out_navy, 0.0018)
        groups[f"ear_{side_name}"].append(fin)

        # Continuous scalloped white inner feather-frill ribbon curving flush underneath the fin!
        def _ear_frill(u: float, v: float, sx=sx) -> Vector:
            t = 0.06 + 0.86 * u
            fx = sx * (0.145 + 0.140 * t)
            fy = -0.016 + 0.066 * (t ** 1.35)
            fz = 0.720 - 0.036 * t - 0.052 * (t ** 1.8) - 0.006
            scallop = 0.007 * abs(math.sin(u * math.pi * 6.0))
            depth = (0.022 + scallop) * (1.0 - 0.45 * t) * v
            wave_y = math.sin(u * math.pi * 12.0) * 0.005 * v
            return Vector((fx, fy + wave_y - 0.010 * v, fz - depth))

        ef = _build_pleated_lace_strip(f"Aqua_FinEarFrill_{side_name}", _ear_frill, 36, 4, mats["white"], closed=False, thickness=0.0028)
        _add_outline(ef, out_white, 0.0013)
        groups[f"ear_{side_name}"].append(ef)

    return groups


def _build_body_and_outfit(
    mats: dict[str, bpy.types.Material],
    out_navy: bpy.types.Material,
    out_white: bpy.types.Material,
    out_skin: bpy.types.Material,
) -> dict[str, list[bpy.types.Object]]:
    """Build chibi torso, maid bodice, jewel collar bow, puffed sleeves, hands, apron, skirt, waist bow, legs & shoes."""
    g: dict[str, list[bpy.types.Object]] = {
        "torso": [], "arm_L": [], "arm_R": [], "hand_L": [], "hand_R": [],
        "skirt": [], "bow_back": [], "leg_L": [], "leg_R": [], "foot_L": [], "foot_R": [],
    }

    # 1. Tiny cute neck (z=0.495..0.545)
    bm_nk = bmesh.new()
    bmesh.ops.create_cone(bm_nk, cap_ends=True, cap_tris=False, segments=20,
                          radius1=0.044, radius2=0.036, depth=0.055,
                          matrix=Matrix.Translation((0.0, 0.0, 0.518)))
    nk = _make_mesh_obj("Aqua_Neck", bm_nk, mats["skin"], smooth=True)
    _add_outline(nk, out_skin, 0.0018)
    g["torso"].append(nk)

    # 2. Fitted Navy Maid Bodice (z=0.382..0.502)
    bm_bd = bmesh.new()
    segs, rings_n = 28, 12
    profile = [
        (0.380, 0.072, 0.058),
        (0.400, 0.070, 0.056),
        (0.430, 0.078, 0.064),
        (0.465, 0.088, 0.069),
        (0.490, 0.086, 0.066),
        (0.505, 0.056, 0.048),
    ]
    rings = []
    for iz, (z, rx, ry) in enumerate(profile):
        ring = []
        for j in range(segs):
            a = j * math.tau / segs
            ring.append(bm_bd.verts.new((rx * math.cos(a), ry * math.sin(a), z)))
        rings.append(ring)
    for iz in range(len(rings) - 1):
        for j in range(segs):
            jn = (j + 1) % segs
            bm_bd.faces.new((rings[iz][j], rings[iz][jn], rings[iz + 1][jn], rings[iz + 1][j])).smooth = True
    bmesh.ops.contextual_create(bm_bd, geom=rings[0])
    bmesh.ops.contextual_create(bm_bd, geom=rings[-1])
    bd = _make_mesh_obj("Aqua_Bodice", bm_bd, mats["navy"], smooth=True)
    _add_outline(bd, out_navy, 0.0024)
    g["torso"].append(bd)

    # White pleated apron bib & collar lapels
    bm_bib = bmesh.new()
    bmesh.ops.create_cube(bm_bib, size=1.0,
                          matrix=Matrix.Translation((0.0, -0.063, 0.448)) @ Matrix.Diagonal((0.082, 0.022, 0.100, 1.0)))
    bmesh.ops.bevel(bm_bib, geom=bm_bib.edges[:], offset=0.008, segments=3, affect="EDGES")
    bib = _make_mesh_obj("Aqua_Apron_Bib", bm_bib, mats["white"], smooth=True)
    _add_outline(bib, out_white, 0.0018)
    g["torso"].append(bib)

    # Tiny white collar scallops framing neck
    bm_col = bmesh.new()
    for i in range(12):
        a = (i / 12) * math.tau
        if math.sin(a) < -0.65:
            continue
        m = Matrix.Translation((0.062 * math.cos(a), 0.056 * math.sin(a) - 0.006, 0.497))
        m = m @ Matrix.Diagonal((0.020, 0.018, 0.011, 1.0))
        bmesh.ops.create_uvsphere(bm_col, u_segments=10, v_segments=8, radius=1.0, matrix=m)
    col = _make_mesh_obj("Aqua_Collar_Lace", bm_col, mats["white"], smooth=True)
    _add_outline(col, out_white, 0.0016)
    g["torso"].append(col)

    # Double-breasted tiny gold buttons on bodice bib
    bm_btn = bmesh.new()
    for sx in (-0.024, 0.024):
        for bz in (0.415, 0.442):
            m = Matrix.Translation((sx, -0.075, bz)) @ Matrix.Diagonal((0.0065, 0.0045, 0.0065, 1.0))
            bmesh.ops.create_uvsphere(bm_btn, u_segments=10, v_segments=8, radius=1.0, matrix=m)
    # Gold bezel around collar sapphire jewel
    m_bz = Matrix.Translation((0.0, -0.080, 0.484)) @ Matrix.Diagonal((0.016, 0.007, 0.016, 1.0))
    bmesh.ops.create_uvsphere(bm_btn, u_segments=16, v_segments=10, radius=1.0, matrix=m_bz)
    btn = _make_mesh_obj("Aqua_Gold_Buttons_Bezel", bm_btn, mats["gold"], smooth=True)
    g["torso"].append(btn)

    # Collar navy ribbon bow + glowing sapphire jewel
    bm_cb = bmesh.new()
    for lp in (-1.0, 1.0):
        m = Matrix.Translation((lp * 0.028, -0.074, 0.482)) @ Euler((0.0, lp * math.radians(-12), 0.0)).to_matrix().to_4x4()
        m = m @ Matrix.Diagonal((0.027, 0.011, 0.018, 1.0))
        bmesh.ops.create_uvsphere(bm_cb, u_segments=14, v_segments=10, radius=1.0, matrix=m)
        mt = Matrix.Translation((lp * 0.017, -0.074, 0.456)) @ Euler((0.0, lp * math.radians(18), 0.0)).to_matrix().to_4x4()
        mt = mt @ Matrix.Diagonal((0.011, 0.006, 0.026, 1.0))
        bmesh.ops.create_uvsphere(bm_cb, u_segments=10, v_segments=8, radius=1.0, matrix=mt)
    cb = _make_mesh_obj("Aqua_Collar_Ribbon", bm_cb, mats["navy"], smooth=True)
    _add_outline(cb, out_navy, 0.0018)
    g["torso"].append(cb)

    bm_jw = bmesh.new()
    m_jw = Matrix.Translation((0.0, -0.084, 0.484)) @ Matrix.Diagonal((0.0115, 0.0065, 0.0115, 1.0))
    bmesh.ops.create_uvsphere(bm_jw, u_segments=16, v_segments=10, radius=1.0, matrix=m_jw)
    jw = _make_mesh_obj("Aqua_Collar_Jewel", bm_jw, mats["jewel"], smooth=True)
    g["torso"].append(jw)

    # 3. Cute Puffed Maid Sleeves, White Ruffled Cuffs, & Soft Chibi Hands (gentle A-pose!)
    for side_name, sx in (("L", 1.0), ("R", -1.0)):
        # Puffy short+3/4 maid sleeve angling OUTWARD (-sx * 32 deg!) so cuffs & cute chibi hands show clearly!
        s_rot = Euler((math.radians(-6), -sx * math.radians(32), 0.0)).to_matrix().to_4x4()
        s_base = Matrix.Translation((sx * 0.098, -0.006, 0.452)) @ s_rot
        bm_sl = bmesh.new()
        m_puff = s_base @ Matrix.Diagonal((0.044, 0.044, 0.056, 1.0))
        bmesh.ops.create_uvsphere(bm_sl, u_segments=20, v_segments=14, radius=1.0, matrix=m_puff)
        # Forearm sleeve flaring slightly toward wrist
        m_fore = s_base @ Matrix.Translation((0.0, 0.0, -0.068))
        bmesh.ops.create_cone(bm_sl, cap_ends=True, cap_tris=False, segments=20,
                              radius1=0.040, radius2=0.030, depth=0.075, matrix=m_fore)
        sl = _make_mesh_obj(f"Aqua_Sleeve_{side_name}", bm_sl, mats["navy"], smooth=True)
        _add_outline(sl, out_navy, 0.0022)
        g[f"arm_{side_name}"].append(sl)

        # Gold wrist trim band
        bm_gr = bmesh.new()
        bmesh.ops.create_cone(bm_gr, cap_ends=False, segments=20, radius1=0.041, radius2=0.040, depth=0.010,
                              matrix=s_base @ Matrix.Translation((0.0, 0.0, -0.100)))
        gr = _make_mesh_obj(f"Aqua_SleeveGold_{side_name}", bm_gr, mats["gold"], smooth=True)
        g[f"arm_{side_name}"].append(gr)

        # Continuous pleated white lace wrist cuff (zero bubble beads!)
        def _cuff_lace(u: float, v: float, sb=s_base) -> Vector:
            a = u * math.tau
            pleat = math.sin(u * math.pi * 20.0)
            scallop = 0.005 * abs(math.sin(u * math.pi * 10.0))
            rad = 0.036 + v * (0.011 + scallop + 0.004 * pleat)
            z_off = -0.105 - v * (0.022 + 0.003 * scallop)
            return sb @ Vector((rad * math.cos(a), rad * math.sin(a), z_off))

        cf = _build_pleated_lace_strip(f"Aqua_Cuff_{side_name}", _cuff_lace, 48, 4, mats["white"], closed=True, thickness=0.0024)
        _add_outline(cf, out_white, 0.0013)
        g[f"arm_{side_name}"].append(cf)

        # Adorable rounded chibi hand + thumb peeking gracefully from lace cuff
        bm_hd = bmesh.new()
        h_base = s_base @ Matrix.Translation((0.0, 0.0, -0.140))
        bmesh.ops.create_uvsphere(bm_hd, u_segments=16, v_segments=12, radius=1.0,
                                  matrix=h_base @ Matrix.Diagonal((0.025, 0.021, 0.029, 1.0)))
        # Cute little thumb pointing slightly inward/forward
        mt = h_base @ Matrix.Translation((-sx * 0.021, -0.008, 0.008)) @ Euler((0.0, -sx * math.radians(38), 0.0)).to_matrix().to_4x4()
        bmesh.ops.create_uvsphere(bm_hd, u_segments=10, v_segments=8, radius=1.0,
                                  matrix=mt @ Matrix.Diagonal((0.010, 0.009, 0.017, 1.0)))
        hd = _make_mesh_obj(f"Aqua_Hand_{side_name}", bm_hd, mats["skin"], smooth=True)
        _add_outline(hd, out_skin, 0.0018)
        g[f"hand_{side_name}"].append(hd)

    # 4. Seamless Closed 16-pleat Bell-shaped Navy Maid Skirt with Ornate Gold Embroidery & Clean Tail Arch!
    bm_sk = bmesh.new()
    uv_sk = _make_uv_layer(bm_sk)
    u_n, v_n = 64, 16
    rings = []
    for iv in range(v_n + 1):
        tv = iv / v_n  # 0 = hem, 1 = waist
        ring = []
        for iu in range(u_n):
            tu = iu / u_n
            # ang = 0 is FRONT (-Y), ang = pi is BACK (+Y)
            ang = (tu - 0.5) * math.tau
            sx_dir = math.sin(ang)
            sy_dir = -math.cos(ang)
            # Soft rounded 16 pleats fading cleanly on rear arch
            rear_fac = max(0.0, (sy_dir - 0.30) / 0.70) ** 1.6
            pleat = 0.011 * (1.0 - tv) * math.cos(ang * 16.0) * (1.0 - 0.65 * rear_fac)
            flare = (1.0 - tv) ** 0.78
            rx = 0.078 + 0.148 * flare + pleat
            ry = 0.064 + 0.132 * flare + pleat * 0.85
            # Graceful smooth arch lifting over rear tail-root (ZERO jagged spikes!)
            hem_z = 0.198 + 0.082 * rear_fac
            z = hem_z * (1.0 - tv) + 0.398 * tv
            ry_push = 0.022 * rear_fac * (1.0 - tv * 0.65)
            ring.append(bm_sk.verts.new((rx * sx_dir, ry * sy_dir + ry_push, z)))
        rings.append(ring)

    for iv in range(v_n):
        tv0, tv1 = iv / v_n, (iv + 1) / v_n
        for iu in range(u_n):
            iun = (iu + 1) % u_n
            tu0 = iu / u_n
            tu1 = (iu + 1) / u_n
            f = bm_sk.faces.new((rings[iv][iu], rings[iv][iun], rings[iv + 1][iun], rings[iv + 1][iu]))
            f.smooth = True
            for lp, uv in zip(f.loops, ((tu0, tv0), (tu1, tv0), (tu1, tv1), (tu0, tv1))):
                lp[uv_sk].uv = uv
    bmesh.ops.recalc_face_normals(bm_sk, faces=bm_sk.faces[:])
    bmesh.ops.solidify(bm_sk, geom=bm_sk.faces[:], thickness=0.005)
    sk = _make_mesh_obj("Aqua_Skirt", bm_sk, mats["skirt_trim"], smooth=True)
    _add_outline(sk, out_navy, 0.0022)
    g["skirt"].append(sk)

    # Continuous pleated white ruffled petticoat under skirt hem (parted gracefully around tail!)
    def _petticoat_lace(u: float, v: float) -> Vector:
        # Cover front + sides arc [-112 deg, +112 deg], cleanly clearing rear whale tail!
        ang = (u - 0.5) * 2.0 * math.radians(112.0)
        sx_dir = math.sin(ang)
        sy_dir = -math.cos(ang)
        pleat = math.sin(u * math.pi * 40.0)
        scallop = 0.007 * abs(math.sin(u * math.pi * 20.0))
        rx = 0.194 + v * (0.028 + 0.007 * pleat)
        ry = 0.168 + v * (0.026 + 0.007 * pleat)
        rear_lift = 0.044 * max(0.0, (sy_dir - 0.15) / 0.65) ** 1.5
        z = 0.208 - v * (0.040 + scallop) + rear_lift
        return Vector((rx * sx_dir, ry * sy_dir, z))

    pt = _build_pleated_lace_strip("Aqua_Petticoat", _petticoat_lace, 84, 4, mats["white"], closed=False, thickness=0.0028)
    _add_outline(pt, out_white, 0.0013)
    g["skirt"].append(pt)

    # Soft lavender-blue inner skirt lining disk tucked neatly under waist
    bm_lin = bmesh.new()
    bmesh.ops.create_cone(bm_lin, cap_ends=True, segments=28, radius1=0.165, radius2=0.072, depth=0.17,
                          matrix=Matrix.Translation((0.0, -0.015, 0.295)))
    lin = _make_mesh_obj("Aqua_Skirt_Lining", bm_lin, mats["lavender"], smooth=True)
    g["skirt"].append(lin)

    # 5. Rounded White Front Apron Panel with Crisp Spouting Whale Emblem + Lace Edge!
    bm_ap = bmesh.new()
    uv_ap = _make_uv_layer(bm_ap)
    au_n, av_n = 24, 14
    ag = []
    for iv in range(av_n + 1):
        tv = iv / av_n  # 0 bottom, 1 waist
        row = []
        for iu in range(au_n + 1):
            tu = iu / au_n
            # Wrap front arc [-52 deg, +52 deg] slightly proud of skirt pleats
            half_arc = math.radians(50.0) * (0.72 + 0.28 * math.sin((1.0 - tv * 0.45) * math.pi * 0.72))
            ang = (tu - 0.5) * 2.0 * half_arc
            flare = (1.0 - tv) ** 0.78
            rx = 0.088 + 0.156 * flare
            ry = 0.078 + 0.145 * flare
            # Rounded apron lower edge curve!
            round_lift = 0.036 * ((tu - 0.5) * 2.0) ** 2 * (1.0 - tv)
            z = (0.214 + round_lift) * (1.0 - tv) + 0.398 * tv
            row.append(bm_ap.verts.new((rx * math.sin(ang), -ry * math.cos(ang), z)))
        ag.append(row)
    for iv in range(av_n):
        for iu in range(au_n):
            f = bm_ap.faces.new((ag[iv][iu], ag[iv][iu + 1], ag[iv + 1][iu + 1], ag[iv + 1][iu]))
            f.smooth = True
            for lp, uv in zip(f.loops, ((iu / au_n, iv / av_n), ((iu + 1) / au_n, iv / av_n),
                                        ((iu + 1) / au_n, (iv + 1) / av_n), (iu / au_n, (iv + 1) / av_n))):
                lp[uv_ap].uv = uv
    bmesh.ops.solidify(bm_ap, geom=bm_ap.faces[:], thickness=0.004)
    ap = _make_mesh_obj("Aqua_Apron_Whale", bm_ap, mats["apron_whale"], smooth=True)
    _add_outline(ap, out_white, 0.0020)
    g["skirt"].append(ap)

    # Continuous pleated scalloped white lace trim framing lower rounded apron rim!
    def _apron_lace(u: float, v: float) -> Vector:
        ang = (u - 0.5) * 2.0 * math.radians(50.0)
        pleat = math.sin(u * math.pi * 28.0)
        scallop = 0.006 * abs(math.sin(u * math.pi * 14.0))
        rx = 0.236 + v * (0.012 + 0.004 * pleat)
        ry = 0.216 + v * (0.012 + 0.004 * pleat)
        round_lift = 0.036 * ((u - 0.5) * 2.0) ** 2
        z = 0.216 + round_lift - v * (0.020 + scallop)
        return Vector((rx * math.sin(ang), -ry * math.cos(ang), z))

    al = _build_pleated_lace_strip("Aqua_Apron_Lace", _apron_lace, 64, 4, mats["white"], closed=False, thickness=0.0024)
    _add_outline(al, out_white, 0.0013)
    g["skirt"].append(al)

    # 6. Sculpted Folded White Satin Waist Bow + Ribbons conforming OUTSIDE skirt (ZERO clipping!)
    def _skirt_outer_pt(ang_from_back: float, z: float, offset: float = 0.022) -> tuple[float, float, float]:
        """Exact skirt outer surface + safety clearance offset so bow ribbons NEVER clip skirt!"""
        # Rear arch lifts hem to ~0.280; waist is at 0.398
        ang = math.pi - ang_from_back
        sx_dir = math.sin(ang)
        sy_dir = -math.cos(ang)
        rear_fac = max(0.0, (sy_dir - 0.30) / 0.70) ** 1.6
        hem_z = 0.198 + 0.082 * rear_fac
        tv = max(0.0, min(1.0, (z - hem_z) / (0.398 - hem_z)))
        flare = (1.0 - tv) ** 0.78
        rx = 0.078 + 0.148 * flare + offset
        ry = 0.064 + 0.132 * flare + 0.022 * rear_fac * (1.0 - tv * 0.65) + offset
        return (rx * sx_dir, ry * sy_dir, z)

    bow_objs = []
    wy_k, wz_k = 0.098, 0.394
    for lp in (-1.0, 1.0):
        # Curved folded upper+lower satin bow loop sweeping gracefully behind waist
        loop_pts = [
            (lp * 0.014, wy_k + 0.018, wz_k + 0.004),
            (lp * 0.058, wy_k + 0.044, wz_k + 0.042),
            (lp * 0.108, wy_k + 0.052, wz_k + 0.010),
            (lp * 0.072, wy_k + 0.042, wz_k - 0.024),
            (lp * 0.014, wy_k + 0.018, wz_k - 0.004),
        ]
        bow_objs.append(_build_ribbon_strip(
            f"Aqua_WaistBow_Loop_{int(lp>0)}", loop_pts,
            [0.012, 0.030, 0.034, 0.026, 0.012], mats["white"],
            segs=18, n_w=6, thickness=0.005, out_hint=Vector((0.0, 1.0, 0.25)).normalized(),
        ))
        # Draped trailing ribbon hugging exact outer skirt bell curvature with +2.4cm clearance!
        tail_pts = [
            (lp * 0.016, wy_k + 0.018, wz_k - 0.006),
            _skirt_outer_pt(lp * math.radians(18.0), 0.362, offset=0.026),
            _skirt_outer_pt(lp * math.radians(26.0), 0.312, offset=0.028),
            _skirt_outer_pt(lp * math.radians(32.0), 0.256, offset=0.032),
        ]
        bow_objs.append(_build_ribbon_strip(
            f"Aqua_WaistBow_Tail_{int(lp>0)}", tail_pts,
            [0.012, 0.022, 0.027, 0.030], mats["white"],
            segs=16, n_w=6, thickness=0.004, out_hint=Vector((lp * 0.3, 1.0, 0.3)).normalized(), notch_tip=True,
        ))
    # Sculpted rounded central satin bow knot
    bm_kn = bmesh.new()
    bmesh.ops.create_uvsphere(bm_kn, u_segments=16, v_segments=12, radius=1.0,
                              matrix=Matrix.Translation((0.0, wy_k + 0.018, wz_k + 0.002)) @ Matrix.Diagonal((0.024, 0.020, 0.022, 1.0)))
    bow_objs.append(_make_mesh_obj("Aqua_WaistBow_Knot", bm_kn, mats["white"], smooth=True))
    for bo in bow_objs:
        _add_outline(bo, out_white, 0.0015)
        g["bow_back"].append(bo)

    # 7. Plump Chibi Legs, Frilled White Socks, & Glossy Navy Mary Jane Shoes (grounded z = 0.000!)
    for side_name, sx in (("L", 1.0), ("R", -1.0)):
        lx = sx * 0.064
        # Upper/lower plump thigh+calf skin
        bm_lg = bmesh.new()
        bmesh.ops.create_cone(bm_lg, cap_ends=True, segments=22, radius1=0.040, radius2=0.048, depth=0.220,
                              matrix=Matrix.Translation((lx, -0.006, 0.220)))
        lg = _make_mesh_obj(f"Aqua_Leg_{side_name}", bm_lg, mats["skin"], smooth=True)
        _add_outline(lg, out_skin, 0.0018)
        g[f"leg_{side_name}"].append(lg)

        # White sock shaft + continuous pleated scalloped cuff (zero bubble beads!)
        bm_sks = bmesh.new()
        bmesh.ops.create_cone(bm_sks, cap_ends=True, segments=24, radius1=0.036, radius2=0.042, depth=0.092,
                              matrix=Matrix.Translation((lx, -0.006, 0.090)))
        sks = _make_mesh_obj(f"Aqua_Sock_{side_name}", bm_sks, mats["white"], smooth=True)
        _add_outline(sks, out_white, 0.0014)
        g[f"leg_{side_name}"].append(sks)

        def _sock_lace(u: float, v: float, cx=lx) -> Vector:
            a = u * math.tau
            pleat = math.sin(u * math.pi * 24.0)
            scallop = 0.005 * abs(math.sin(u * math.pi * 12.0))
            rad = 0.041 + v * (0.011 + 0.004 * pleat)
            z = 0.128 + v * (0.016 + scallop)
            return Vector((cx + rad * math.cos(a), -0.006 + rad * math.sin(a), z))

        skc = _build_pleated_lace_strip(f"Aqua_SockCuff_{side_name}", _sock_lace, 48, 4, mats["white"], closed=True, thickness=0.0024)
        _add_outline(skc, out_white, 0.0012)
        g[f"leg_{side_name}"].append(skc)

        # Chunky smooth rounded navy Mary Jane shoe with slight toe-out (~10 deg), bottom at EXACT z = 0.000!
        toe_rot = Euler((0.0, 0.0, sx * math.radians(10.0))).to_matrix().to_4x4()
        shoe_m = Matrix.Translation((lx, -0.024, 0.0)) @ toe_rot
        bm_sh = bmesh.new()
        m_up = shoe_m @ Matrix.Translation((0.0, 0.0, 0.028)) @ Matrix.Diagonal((0.044, 0.068, 0.032, 1.0))
        bmesh.ops.create_uvsphere(bm_sh, u_segments=26, v_segments=18, radius=1.0, matrix=m_up)
        # Flatten bottom cleanly into thick platform sole (no stacked double-bun seam!)
        for v in bm_sh.verts:
            if v.co.z < 0.012:
                v.co.z = 0.0
            else:
                v.co.z = (v.co.z - 0.012) * 1.18 + 0.006
        # Instep Mary Jane strap
        m_str = shoe_m @ Matrix.Translation((0.0, -0.006, 0.048)) @ Matrix.Diagonal((0.044, 0.012, 0.011, 1.0))
        bmesh.ops.create_uvsphere(bm_sh, u_segments=16, v_segments=8, radius=1.0, matrix=m_str)
        sh = _make_mesh_obj(f"Aqua_Shoe_{side_name}", bm_sh, mats["shoe"], smooth=True)
        _add_outline(sh, out_navy, 0.0020)
        g[f"foot_{side_name}"].append(sh)

        # Tiny gleaming gold shoe buckle on outer strap
        bm_bk = bmesh.new()
        m_bk = shoe_m @ Matrix.Translation((sx * 0.040, -0.010, 0.052)) @ Matrix.Diagonal((0.006, 0.012, 0.010, 1.0))
        bmesh.ops.create_uvsphere(bm_bk, u_segments=12, v_segments=8, radius=1.0, matrix=m_bk)
        bk = _make_mesh_obj(f"Aqua_ShoeBuckle_{side_name}", bm_bk, mats["gold"], smooth=True)
        g[f"foot_{side_name}"].append(bk)

    return g


def _build_whale_tail(mat_tail: bpy.types.Material, out_navy: bpy.types.Material) -> tuple[bpy.types.Object, dict]:
    """Build HERO seamless cetacean pelvis-to-fluke whale tail with silky C2-continuous J-arc.

    - Single cubic Bezier spine curves smoothly from broad pelvis root down onto floor and gently
      into rounded horizontal bilobed flukes (ZERO 90-degree kink, ZERO boxy flat end slab!).
    - Monotonic axial fluke parameterization guarantees ZERO self-intersection/fold/flip.
    - Exact floor contact cushion: tailMinZ = 0.000m, zero dorsal fin.
    """
    bm = bmesh.new()
    uv_layer = _make_uv_layer(bm)

    # Single smooth C2-continuous J-curve spine from pelvis (0.03, 0.34) -> floor arc -> fluke base (0.36, 0.030)
    spine_ctrl = [
        Vector((0.0, 0.030, 0.340)),
        Vector((0.0, 0.145, 0.255)),
        Vector((0.0, 0.185, 0.030)),
        Vector((0.0, 0.295, 0.028)),
        Vector((0.0, 0.365, 0.028)),
    ]

    n_ax = 42
    n_rad = 52
    ts = np.linspace(0.0, 1.0, n_ax)
    centers = [_eval_bezier(spine_ctrl, float(t)) for t in ts]

    def _fluke_half_width(t: float) -> float:
        """Broad muscular peduncle tapering softly, then flaring into plump rounded horizontal flukes."""
        if t < 0.56:
            u = t / 0.56
            return 0.086 - 0.022 * (u * u * (3.0 - 2.0 * u))
        u = (t - 0.56) / 0.44
        # Smooth bell-shaped whale fluke lateral span peaking at ~0.180m (total span 0.360m = 1.125 heads!)
        flare = math.sin(min(1.0, u * 1.15) * math.pi * 0.5) ** 1.05
        round_tip = 1.0 - 0.35 * max(0.0, (u - 0.78) / 0.22) ** 1.8
        return 0.064 + 0.118 * flare * round_tip

    def _fluke_half_height(t: float) -> float:
        """Thick muscular pelvis root smoothly tapering into sleek soft-feathered horizontal fluke."""
        if t < 0.58:
            u = t / 0.58
            return 0.072 - 0.034 * (u * u * (3.0 - 2.0 * u))
        u = (t - 0.58) / 0.42
        # Soft feather taper smoothly to 0.0005m edge — ZERO blunt vertical rear slab/seam line!
        return 0.038 * math.sqrt(max(0.0002, 1.0 - 0.999 * (u ** 1.45)))

    rings = []
    dorsal_check: list[float] = []
    ventral_check: list[float] = []

    for i in range(n_ax):
        t = float(ts[i])
        c = centers[i]
        c_prev = centers[max(0, i - 1)]
        c_next = centers[min(n_ax - 1, i + 1)]
        tang = (c_next - c_prev)
        tlen = math.hypot(tang.y, tang.z) + 1e-12
        ty, tz = tang.y / tlen, tang.z / tlen
        # Smooth sagittal dorsal normal (always strictly +Z component!)
        ny, nz = -tz, ty
        if nz < 0.0:
            ny, nz = -ny, -nz

        hw = _fluke_half_width(t)
        hh = _fluke_half_height(t)
        fluke_u = max(0.0, (t - 0.56) / 0.44)
        fb = fluke_u * fluke_u * (3.0 - 2.0 * fluke_u)

        ring = []
        for j in range(n_rad):
            u_norm = j / n_rad
            theta = u_norm * math.tau
            lat = math.sin(theta)       # -1 (right) .. 0 (midline) .. +1 (left)
            dor = -math.cos(theta)      # -1 (ventral) .. +1 (dorsal)
            a_lat = abs(lat)

            # Rounded horizontal bilobed whale-fluke planform (crisp shallow curved central notch!)
            lobe_reach = fb * (0.088 * math.sin(min(1.0, a_lat * 1.18) * math.pi * 0.65) ** 1.2)
            notch_pull = -fb * (0.068 * math.exp(-((a_lat / 0.30) ** 2))) * (fluke_u ** 0.85)
            px = hw * lat
            py = c.y + ny * (hh * dor) + lobe_reach + notch_pull

            # Smooth lens profile rounding cleanly to thin soft wingtip margins (no flat box edge!)
            lat_round = math.sqrt(max(0.02, 1.0 - 0.96 * (a_lat ** 2.10))) if fb > 0.01 else 1.0
            local_h = hh * (1.0 - fb + fb * lat_round)
            # Gentle twin belly cushion on lobes + delicate lifted outer tips!
            pad = fb * 0.008 * math.exp(-(((a_lat - 0.42) / 0.28) ** 2)) * max(0.0, -dor) * (1.0 - 0.5 * fluke_u)
            tip_lift = fb * 0.038 * (a_lat ** 1.70) * (fluke_u ** 0.85)
            pz = c.z + nz * (local_h * dor) - pad + tip_lift

            v = bm.verts.new((px, py, pz))
            ring.append(v)
            if j == n_rad // 2:
                dorsal_check.append(float(pz))
            elif j == 0:
                ventral_check.append(float(pz))
        rings.append(ring)

    # Shift lowest ground-contact belly stations to EXACT z = 0.000m (zero hovering gap!)
    min_belly_z = min(v.co.z for r in rings[int(n_ax * 0.45):] for v in r)
    for i, r in enumerate(rings):
        if i < int(n_ax * 0.28):
            continue
        w = min(1.0, (i - n_ax * 0.28) / (n_ax * 0.20))
        for v in r:
            shifted = v.co.z - min_belly_z * w
            v.co.z = max(0.0, shifted)

    # Rebuild dorsal/ventral checks after exact ground seating
    dorsal_check = [r[n_rad // 2].co.z for r in rings]
    ventral_check = [r[0].co.z for r in rings]

    for i in range(n_ax - 1):
        v0 = i / (n_ax - 1)
        v1 = (i + 1) / (n_ax - 1)
        for j in range(n_rad):
            jn = (j + 1) % n_rad
            u0 = j / n_rad
            u1 = (j + 1) / n_rad
            f = bm.faces.new((rings[i][j], rings[i + 1][j], rings[i + 1][jn], rings[i][jn]))
            f.smooth = True
            for lp, uv in zip(f.loops, ((u0, v0), (u0, v1), (u1, v1), (u1, v0))):
                lp[uv_layer].uv = uv

    # Close root cap (hidden in pelvis) & zip trailing fluke edge smoothly
    r0 = rings[0]
    c0 = bm.verts.new(sum((v.co for v in r0), Vector()) / len(r0))
    for j in range(n_rad):
        jn = (j + 1) % n_rad
        f = bm.faces.new((r0[j], r0[jn], c0))
        f.smooth = True
        for lp in f.loops:
            lp[uv_layer].uv = (0.5, 0.0)

    rl = rings[-1]
    half = n_rad // 2
    for k in range(half):
        va = rl[k]
        vb = rl[(k + 1) % n_rad]
        vc = rl[(n_rad - 1 - k) % n_rad]
        vd = rl[(n_rad - k) % n_rad]
        if va != vd and vb != vc:
            f = bm.faces.new((va, vd, vc, vb))
            f.smooth = True
            for lp in f.loops:
                lp[uv_layer].uv = (0.5, 1.0)
        elif va == vd and vb != vc:
            f = bm.faces.new((va, vc, vb))
            f.smooth = True
            for lp in f.loops:
                lp[uv_layer].uv = (0.5, 1.0)

    bmesh.ops.recalc_face_normals(bm, faces=bm.faces[:])
    tail_obj = _make_mesh_obj("Aqua_WhaleTail", bm, mat_tail, smooth=True)
    _add_outline(tail_obj, out_navy, 0.0022)

    all_pts = np.array([v.co[:] for v in tail_obj.data.vertices])
    d_zs = np.array(dorsal_check)
    v_zs = np.array(ventral_check)
    dorsal_above_ventral = bool(np.all(d_zs >= v_zs - 1e-4))
    stats = {
        "tailLengthMeters": float(all_pts[:, 1].max() - all_pts[:, 1].min()),
        "flukeWidthMeters": float(all_pts[:, 0].max() - all_pts[:, 0].min()),
        "tailMinZ": float(all_pts[:, 2].min()),
        "tailMaxZ": float(all_pts[:, 2].max()),
        "rootWidthMeters": float(2.0 * _fluke_half_width(0.0)),
        "rootHeightMeters": float(2.0 * _fluke_half_height(0.0)),
        "dorsalStrictlyAboveVentral": dorsal_above_ventral,
    }
    return tail_obj, stats


# ---------------------------------------------------------------------------
# Armature & Skin Weights
# ---------------------------------------------------------------------------

def _build_armature(spec: dict) -> bpy.types.Object:
    arm_data = bpy.data.armatures.new(spec["armatureName"])
    arm_obj = bpy.data.objects.new(spec["armatureName"], arm_data)
    _link_obj(arm_obj)
    bpy.context.view_layer.objects.active = arm_obj
    bpy.ops.object.mode_set(mode="EDIT")
    eb = arm_data.edit_bones

    coords: dict[str, tuple[tuple[float, float, float], tuple[float, float, float]]] = {
        "Hips": ((0.0, 0.00, 0.365), (0.0, 0.00, 0.415)),
        "Spine": ((0.0, 0.00, 0.415), (0.0, 0.00, 0.455)),
        "Chest": ((0.0, 0.00, 0.455), (0.0, 0.00, 0.500)),
        "Neck": ((0.0, 0.00, 0.500), (0.0, 0.00, 0.540)),
        "Head": ((0.0, 0.00, 0.540), (0.0, 0.00, 0.850)),
        "Eye_L": ((0.068, -0.105, 0.648), (0.068, -0.145, 0.648)),
        "Eye_R": ((-0.068, -0.105, 0.648), (-0.068, -0.145, 0.648)),
        "Shoulder_L": ((0.032, 0.0, 0.478), (0.088, 0.0, 0.470)),
        "UpperArm_L": ((0.088, 0.0, 0.470), (0.148, -0.006, 0.405)),
        "LowerArm_L": ((0.148, -0.006, 0.405), (0.200, -0.012, 0.342)),
        "Hand_L": ((0.200, -0.012, 0.342), (0.230, -0.016, 0.304)),
        "Shoulder_R": ((-0.032, 0.0, 0.478), (-0.088, 0.0, 0.470)),
        "UpperArm_R": ((-0.088, 0.0, 0.470), (-0.148, -0.006, 0.405)),
        "LowerArm_R": ((-0.148, -0.006, 0.405), (-0.200, -0.012, 0.342)),
        "Hand_R": ((-0.200, -0.012, 0.342), (-0.230, -0.016, 0.304)),
        "UpperLeg_L": ((0.064, -0.004, 0.345), (0.064, -0.004, 0.195)),
        "LowerLeg_L": ((0.064, -0.004, 0.195), (0.064, -0.006, 0.055)),
        "Foot_L": ((0.064, -0.006, 0.055), (0.072, -0.050, 0.012)),
        "Toes_L": ((0.072, -0.050, 0.012), (0.078, -0.090, 0.010)),
        "UpperLeg_R": ((-0.064, -0.004, 0.345), (-0.064, -0.004, 0.195)),
        "LowerLeg_R": ((-0.064, -0.004, 0.195), (-0.064, -0.006, 0.055)),
        "Foot_R": ((-0.064, -0.006, 0.055), (-0.072, -0.050, 0.012)),
        "Toes_R": ((-0.072, -0.050, 0.012), (-0.078, -0.090, 0.010)),
        # 7-bone whale tail + twin fluke control bones
        "Tail_01": ((0.0, 0.030, 0.340), (0.0, 0.088, 0.286)),
        "Tail_02": ((0.0, 0.088, 0.286), (0.0, 0.148, 0.214)),
        "Tail_03": ((0.0, 0.148, 0.214), (0.0, 0.205, 0.132)),
        "Tail_04": ((0.0, 0.205, 0.132), (0.0, 0.262, 0.070)),
        "Tail_05": ((0.0, 0.262, 0.070), (0.0, 0.320, 0.038)),
        "Tail_06": ((0.0, 0.320, 0.038), (0.0, 0.376, 0.028)),
        "Tail_07": ((0.0, 0.376, 0.028), (0.0, 0.432, 0.025)),
        "Tail_Fluke_L": ((0.030, 0.362, 0.028), (0.175, 0.415, 0.042)),
        "Tail_Fluke_R": ((-0.030, 0.362, 0.028), (-0.175, 0.415, 0.042)),
        # Secondary physics bones
        "FinEar_L": ((0.148, -0.008, 0.728), (0.280, 0.052, 0.672)),
        "FinEar_R": ((-0.148, -0.008, 0.728), (-0.280, 0.052, 0.672)),
        "Hair_L": ((0.148, -0.048, 0.700), (0.165, -0.030, 0.455)),
        "Hair_R": ((-0.148, -0.048, 0.700), (-0.165, -0.030, 0.455)),
        "Hair_Back": ((0.0, 0.140, 0.700), (0.0, 0.230, 0.375)),
        "Skirt_F": ((0.0, -0.068, 0.388), (0.0, -0.190, 0.205)),
        "Skirt_B": ((0.0, 0.065, 0.388), (0.0, 0.180, 0.275)),
        "Skirt_L": ((0.080, 0.0, 0.388), (0.215, 0.0, 0.205)),
        "Skirt_R": ((-0.080, 0.0, 0.388), (-0.215, 0.0, 0.205)),
    }

    for section in ("humanoid", "whaleTail", "secondary"):
        for binfo in spec["bones"][section]:
            name = binfo["name"]
            parent_name = binfo["parent"]
            head, tail = coords[name]
            bone = eb.new(name)
            bone.head = Vector(head)
            bone.tail = Vector(tail)
            if parent_name is not None:
                bone.parent = eb[parent_name]
                bone.use_connect = False

    bpy.ops.object.mode_set(mode="OBJECT")
    return arm_obj


def _bind_rigid(obj: bpy.types.Object, arm_obj: bpy.types.Object, bone_name: str) -> None:
    obj.parent = arm_obj
    vg = obj.vertex_groups.get(bone_name) or obj.vertex_groups.new(name=bone_name)
    vg.add(list(range(len(obj.data.vertices))), 1.0, "REPLACE")
    mod = obj.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = arm_obj


def _bind_whale_tail(tail_obj: bpy.types.Object, arm_obj: bpy.types.Object) -> None:
    """Smooth continuous axial skin weights across Tail_01..Tail_07 + Tail_Fluke_L/R."""
    tail_obj.parent = arm_obj
    bnames = [f"Tail_0{i}" for i in range(1, 8)] + ["Tail_Fluke_L", "Tail_Fluke_R"]
    vgs = {n: tail_obj.vertex_groups.new(name=n) for n in bnames}
    stations_y = [0.030, 0.095, 0.160, 0.225, 0.285, 0.340, 0.405]

    for v in tail_obj.data.vertices:
        y = v.co.y
        x = v.co.x
        # Gaussian-smooth axial blend along Tail_01..Tail_07
        ws = [math.exp(-((y - sy) / 0.068) ** 2) for sy in stations_y]
        # Fluke outer lobe lateral blend
        fluke_fac = max(0.0, min(1.0, (y - 0.335) / 0.075)) * max(0.0, min(1.0, (abs(x) - 0.035) / 0.075))
        tot = sum(ws) + 1e-12
        for i, w in enumerate(ws):
            nw = (w / tot) * (1.0 - fluke_fac * 0.72)
            if nw > 1e-3:
                vgs[f"Tail_0{i + 1}"].add([v.index], nw, "REPLACE")
        if fluke_fac > 1e-3:
            side = "Tail_Fluke_L" if x >= 0.0 else "Tail_Fluke_R"
            vgs[side].add([v.index], fluke_fac * 0.72, "REPLACE")

    mod = tail_obj.modifiers.new(name="Armature", type="ARMATURE")
    mod.object = arm_obj


# ---------------------------------------------------------------------------
# 56 BlendShapes (52 ARKit + 4 AI Care Custom)
# ---------------------------------------------------------------------------

def _build_shape_keys(head_obj: bpy.types.Object, eye_parts: dict[str, bpy.types.Object], spec: dict) -> list[str]:
    """Attach Basis + all 56 shape keys on head, eyes, lashes, brows, and mouth meshes."""
    all_keys = list(spec["blendShapes"]["arkit52"]) + list(spec["blendShapes"]["aiCareCustom"])

    # Ensure Basis exists on all facial meshes
    targets = [head_obj] + [eye_parts[k] for k in ("eye_L", "eye_R", "lash_L", "lash_R", "brow_L", "brow_R", "mouth", "mouth_line")]
    for obj in targets:
        if obj.data.shape_keys is None:
            obj.shape_key_add(name="Basis", from_mix=False)

    # Create all 56 keys on head mesh with realistic cute chibi deltas
    for key in all_keys:
        kb = head_obj.shape_key_add(name=key, from_mix=False)
        for i, v in enumerate(head_obj.data.vertices):
            co = v.co
            dx, dy, dz = 0.0, 0.0, 0.0
            in_front = co.y < -0.04
            cheek_l = math.exp(-(((co.x - 0.095) / 0.046) ** 2 + ((co.z - 0.588) / 0.036) ** 2)) if in_front else 0.0
            cheek_r = math.exp(-(((co.x + 0.095) / 0.046) ** 2 + ((co.z - 0.588) / 0.036) ** 2)) if in_front else 0.0
            jaw_fac = max(0.0, min(1.0, (0.615 - co.z) / 0.085)) * (1.0 if in_front else 0.25)

            if key in ("cheekPuff", "Cheek_Puff_Chew"):
                mag = 0.012 if key == "cheekPuff" else 0.015
                w = cheek_l + cheek_r
                dx += (0.014 if co.x >= 0 else -0.014) * w * (mag / 0.012)
                dy -= mag * w
            elif key == "jawOpen":
                dz -= 0.016 * jaw_fac
            elif key == "Mouth_Gulp_Open":
                dz -= 0.024 * jaw_fac
                dy -= 0.008 * jaw_fac
            elif key == "jawForward":
                dy -= 0.010 * jaw_fac
            elif key == "jawLeft":
                dx += 0.009 * jaw_fac
            elif key == "jawRight":
                dx -= 0.009 * jaw_fac
            elif key == "cheekSquintLeft":
                dz += 0.007 * cheek_l
            elif key == "cheekSquintRight":
                dz += 0.007 * cheek_r
            elif key == "Eye_Peek_Curious":
                dz += 0.004 * max(0.0, min(1.0, (co.z - 0.64) / 0.09)) * (1.0 if in_front else 0.0)
            elif key == "Eye_Happy_Arc":
                dz += 0.008 * (cheek_l + cheek_r)
            elif key.startswith("mouthSmile"):
                side = cheek_l if "Left" in key else cheek_r
                dz += 0.005 * side
            elif key.startswith("mouthFrown"):
                side = cheek_l if "Left" in key else cheek_r
                dz -= 0.004 * side
            kb.data[i].co = Vector((co.x + dx, co.y + dy, co.z + dz))

    # Expressive visible deltas on lashes, brows, eyes & mouth!
    def _add_key_fn(obj: bpy.types.Object, key: str, fn) -> None:
        kb = obj.shape_key_add(name=key, from_mix=False)
        for i, v in enumerate(obj.data.vertices):
            kb.data[i].co = fn(v.co.copy())

    for side_name, sx in (("L", 1.0), ("R", -1.0)):
        blink_k = "eyeBlinkLeft" if side_name == "L" else "eyeBlinkRight"
        wide_k = "eyeWideLeft" if side_name == "L" else "eyeWideRight"
        squint_k = "eyeSquintLeft" if side_name == "L" else "eyeSquintRight"

        eye_o = eye_parts[f"eye_{side_name}"]
        lash_o = eye_parts[f"lash_{side_name}"]
        brow_o = eye_parts[f"brow_{side_name}"]
        ez = 0.648

        _add_key_fn(eye_o, blink_k, lambda c, ez=ez: Vector((c.x, c.y + 0.008, ez + (c.z - ez) * 0.04)))
        _add_key_fn(lash_o, blink_k, lambda c, ez=ez: Vector((c.x, c.y, ez - 0.005 - (c.z - ez) * 0.15)))
        _add_key_fn(eye_o, "Eye_Happy_Arc", lambda c, ez=ez: Vector((c.x, c.y + 0.012, ez + (c.z - ez) * 0.02)))
        _add_key_fn(lash_o, "Eye_Happy_Arc", lambda c, ez=ez: Vector((c.x, c.y - 0.002, c.z - 0.010)))
        _add_key_fn(eye_o, wide_k, lambda c, ez=ez: Vector((c.x, c.y, ez + (c.z - ez) * 1.12)))
        _add_key_fn(eye_o, "Eye_Peek_Curious", lambda c, ez=ez: Vector((c.x, c.y, ez + (c.z - ez) * 1.15 + 0.004)))
        _add_key_fn(lash_o, "Eye_Peek_Curious", lambda c: Vector((c.x, c.y, c.z + 0.009)))
        _add_key_fn(brow_o, "Eye_Peek_Curious", lambda c: Vector((c.x, c.y, c.z + 0.016)))
        _add_key_fn(brow_o, "browInnerUp", lambda c: Vector((c.x, c.y, c.z + 0.012)))
        _add_key_fn(brow_o, "browDownLeft" if side_name == "L" else "browDownRight",
                    lambda c: Vector((c.x, c.y, c.z - 0.011)))
        _add_key_fn(eye_o, squint_k, lambda c, ez=ez: Vector((c.x, c.y, ez + (c.z - ez) * 0.65)))

    # Mouth expressive keys (`jawOpen`, `Mouth_Gulp_Open`, `mouthPucker`, `Cheek_Puff_Chew`)
    m_o = eye_parts["mouth"]
    ml_o = eye_parts["mouth_line"]
    mz = 0.588
    _add_key_fn(m_o, "jawOpen", lambda c: Vector((c.x * 1.15, c.y - 0.002, mz + (c.z - mz) * 2.1 - 0.008)))
    _add_key_fn(m_o, "Mouth_Gulp_Open", lambda c: Vector((c.x * 1.38, c.y - 0.004, mz + (c.z - mz) * 2.8 - 0.012)))
    _add_key_fn(m_o, "mouthPucker", lambda c: Vector((c.x * 0.55, c.y - 0.003, c.z)))
    _add_key_fn(m_o, "Cheek_Puff_Chew", lambda c: Vector((c.x * 0.62, c.y - 0.002, mz + (c.z - mz) * 0.35)))
    _add_key_fn(ml_o, "Mouth_Gulp_Open", lambda c: Vector((c.x * 1.25, c.y - 0.003, c.z + 0.008)))
    _add_key_fn(ml_o, "Cheek_Puff_Chew", lambda c: Vector((c.x * 0.72, c.y - 0.002, c.z)))

    # CRITICAL: Guarantee all non-Basis shape keys start strictly at 0.0 (Basis neutral sweet smile!)
    for obj in targets:
        if obj.data.shape_keys:
            for kb in obj.data.shape_keys.key_blocks:
                if kb.name != "Basis":
                    kb.value = 0.0
            obj.active_shape_key_index = 0

    return all_keys


# ---------------------------------------------------------------------------
# Build Entrypoint & QA
# ---------------------------------------------------------------------------

def build_chibi_v1(out_blend: Path) -> dict:
    _clear_scene()
    spec = json.loads(SPEC_PATH.read_text(encoding="utf-8"))
    tex = texlib.generate_all_textures()

    # Graded anime ink outlines (matching q_contour.py aesthetic!)
    out_navy = _make_outline_mat("Outline_Navy", "#14204E")
    out_skin = _make_outline_mat("Outline_Skin", "#6E423A")
    out_white = _make_outline_mat("Outline_White", "#7C92C8")

    mats = {
        "skin": _make_npr_material("Mat_Skin", base_hex="#FFEAE0", shadow_tint_hex="#F2BEB4",
                                   image=tex["face"], rim_hex="#FFF4EE", rim_strength=0.14, cel_cut=0.34),
        "eye_iris": _make_npr_material("Mat_EyeIris", image=tex["eye_iris"], unlit=True),
        "lash": _make_npr_material("Mat_Lash", base_hex="#131C48", unlit=True),
        "brow": _make_npr_material("Mat_Brow", base_hex="#233E8C", unlit=True),
        "mouth_pink": _make_npr_material("Mat_Mouth", base_hex="#E06878", unlit=True),
        "mouth_line": _make_npr_material("Mat_MouthLine", base_hex="#8E3B42", unlit=True),
        "hair": _make_npr_material("Mat_Hair", base_hex="#2A72E8", shadow_tint_hex="#92B2EC",
                                   image=tex["hair"], rim_hex="#A4EEFF", rim_strength=0.30, cel_cut=0.40),
        "navy": _make_npr_material("Mat_NavyOutfit", base_hex="#1F2E63", shadow_tint_hex="#8F9DC7",
                                   rim_hex="#7BA8FF", rim_strength=0.18, cel_cut=0.38),
        "white": _make_npr_material("Mat_WhiteTrim", base_hex="#F5F8FF", shadow_tint_hex="#C0CEF0",
                                    rim_hex="#FFFFFF", rim_strength=0.16, cel_cut=0.35),
        "lavender": _make_npr_material("Mat_LavenderLining", base_hex="#C6C9F4", shadow_tint_hex="#9EA3DE",
                                       rim_strength=0.08),
        "gold": _make_npr_material("Mat_GoldTrim", base_hex="#F3CA5E", shadow_tint_hex="#C69838",
                                   metallic=0.75, roughness=0.26, rim_hex="#FFF2B8", rim_strength=0.35),
        "sky_bow": _make_npr_material("Mat_SkyBow", base_hex="#3FA8FF", shadow_tint_hex="#8ABFF5",
                                      rim_hex="#C8F0FF", rim_strength=0.25),
        "jewel": _make_npr_material("Mat_SapphireJewel", base_hex="#28A4FF", unlit=True),
        "shoe": _make_npr_material("Mat_MaryJane", base_hex="#1A2450", shadow_tint_hex="#7D88B8",
                                   roughness=0.24, rim_hex="#A2C4FF", rim_strength=0.34, cel_cut=0.44),
        "apron_whale": _make_npr_material("Mat_ApronWhale", image=tex["apron_whale"],
                                          shadow_tint_hex="#C9D8F5", rim_hex="#FFFFFF", rim_strength=0.12),
        "skirt_trim": _make_npr_material("Mat_SkirtTrim", image=tex["skirt_trim"],
                                         shadow_tint_hex="#96A4CC", rim_hex="#7AA6FF", rim_strength=0.16),
        "tail": _make_npr_material("Mat_WhaleTail", image=tex["tail"],
                                   shadow_tint_hex="#A0B8E8", rim_hex="#9AE2FF", rim_strength=0.28, cel_cut=0.38),
        "tail_solid": _make_npr_material("Mat_FinEar", base_hex="#2044A6", shadow_tint_hex="#8FA4DC",
                                         rim_hex="#8CE0FF", rim_strength=0.28),
    }

    head_obj = _build_chibi_head(mats["skin"])
    eye_parts = _build_eyes_and_brows(mats)
    hair_objs = _build_hair(mats, out_navy)
    head_acc = _build_headband_and_ears(mats, out_navy, out_white)
    body = _build_body_and_outfit(mats, out_navy, out_white, mats["skin"] and out_skin)
    tail_obj, tail_stats = _build_whale_tail(mats["tail"], out_navy)

    arm_obj = _build_armature(spec)

    # Bind meshes cleanly to rig bones
    _bind_rigid(head_obj, arm_obj, "Head")
    _bind_rigid(eye_parts["eye_L"], arm_obj, "Eye_L")
    _bind_rigid(eye_parts["eye_R"], arm_obj, "Eye_R")
    for k in ("lash_L", "lash_R", "brow_L", "brow_R", "mouth", "mouth_line"):
        _bind_rigid(eye_parts[k], arm_obj, "Head")
    for ho in hair_objs:
        if "Back" in ho.name:
            _bind_rigid(ho, arm_obj, "Hair_Back")
        elif "_Side_L" in ho.name:
            _bind_rigid(ho, arm_obj, "Hair_L")
        elif "_Side_R" in ho.name:
            _bind_rigid(ho, arm_obj, "Hair_R")
        else:
            _bind_rigid(ho, arm_obj, "Head")
    for o in head_acc["head"]:
        _bind_rigid(o, arm_obj, "Head")
    for o in head_acc["ear_L"]:
        _bind_rigid(o, arm_obj, "FinEar_L")
    for o in head_acc["ear_R"]:
        _bind_rigid(o, arm_obj, "FinEar_R")
    for o in body["torso"]:
        _bind_rigid(o, arm_obj, "Chest")
    for o in body["arm_L"]:
        _bind_rigid(o, arm_obj, "UpperArm_L")
    for o in body["arm_R"]:
        _bind_rigid(o, arm_obj, "UpperArm_R")
    for o in body["hand_L"]:
        _bind_rigid(o, arm_obj, "Hand_L")
    for o in body["hand_R"]:
        _bind_rigid(o, arm_obj, "Hand_R")
    for o in body["skirt"]:
        _bind_rigid(o, arm_obj, "Hips")
    for o in body["bow_back"]:
        _bind_rigid(o, arm_obj, "Hips")
    for o in body["leg_L"]:
        _bind_rigid(o, arm_obj, "LowerLeg_L")
    for o in body["leg_R"]:
        _bind_rigid(o, arm_obj, "LowerLeg_R")
    for o in body["foot_L"]:
        _bind_rigid(o, arm_obj, "Foot_L")
    for o in body["foot_R"]:
        _bind_rigid(o, arm_obj, "Foot_R")

    _bind_whale_tail(tail_obj, arm_obj)

    shape_keys = _build_shape_keys(head_obj, eye_parts, spec)

    # Lighting rig & studio setup for clean anime cel rendering inside Blender
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.view_settings.exposure = 0.0

    world = bpy.data.worlds.new("StudioWorld")
    scene.world = world
    world.use_nodes = True
    bg = world.node_tree.nodes.get("Background")
    if bg is not None:
        bg.inputs["Color"].default_value = (0.94, 0.96, 1.0, 1.0)
        bg.inputs["Strength"].default_value = 0.55

    # Soft front-3/4 key sun light so cel shadow crescent reads cleanly
    sun_data = bpy.data.lights.new("KeySun", type="SUN")
    sun_data.energy = 2.6
    sun_data.color = (1.0, 0.985, 0.96)
    sun_obj = bpy.data.objects.new("KeySun", sun_data)
    sun_obj.rotation_euler = (math.radians(52), math.radians(10), math.radians(-26))
    _link_obj(sun_obj, "Studio")

    # Gentle cool fill light from opposite side
    fill_data = bpy.data.lights.new("CoolFill", type="AREA")
    fill_data.energy = 25.0
    fill_data.size = 1.6
    fill_data.color = (0.85, 0.92, 1.0)
    fill_obj = bpy.data.objects.new("CoolFill", fill_data)
    fill_obj.location = Vector((-1.4, -1.2, 1.2))
    fill_obj.rotation_euler = (Vector((0.0, 0.0, 0.45)) - fill_obj.location).to_track_quat("-Z", "Y").to_euler()
    _link_obj(fill_obj, "Studio")

    # QA Metrics
    mesh_objs = [o for o in bpy.data.objects if o.type == "MESH"]
    total_verts = sum(len(o.data.vertices) for o in mesh_objs)
    total_polys = sum(len(o.data.polygons) for o in mesh_objs)
    body_h_objs = [o for o in mesh_objs if o.name in ("Aqua_Head", "Aqua_Shoe_L", "Aqua_Shoe_R")]
    zs_h = [v.co.z for o in body_h_objs for v in o.data.vertices]
    head_zs = [v.co.z for v in head_obj.data.vertices]
    head_h = max(head_zs) - min(head_zs)
    total_h = max(zs_h) - min(zs_h)

    metrics = {
        "blenderVersion": bpy.app.version_string,
        "meshCount": len(mesh_objs),
        "totalVertices": total_verts,
        "totalPolygons": total_polys,
        "boneCount": len(arm_obj.data.bones),
        "shapeKeyCount": len(shape_keys),
        "packedImageCount": sum(1 for im in bpy.data.images if im.packed_file is not None),
        "totalHeightMetersExclHeadbandAhoge": round(total_h, 4),
        "headHeightMeters": round(head_h, 4),
        "headCountRatio": round(total_h / max(1e-6, head_h), 3),
        "tailStats": {k: (round(v, 4) if isinstance(v, float) else v) for k, v in tail_stats.items()},
        "tailLengthHeads": round(tail_stats["tailLengthMeters"] / max(1e-6, head_h), 3),
        "flukeWidthHeads": round(tail_stats["flukeWidthMeters"] / max(1e-6, head_h), 3),
    }

    out_blend.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.file.pack_all()
    bpy.ops.wm.save_as_mainfile(filepath=str(out_blend.resolve()))
    print("CHIBI_V1_METRICS:", json.dumps(metrics, ensure_ascii=False))
    return metrics


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[1:]
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-blend", type=Path, default=DEFAULT_BLEND_OUT)
    return parser.parse_args(argv)


if __name__ == "__main__":
    args = _parse_args()
    build_chibi_v1(args.out_blend)
