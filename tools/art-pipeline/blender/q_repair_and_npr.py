import json
import math
import subprocess
import sys
from pathlib import Path

import bpy
from mathutils import Euler, Vector
from mathutils.bvhtree import BVHTree

REPO_ROOT = Path(__file__).resolve().parents[3]
SRC_BLEND = REPO_ROOT / ".local" / "source-assets" / "blender" / "Aqua_Q版.blend"
OUT_DIR = REPO_ROOT / ".local" / "sprite-build" / "q"
MASTER_BLEND = OUT_DIR / "aqua_q_master.blend"
RAW_DIR = OUT_DIR / "raw1024"
KEY_DIR = Vector((0.38, -0.78, 0.50)).normalized()

OVERLAY_MATS = {
    "N00_000_00_EyeIris_00_EYE", "N00_000_00_EyeHighlight_00_EYE",
    "N00_000_00_FaceEyelash_00_FACE", "N00_000_00_FaceEyeline_00_FACE",
    "N00_000_00_FaceBrow_00_FACE", "N00_000_00_FaceMouth_00_FACE",
}

POST_PY = r'''
import json
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFilter

out_dir = Path(r"{OUT_DIR}")
raw_dir, fin_dir = out_dir / "raw1024", out_dir / "views512"
fin_dir.mkdir(parents=True, exist_ok=True)

def add_graded_contour(im: Image.Image) -> Image.Image:
    im = im.convert("RGBA")
    w, h = im.size
    px, a = im.load(), im.getchannel("A")
    rpx = ImageChops.subtract(a.filter(ImageFilter.MaxFilter(5)), a).load()
    out = Image.new("RGBA", (w, h), (0, 0, 0, 0))
    opx = out.load()
    for y in range(1, h - 1):
        for x in range(1, w - 1):
            ra = rpx[x, y]
            if ra < 16:
                continue
            ba, brgb = 0, (18, 26, 62)
            for dy in (-2, -1, 0, 1, 2):
                for dx in (-2, -1, 0, 1, 2):
                    pr, pg, pb, pa = px[min(w - 1, max(0, x + dx)), min(h - 1, max(0, y + dy))]
                    if pa > ba:
                        ba, brgb = pa, (pr, pg, pb)
            r, g, b = brgb
            ink = ((118, 72, 58) if (r > 195 and (r - b) > 22 and g > 135)
                   else ((104, 118, 174) if (min(r, g, b) > 158 and (max(r, g, b) - min(r, g, b)) < 68) else (18, 26, 64)))
            opx[x, y] = (*ink, min(235, ra))
    return Image.alpha_composite(out, im)

def save_512(src: str, dst: str, contour: bool = True) -> Image.Image:
    im = Image.open(raw_dir / src).convert("RGBA")
    sm = (add_graded_contour(im) if contour else im).resize((512, 512), Image.Resampling.LANCZOS)
    sm.save(fin_dir / dst)
    return sm

def tile_sheet(rows, titles, dst):
    cw, ch = 512, 512
    sheet = Image.new("RGBA", (cw * len(rows[0]), ch * len(rows) + 32), (248, 250, 255, 255))
    draw = ImageDraw.Draw(sheet)
    for r_i, row in enumerate(rows):
        for c_i, im in enumerate(row):
            bg = Image.new("RGBA", (cw, ch), (248, 250, 255, 255))
            bg.alpha_composite(im)
            sheet.paste(bg, (c_i * cw, r_i * ch + 32))
            draw.text((c_i * cw + 12, r_i * ch + 8), titles[r_i][c_i], fill=(24, 34, 72, 255))
    sheet.convert("RGB").save(out_dir / dst)

keys = ("front", "three_quarter", "side", "back", "face")
bef = {k: save_512(f"before_{k}.png", f"before_{k}.png", False) for k in keys}
aft = {k: save_512(f"after_{k}.png", f"after_{k}.png", True) for k in keys}
tile_sheet([[bef[k] for k in keys], [aft[k] for k in keys]], [[f"BEFORE {k}" for k in keys], [f"AFTER {k}" for k in keys]], "gate0_compare.png")

f_dir, f_base, f_ov = (Image.open(raw_dir / f"face_neutral_{m}.png").convert("RGBA") for m in ("direct", "base", "overlay"))
d512, c512 = f_dir.resize((512, 512), Image.Resampling.LANCZOS), Image.alpha_composite(f_base, f_ov).resize((512, 512), Image.Resampling.LANCZOS)
dp, cp = d512.load(), c512.load()
diffs = [(abs(dp[x, y][0] - cp[x, y][0]) + abs(dp[x, y][1] - cp[x, y][1]) + abs(dp[x, y][2] - cp[x, y][2])) / 3.0
         for y in range(120, 420) for x in range(130, 382) if dp[x, y][3] > 16]
mae_255 = sum(diffs) / max(1, len(diffs))
mae_norm = mae_255 / 255.0

comp_of = lambda p: Image.alpha_composite(f_base, Image.open(raw_dir / p).convert("RGBA")).resize((512, 512), Image.Resampling.LANCZOS)
c_eye, c_mth = comp_of("face_eye_close_overlay.png"), comp_of("face_mth_gaze_overlay.png")
d_mth = Image.open(raw_dir / "face_mth_gaze_direct.png").convert("RGBA").resize((512, 512), Image.Resampling.LANCZOS)
diff_vis = ImageChops.difference(d512.convert("RGB"), c512.convert("RGB")).point(lambda p: min(255, p * 8)).convert("RGBA")
tile_sheet([[d512, f_base.resize((512, 512), Image.Resampling.LANCZOS), f_ov.resize((512, 512), Image.Resampling.LANCZOS), c512],
            [diff_vis, c_eye, c_mth, d_mth]],
           [["Direct Neutral", "Base (No Overlay)", "Overlay (Holdout)", f"Composited (MAE={mae_255:.3f}/255)"],
            ["Diff x8", "Comp Fcl_EYE_Close", "Comp Fcl_MTH_A+Gaze", "Direct Fcl_MTH_A+Gaze"]], "gate0_face_check.png")

p_sit, p_walk = save_512("pose_sit.png", "pose_sit.png", True), save_512("pose_walk.png", "pose_walk.png", True)
ps = json.loads((out_dir / "pose_sanity.json").read_text(encoding="utf-8"))
ps["face_overlay_mae_255"], ps["face_overlay_mae_norm"] = round(mae_255, 4), round(mae_norm, 6)
(out_dir / "pose_sanity.json").write_text(json.dumps(ps, indent=2), encoding="utf-8")
tile_sheet([[p_sit, p_walk]], [[f"Sit (gap={ps['sit_max_ornament_skirt_gap_m']}m)", f"Walk (gap={ps['walk_max_ornament_skirt_gap_m']}m) | {ps['verdict']}"]], "pose_sanity.png")
print(f"POST_OK face_mae_255={mae_255:.4f} face_mae_norm={mae_norm:.6f} pose={ps['verdict']}")
'''


def mat_category(name: str) -> str:
    if name in OVERLAY_MATS:
        return "overlay"
    if name == "N00_000_00_EyeWhite_00_EYE":
        return "eyewhite"
    if any(k in name for k in ("Face_00_SKIN", "Body_00_SKIN", "warm shoulder skin")):
        return "skin"
    if name in ("N00_000_00_HairBack_00_HAIR", "N00_000_Hair_00_HAIR_09"):
        return "hair_deep"
    if "HAIR_" in name and name not in ("N00_000_Hair_00_HAIR_03", "N00_000_Hair_00_HAIR_04"):
        return "hair"
    if name in ("N00_000_Hair_00_HAIR_03", "Q Front | ivory organza", "Q Front | fold shadow",
                "N00_002_03_Tops_01_CLOTH_02", "N00_002_03_Tops_01_CLOTH_04",
                "N00_008_01_Shoes_01_CLOTH_02") or "Petticoat" in name or "Pale lilac" in name:
        return "white"
    if name == "N00_002_03_Tops_01_CLOTH_01":
        return "top_apron"
    if "gem" in name or "gold" in name.lower() or "Trim" in name:
        return "gold_gem"
    if "caudal" in name or "Cerulean" in name or "Fold shadow" in name or "Satin cut-edge" in name:
        return "satin_blue"
    return "ear_fin" if "CatEar" in name else "navy"


def repair_face_images():
    """Remove faint under-eye horizontal bar in _09.png and boost warm cheek blush in _04.png."""
    img09 = bpy.data.images.get("_09.png")
    if img09:
        w, h = img09.size
        px = list(img09.pixels[:])
        for y in range(int(h * 0.45), int(h * 0.542)):
            for x in range(int(w * 0.26), int(w * 0.74)):
                px[(y * w + x) * 4 + 3] = 0.0
        img09.pixels.foreach_set(px)
        img09.pack()
    img04 = bpy.data.images.get("_04.png")
    if img04:
        w, h = img04.size
        px = list(img04.pixels[:])
        for cx, cy in ((0.31, 0.35), (0.69, 0.35)):
            rx, ry = 0.09, 0.065
            for y in range(max(0, int((cy - ry) * h)), min(h, int((cy + ry) * h))):
                dy = (y / h - cy) / ry
                for x in range(max(0, int((cx - rx) * w)), min(w, int((cx + rx) * w))):
                    d2 = ((x / w - cx) / rx) ** 2 + dy * dy
                    if d2 < 1.0:
                        fall, i = (1.0 - d2) ** 1.8 * 0.24, (y * w + x) * 4
                        px[i], px[i + 1], px[i + 2] = min(1.0, px[i] + 0.05 * fall), max(0.0, px[i + 1] - 0.20 * fall), max(0.0, px[i + 2] - 0.14 * fall)
        img04.pixels.foreach_set(px)
        img04.pack()


def add_mzk_gn_modifiers(mzk):
    """Add non-destructive Geometry Nodes modifiers for rear bow cleanup and headband side volume."""
    def new_tree(name):
        t = bpy.data.node_groups.new(name, "GeometryNodeTree")
        t.interface.new_socket("Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
        t.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
        return t, t.nodes.new("NodeGroupInput"), t.nodes.new("NodeGroupOutput")
    def msel(t, mn):
        n = t.nodes.new("GeometryNodeMaterialSelection")
        n.inputs["Material"].default_value = bpy.data.materials[mn]
        return n.outputs["Selection"]
    def bmath(t, op, a, b):
        n = t.nodes.new("FunctionNodeBooleanMath"); n.operation = op; t.links.new(a, n.inputs[0]); t.links.new(b, n.inputs[1]); return n.outputs["Boolean"]
    ng, ni, no = new_tree("Q cleanup redundant rear dress and bow")
    ndel, nsep = ng.nodes.new("GeometryNodeDeleteGeometry"), ng.nodes.new("ShaderNodeSeparateXYZ")
    ndel.domain = "FACE"
    ng.links.new(ng.nodes.new("GeometryNodeInputPosition").outputs["Position"], nsep.inputs["Vector"])
    cy, cz = ng.nodes.new("FunctionNodeCompare"), ng.nodes.new("FunctionNodeCompare")
    cy.operation, cy.inputs["B"].default_value, cz.operation, cz.inputs["B"].default_value = "GREATER_THAN", 0.050, "LESS_THAN", 0.525
    ng.links.new(nsep.outputs["Y"], cy.inputs["A"]); ng.links.new(nsep.outputs["Z"], cz.inputs["A"])
    or_back = None
    for mn in ("N00_002_03_Tops_01_CLOTH_01", "N00_002_03_Tops_01_CLOTH_02", "N00_002_03_Tops_01_CLOTH_04", "N00_010_01_Onepiece_00_CLOTH_01"):
        or_back = msel(ng, mn) if or_back is None else bmath(ng, "OR", or_back, msel(ng, mn))
    sel = bmath(ng, "OR", msel(ng, "N00_002_03_Tops_01_CLOTH_03"), bmath(ng, "AND", or_back, bmath(ng, "AND", cy.outputs["Result"], cz.outputs["Result"])))
    ng.links.new(ni.outputs["Geometry"], ndel.inputs["Geometry"]); ng.links.new(sel, ndel.inputs["Selection"]); ng.links.new(ndel.outputs["Geometry"], no.inputs["Geometry"])
    mzk.modifiers.new("Q cleanup redundant rear dress and bow", "NODES").node_group = ng
    hg, hi, ho = new_tree("Q headband side volume")
    ext = hg.nodes.new("GeometryNodeExtrudeMesh")
    ext.mode, ext.inputs["Offset Scale"].default_value, ext.inputs["Individual"].default_value = "FACES", 0.005, False
    hg.links.new(hi.outputs["Geometry"], ext.inputs["Mesh"]); hg.links.new(msel(hg, "N00_000_Hair_00_HAIR_03"), ext.inputs["Selection"]); hg.links.new(ext.outputs["Mesh"], ho.inputs["Geometry"])
    mzk.modifiers.new("Q headband side volume", "NODES").node_group = hg


def repair_geometry():
    """Fix tail-bow clipping, shoulder poke-through, headband volume, ear-fin root, apron drape, and bows."""
    arm = bpy.data.objects["Prefab rig | 171 ordered original bind matrices"]
    mzk = bpy.data.objects["Mzkagami | Original full body, with native vertex IDs"]
    tail = bpy.data.objects["Aqua Q reference caudal skin"]
    skirt = bpy.data.objects["Pleated navy overskirt • rear caudal opening"]

    old_dress = bpy.data.objects.get("Original dress under reference-fit Q skirt")
    if old_dress:
        old_dress.hide_viewport = old_dress.hide_render = True
    add_mzk_gn_modifiers(mzk)

    prev_pos = arm.data.pose_position
    arm.data.pose_position = "REST"
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    bvh_tail, bvh_skirt = BVHTree.FromObject(tail, deps), BVHTree.FromObject(skirt, deps)

    for bname in ("Ivory bow center wrap", "Ivory rear satin bow loop", "Ivory rear satin bow loop.001"):
        obj = bpy.data.objects[bname]
        if "J_Bip_C_Hips" not in obj.vertex_groups:
            obj.vertex_groups.new(name="J_Bip_C_Hips").add(list(range(len(obj.data.vertices))), 1.0, "REPLACE")
        if not any(m.type == "ARMATURE" for m in obj.modifiers):
            obj.modifiers.new("Q hips bind", "ARMATURE").object = arm
        for v in obj.data.vertices:
            v.co.y -= 0.032
            v.co.z += 0.036
        obj.data.update()

    for sname in ("Ivory rear ribbon swallowtail", "Ivory rear ribbon swallowtail.001"):
        obj, sgn = bpy.data.objects[sname], (-1.0 if ".001" not in sname else 1.0)
        for v in obj.data.vertices:
            v.co.y -= 0.024
            v.co.z += 0.028
            w = obj.matrix_world @ v.co
            loc, norm, _, _ = bvh_tail.find_nearest(w)
            if loc is not None and norm is not None and (w - loc).dot(norm) < 0.015:
                v.co = obj.matrix_world.inverted() @ (w + norm * (0.015 - (w - loc).dot(norm)) + Vector((sgn * 0.008, 0.004, 0.006)))
        obj.data.update()

    for side, sgn in (("L", -1.0), ("R", 1.0)):
        br = bpy.data.objects[f"Q front | open shoulder fitted skin bridge {side}"]
        for v in br.data.vertices:
            co = v.co
            t = max(max(0.0, min(1.0, (0.672 - co.z) / 0.026)) * 0.9, max(0.0, min(1.0, (abs(co.x) - 0.134) / 0.018)) * 0.75)
            if t > 0.0:
                v.co = co.lerp(Vector((sgn * 0.114, 0.016, max(co.z, 0.658))), 0.32 * t)
        br.data.update()

    me = mzk.data
    basis, slots, vmats = me.shape_keys.key_blocks["Basis"].data, [ms.material.name for ms in mzk.material_slots], {}
    for p in me.polygons:
        for vi in p.vertices:
            vmats.setdefault(vi, set()).add(slots[p.material_index])

    for vi, mats in vmats.items():
        co = basis[vi].co
        before = co.copy()
        if mats == {"N00_000_00_Body_00_SKIN"} and 0.56 <= co.z <= 0.68 and abs(co.x) > 0.088:
            co.x, co.y = co.x * 0.90, 0.012 + (co.y - 0.012) * 0.88
        elif mats <= {"N00_000_Hair_00_HAIR_03", "N00_000_Hair_00_HAIR_04"}:
            co.y = -0.036 + (co.y + 0.036) * 2.55
            if "N00_000_Hair_00_HAIR_04" in mats and co.z > 0.985 and abs(co.x) < 0.055:
                co.y += 0.008
            if "N00_000_Hair_00_HAIR_03" in mats:
                co.z = min(co.z, 1.084)
        elif mats == {"N00_000_00_HairBack_00_HAIR"} and co.z > 0.985 and abs(co.x) < 0.055 and co.y < 0.0:
            co.y += 0.008
        elif any("CatEar" in m for m in mats):
            ax = abs(co.x)
            co.y = -0.018 + (co.y + 0.018) * 0.66
            if ax < 0.172:
                tr = min(1.0, (0.172 - ax) / 0.072)
                co.y, co.z = -0.018 + (co.y + 0.018) * (1.0 - 0.45 * tr), 0.846 + (co.z - 0.846) * (1.0 - 0.30 * tr)
            co.y += 0.48 * max(0.0, ax - 0.110)
            if any(m.endswith(("03", "04")) for m in mats):
                co.z -= 0.014 * max(0.0, ax - 0.115)
        elif mats == {"N00_002_03_Tops_01_CLOTH_01"} and co.y < -0.085 and 0.25 <= co.z <= 0.49:
            w = mzk.matrix_world @ co
            loc, _, _, _ = bvh_skirt.find_nearest(Vector((w.x * 0.9, -0.18, w.z)))
            if loc is not None and w.y < loc.y - 0.013:
                t = min(1.0, (0.49 - co.z) / 0.14)
                co.y = co.y * (1.0 - 0.82 * t) + (loc.y - 0.013) * (0.82 * t)
        elif mats == {"N00_000_Hair_00_HAIR_08"} and co.z < 0.62 and co.y > 0.16:
            co.y = min(co.y, 0.34 + (co.y - 0.34) * 0.65)
        # Static sculpt refinements must translate every expression key with
        # the Basis; otherwise a blink or viseme restores the old mesh.
        delta = co - before
        if delta.length_squared:
            for key in me.shape_keys.key_blocks:
                if key.name != "Basis":
                    key.data[vi].co += delta
        me.vertices[vi].co = co.copy()
    me.update()

    for side, sgn in (("L", -1.0), ("R", 1.0)):
        objs = [o for o in bpy.data.objects if o.name.startswith(f"Q cerulean {side}")]
        pts = [o.matrix_world @ v.co for o in objs for v in o.data.vertices]
        pivot = sum(pts, Vector()) / len(pts)
        rot = Euler((0.0, 0.0, sgn * math.radians(10.0)), "XYZ").to_matrix()
        for o in objs:
            inv_m = o.matrix_world.inverted()
            for v in o.data.vertices:
                v.co = inv_m @ ((rot @ (((o.matrix_world @ v.co) - pivot) * 1.08)) + pivot + Vector((0, -0.005, 0)))
            o.data.update()

    arm.data.pose_position = prev_pos
    bpy.context.view_layer.update()


def build_cel_shader(mat):
    """Upgrade flat emission/principled materials to 2-step anime cel shader + AO + highlights."""
    cat, nt = mat_category(mat.name), mat.node_tree
    pass_map = {"skin": 1, "hair": 2, "hair_deep": 2, "white": 3, "top_apron": 3, "eyewhite": 3,
                "navy": 4, "satin_blue": 4, "ear_fin": 4, "gold_gem": 5, "overlay": 6}
    mat.pass_index = pass_map.get(cat, 0)
    if cat == "overlay" or not nt:
        return
    out = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
    if not out or not out.inputs["Surface"].is_linked or out.inputs["Surface"].links[0].from_node.type == "BSDF_TRANSPARENT":
        return

    col_sock, alpha_sock, flat_col = None, None, (0.8, 0.8, 0.8, 1.0)
    vcol = next((n for n in nt.nodes if n.type == "VERTEX_COLOR"), None)
    tex = next((n for n in nt.nodes if n.type == "TEX_IMAGE"), None)
    is_caudal = cat == "satin_blue" and "caudal" in mat.name.lower()
    if is_caudal and nt.nodes.get("Mix (Legacy).011"):
        col_sock = nt.nodes["Mix (Legacy).011"].outputs["Color"]
    elif tex:
        col_sock = tex.outputs["Color"]
        msh = next((n for n in nt.nodes if n.type == "MIX_SHADER"), None)
        if msh and msh.inputs["Fac"].is_linked:
            alpha_sock = msh.inputs["Fac"].links[0].from_socket
    elif vcol and vcol.outputs["Color"].is_linked:
        col_sock = vcol.outputs["Color"]
    else:
        em = next((n for n in nt.nodes if n.type == "EMISSION"), None)
        pr = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        flat_col = tuple(em.inputs["Color"].default_value if em else pr.inputs["Base Color"].default_value)

    keep = {n for n in nt.nodes if n.type not in ("EMISSION", "BSDF_PRINCIPLED", "MIX_SHADER")} if is_caudal else {out, tex, vcol}
    if alpha_sock:
        keep.add(alpha_sock.node)
    for n in list(nt.nodes):
        if n not in keep:
            nt.nodes.remove(n)

    def mix_rgba(mode, fac, c1, c2):
        m = nt.nodes.new("ShaderNodeMix")
        m.data_type, m.blend_type, m.clamp_result = "RGBA", mode, True
        nt.links.new(fac, m.inputs["Factor"]) if not isinstance(fac, (int, float)) else setattr(m.inputs["Factor"], "default_value", fac)
        nt.links.new(c1, m.inputs[6]) if not isinstance(c1, tuple) else setattr(m.inputs[6], "default_value", c1)
        nt.links.new(c2, m.inputs[7]) if not isinstance(c2, tuple) else setattr(m.inputs[7], "default_value", c2)
        return m.outputs[2]

    def vmath(op, a, b=None):
        n = nt.nodes.new("ShaderNodeVectorMath")
        n.operation = op
        nt.links.new(a, n.inputs[0]) if not isinstance(a, tuple) else setattr(n.inputs[0], "default_value", a)
        if b is not None:
            idx = "Scale" if op == "SCALE" else 1
            if op == "SCALE":
                n.inputs["Scale"].default_value = b
            else:
                nt.links.new(b, n.inputs[idx]) if not isinstance(b, tuple) else setattr(n.inputs[idx], "default_value", b)
        return n.outputs[0 if op in ("ADD", "NORMALIZE", "SCALE") else "Value"]

    def mrange(val, fmin, fmax, tmin=0.0, tmax=1.0):
        r = nt.nodes.new("ShaderNodeMapRange")
        r.clamp = True
        r.inputs["From Min"].default_value, r.inputs["From Max"].default_value = fmin, fmax
        r.inputs["To Min"].default_value, r.inputs["To Max"].default_value = tmin, tmax
        nt.links.new(val, r.inputs["Value"])
        return r.outputs["Result"]

    geom = nt.nodes.new("ShaderNodeNewGeometry")
    if col_sock is None:
        rgb = nt.nodes.new("ShaderNodeRGB")
        rgb.outputs[0].default_value = flat_col
        col_sock = rgb.outputs[0]
    if cat == "hair_deep":
        col_sock = mix_rgba("MULTIPLY", 1.0, col_sock, (0.68, 0.72, 0.88, 1.0))
    elif cat == "hair":
        pz = nt.nodes.new("ShaderNodeSeparateXYZ")
        nt.links.new(geom.outputs["Position"], pz.inputs["Vector"])
        z_tint = mix_rgba("MIX", mrange(pz.outputs["Z"], 0.56, 0.92), (0.78, 1.05, 1.16, 1.0), (0.94, 0.96, 1.04, 1.0))
        col_sock = mix_rgba("MULTIPLY", 1.0, col_sock, z_tint)
    elif cat in ("navy", "ear_fin"):
        col_sock = mix_rgba("ADD", 0.08 if cat == "navy" else 0.14, col_sock, (0.04, 0.06, 0.14, 1.0) if cat == "navy" else (0.05, 0.08, 0.22, 1.0))

    ndotl = vmath("DOT_PRODUCT", geom.outputs["Normal"], tuple(KEY_DIR))
    ramp = mrange(ndotl, -0.22 if cat == "skin" else -0.14, 0.04 if cat == "skin" else 0.08)
    cfg = {
        "skin": ((0.96, 0.78, 0.72, 1.0), 0.18), "hair": ((0.60, 0.68, 0.95, 1.0), 0.26),
        "hair_deep": ((0.50, 0.58, 0.90, 1.0), 0.34), "white": ((0.75, 0.79, 0.98, 1.0), 0.23),
        "top_apron": ((0.74, 0.78, 0.97, 1.0), 0.22), "navy": ((0.54, 0.62, 0.92, 1.0), 0.24),
        "satin_blue": ((0.62, 0.70, 0.96, 1.0), 0.25), "ear_fin": ((0.62, 0.70, 0.96, 1.0), 0.24),
        "gold_gem": ((0.72, 0.54, 0.34, 1.0), 0.25), "eyewhite": ((0.82, 0.85, 0.98, 1.0), 0.14),
    }
    stint, sw = cfg[cat]
    final_col = mix_rgba("MIX", ramp, mix_rgba("MIX", sw, col_sock, mix_rgba("MULTIPLY", 1.0, col_sock, stint)), col_sock)

    ao_cfg = {
        "skin": (0.08, (0.98, 0.76, 0.74, 1.0), 0.24), "hair": (0.14, (0.42, 0.50, 0.86, 1.0), 0.44),
        "hair_deep": (0.14, (0.34, 0.42, 0.78, 1.0), 0.44), "white": (0.12, (0.62, 0.68, 0.96, 1.0), 0.34),
        "top_apron": (0.12, (0.62, 0.68, 0.96, 1.0), 0.34), "satin_blue": (0.12, (0.54, 0.62, 0.92, 1.0), 0.34),
        "navy": (0.12, (0.44, 0.52, 0.86, 1.0), 0.34), "ear_fin": (0.12, (0.50, 0.58, 0.90, 1.0), 0.34),
        "gold_gem": (0.08, (0.58, 0.40, 0.22, 1.0), 0.30),
    }
    if cat in ao_cfg:
        dist, atint, aw = ao_cfg[cat]
        ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
        ao.samples, ao.only_local, ao.inside = 8, False, False
        ao.inputs["Distance"].default_value = dist
        final_col = mix_rgba("MIX", mrange(ao.outputs["AO"], 0.25, 0.96, aw, 0.0), final_col, mix_rgba("MULTIPLY", 1.0, final_col, atint))
    if cat in ("skin", "top_apron", "white"):
        dao = nt.nodes.new("ShaderNodeAmbientOcclusion")
        dao.samples, dao.only_local, dao.inside = 8, False, False
        dao.inputs["Distance"].default_value = 0.13
        nt.links.new(vmath("NORMALIZE", vmath("ADD", vmath("SCALE", geom.outputs["Normal"], 0.28), tuple(KEY_DIR * 0.72))), dao.inputs["Normal"])
        dw, dtint = (0.28, (0.96, 0.74, 0.72, 1.0)) if cat == "skin" else (0.20, (0.62, 0.68, 0.96, 1.0))
        final_col = mix_rgba("MIX", mrange(dao.outputs["AO"], 0.48, 0.78, dw, 0.0), final_col, mix_rgba("MULTIPLY", 1.0, final_col, dtint))

    if cat in ("hair", "satin_blue", "gold_gem"):
        half = vmath("NORMALIZE", vmath("ADD", geom.outputs["Incoming"], tuple(KEY_DIR)))
        hfac = mrange(vmath("DOT_PRODUCT", geom.outputs["Normal"], half), 0.86 if cat == "hair" else 0.78, 0.93 if cat == "hair" else 0.87)
        if cat == "hair":
            nz = nt.nodes.new("ShaderNodeSeparateXYZ")
            nt.links.new(geom.outputs["Normal"], nz.inputs["Vector"])
            hm_z = nt.nodes.new("ShaderNodeMath"); hm_z.operation = "MULTIPLY"
            nt.links.new(hfac, hm_z.inputs[0]); nt.links.new(mrange(nz.outputs["Z"], 0.05, 0.35), hm_z.inputs[1])
            hm_lit = nt.nodes.new("ShaderNodeMath"); hm_lit.operation = "MULTIPLY"
            nt.links.new(hm_z.outputs["Value"], hm_lit.inputs[0]); nt.links.new(mrange(ndotl, 0.02, 0.25), hm_lit.inputs[1])
            hfac = hm_lit.outputs["Value"]
        hm2 = nt.nodes.new("ShaderNodeMath")
        hm2.operation, hm2.inputs[1].default_value = "MULTIPLY", 0.18 if cat == "hair" else (0.18 if cat == "satin_blue" else 0.35)
        nt.links.new(hfac, hm2.inputs[0])
        hcol = (0.68, 0.88, 1.0, 1.0) if cat == "hair" else ((0.82, 0.92, 1.0, 1.0) if cat == "satin_blue" else (1.0, 0.96, 0.84, 1.0))
        final_col = mix_rgba("SCREEN", hm2.outputs["Value"], final_col, hcol)

    if cat in ("skin", "top_apron", "satin_blue"):
        lw = nt.nodes.new("ShaderNodeLayerWeight")
        lw.inputs["Blend"].default_value = 0.35
        rm2 = nt.nodes.new("ShaderNodeMath")
        rm2.operation, rm2.inputs[1].default_value = "MULTIPLY", 0.38 if cat == "skin" else 0.30
        nt.links.new(mrange(lw.outputs["Facing"], 0.76 if cat == "skin" else 0.80, 0.90 if cat == "skin" else 0.92), rm2.inputs[0])
        final_col = mix_rgba("MIX", rm2.outputs["Value"], final_col, (0.48, 0.28, 0.23, 1.0) if cat == "skin" else (0.16, 0.24, 0.52, 1.0))

    em_out = nt.nodes.new("ShaderNodeEmission")
    nt.links.new(final_col, em_out.inputs["Color"])
    if alpha_sock:
        tr, msh = nt.nodes.new("ShaderNodeBsdfTransparent"), nt.nodes.new("ShaderNodeMixShader")
        nt.links.new(alpha_sock, msh.inputs["Fac"])
        nt.links.new(tr.outputs["BSDF"], msh.inputs[1])
        nt.links.new(em_out.outputs["Emission"], msh.inputs[2])
        nt.links.new(msh.outputs["Shader"], out.inputs["Surface"])
    else:
        nt.links.new(em_out.outputs["Emission"], out.inputs["Surface"])


def add_closed_mesh_outlines():
    def ink_mat(name, rgba):
        m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        m.use_backface_culling = True; nt = m.node_tree; nt.nodes.clear()
        out, geom, em, tr, msh = nt.nodes.new("ShaderNodeOutputMaterial"), nt.nodes.new("ShaderNodeNewGeometry"), nt.nodes.new("ShaderNodeEmission"), nt.nodes.new("ShaderNodeBsdfTransparent"), nt.nodes.new("ShaderNodeMixShader")
        em.inputs["Color"].default_value = rgba
        nt.links.new(geom.outputs["Backfacing"], msh.inputs["Fac"]); nt.links.new(em.outputs["Emission"], msh.inputs[1]); nt.links.new(tr.outputs["BSDF"], msh.inputs[2]); nt.links.new(msh.outputs["Shader"], out.inputs["Surface"])
        return m
    inavy, islate = ink_mat("Outline | deep navy-black", (0.045, 0.065, 0.16, 1.0)), ink_mat("Outline | soft slate-blue", (0.28, 0.34, 0.56, 1.0))
    for oname, imat, thick in (("Aqua Q reference caudal skin", inavy, 0.0020), ("Pleated navy overskirt • rear caudal opening", inavy, 0.0018),
        ("Ruffled gathered petticoat tier 1", islate, 0.0014), ("Ruffled gathered petticoat tier 2", islate, 0.0014), ("Ivory bow center wrap", islate, 0.0014),
        ("Ivory rear satin bow loop", islate, 0.0015), ("Ivory rear satin bow loop.001", islate, 0.0015), ("Ivory rear ribbon swallowtail", islate, 0.0014),
        ("Ivory rear ribbon swallowtail.001", islate, 0.0014), ("Q front | pleated collar bow wing -1", inavy, 0.0012), ("Q front | pleated collar bow wing 1", inavy, 0.0012),
        ("Q front | notched collar ribbon tail -1", inavy, 0.0012), ("Q front | notched collar ribbon tail 1", inavy, 0.0012)):
        obj = bpy.data.objects.get(oname)
        if not obj: continue
        if imat not in [s.material for s in obj.material_slots]: obj.data.materials.append(imat)
        idx = next(i for i, s in enumerate(obj.material_slots) if s.material == imat)
        mod = obj.modifiers.new("NPR Outline Hull", "SOLIDIFY")
        mod.thickness, mod.offset, mod.use_flip_normals, mod.use_rim, mod.material_offset, mod.material_offset_rim = thick, 1.0, True, False, idx, idx


def render_to(filepath, ang_deg, target, ortho_scale):
    sc, rad = bpy.context.scene, math.radians(ang_deg)
    cam = sc.camera
    cam.location = Vector((target[0] + 4.0 * math.sin(rad), target[1] - 4.0 * math.cos(rad), target[2]))
    cam.rotation_euler = (Vector(target) - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.type, cam.data.ortho_scale = "ORTHO", ortho_scale
    sc.render.filepath = str(filepath)
    bpy.ops.render.render(write_still=True)


def run_face_overlay_checks():
    mzk = bpy.data.objects["Mzkagami | Original full body, with native vertex IDs"]
    arm = bpy.data.objects["Prefab rig | 171 ordered original bind matrices"]
    orig_slots = [s.material for s in mzk.material_slots]
    other_objs = [o for o in bpy.data.objects if o.type == "MESH" and o != mzk]
    orig_other = {o.name: [s.material for s in o.material_slots] for o in other_objs}

    def flat_mat(name, node_type):
        m = bpy.data.materials.new(name); m.node_tree.nodes.clear()
        m.node_tree.links.new(m.node_tree.nodes.new(node_type).outputs[0], m.node_tree.nodes.new("ShaderNodeOutputMaterial").inputs["Surface"])
        return m
    tr_mat, solid_ho, hold_cache = flat_mat("TempTransparent", "ShaderNodeBsdfTransparent"), flat_mat("Hold_Solid", "ShaderNodeHoldout"), {}
    for m in set(orig_slots):
        if not m or m.name in OVERLAY_MATS: continue
        out_m = next((n for n in m.node_tree.nodes if n.type == "OUTPUT_MATERIAL"), None) if m.node_tree else None
        if not out_m or not out_m.inputs["Surface"].is_linked or out_m.inputs["Surface"].links[0].from_node.type == "BSDF_TRANSPARENT":
            hold_cache[m.name] = tr_mat; continue
        hm = bpy.data.materials.new(f"Hold_{m.name}"); nt = hm.node_tree; nt.nodes.clear()
        out, ho = nt.nodes.new("ShaderNodeOutputMaterial"), nt.nodes.new("ShaderNodeHoldout")
        tex = next((n for n in m.node_tree.nodes if n.type == "TEX_IMAGE"), None)
        if tex and out_m.inputs["Surface"].links[0].from_node.type == "MIX_SHADER":
            ntex, tr, msh = nt.nodes.new("ShaderNodeTexImage"), nt.nodes.new("ShaderNodeBsdfTransparent"), nt.nodes.new("ShaderNodeMixShader")
            ntex.image = tex.image
            nt.links.new(ntex.outputs["Alpha"], msh.inputs["Fac"]); nt.links.new(tr.outputs["BSDF"], msh.inputs[1])
            nt.links.new(ho.outputs["Holdout"], msh.inputs[2]); nt.links.new(msh.outputs["Shader"], out.inputs["Surface"])
        else:
            nt.links.new(ho.outputs["Holdout"], out.inputs["Surface"])
        hold_cache[m.name] = hm

    def set_mode(mode):
        for i, m in enumerate(orig_slots):
            if m:
                mzk.material_slots[i].material = (m if mode == "direct" else (tr_mat if m.name in OVERLAY_MATS else m) if mode == "base"
                                                   else (m if m.name in OVERLAY_MATS else hold_cache[m.name]))
        for o in other_objs:
            for i, m in enumerate(orig_other[o.name]):
                o.material_slots[i].material = solid_ho if mode == "overlay" else m

    ft, fs = (0.0, -0.02, 0.86), 0.56
    for mode in ("direct", "base", "overlay"):
        set_mode(mode)
        render_to(RAW_DIR / f"face_neutral_{mode}.png", 0.0, ft, fs)
    for sk_name, tag, gaze in (("Fcl_EYE_Close", "eye_close", 0.0), ("Fcl_MTH_A", "mth_gaze", -10.0)):
        mzk.data.shape_keys.key_blocks[sk_name].value = 1.0
        if gaze:
            arm.animation_data_clear()
            for eb in ("J_Adj_L_FaceEye", "J_Adj_R_FaceEye"):
                arm.pose.bones[eb].rotation_mode, arm.pose.bones[eb].rotation_euler = "XYZ", Euler((0.0, 0.0, math.radians(gaze)), "XYZ")
            bpy.context.view_layer.update()
        for mode in ("overlay", "direct"):
            set_mode(mode)
            render_to(RAW_DIR / f"face_{tag}_{mode}.png", 0.0, ft, fs)
        mzk.data.shape_keys.key_blocks[sk_name].value = 0.0
        if gaze:
            for eb in ("J_Adj_L_FaceEye", "J_Adj_R_FaceEye"):
                arm.pose.bones[eb].rotation_euler = (0.0, 0.0, 0.0)
    set_mode("direct")


def run_pose_sanity():
    arm = bpy.data.objects["Prefab rig | 171 ordered original bind matrices"]
    arm.animation_data_clear()
    deps, skirt = bpy.context.evaluated_depsgraph_get(), bpy.data.objects["Pleated navy overskirt • rear caudal opening"]

    def gap():
        deps.update()
        bvh, mx = BVHTree.FromObject(skirt, deps), 0.0
        for o in bpy.data.objects:
            if o.name.startswith(("Crossed gold stems", "Fine linking arch", "Gold petal embroidery", "Tiny gold cross")):
                ev = o.evaluated_get(deps)
                me = ev.to_mesh()
                for vi in range(0, len(me.vertices), 4):
                    mx = max(mx, bvh.find_nearest(ev.matrix_world @ me.vertices[vi].co)[3])
                ev.to_mesh_clear()
        return round(mx, 5)

    def clear():
        for pb in arm.pose.bones:
            pb.location, pb.rotation_mode, pb.rotation_euler = (0, 0, 0), "XYZ", (0, 0, 0)
    def pose_and_eval(tag, ang, tgt, sc, joints):
        clear()
        for n, r, l in joints:
            pb = arm.pose.bones[n]
            pb.rotation_mode, pb.rotation_euler, pb.location = "XYZ", Euler([math.radians(a) for a in r]), l
        g = gap(); render_to(RAW_DIR / f"pose_{tag}.png", ang, tgt, sc); return g
    clear(); rg = gap()
    sg = pose_and_eval("sit", 35.0, (0.0, 0.05, 0.58), 1.45, (("J_Bip_C_Hips", (4, 0, 0), (0, 0, -0.14)), ("J_Bip_L_UpperLeg", (-72, 0, 8), (0, 0, 0)),
        ("J_Bip_R_UpperLeg", (-72, 0, -8), (0, 0, 0)), ("J_Bip_L_LowerLeg", (72, 0, 0), (0, 0, 0)), ("J_Bip_R_LowerLeg", (72, 0, 0), (0, 0, 0)),
        ("J_Bip_L_UpperArm", (0, 0, -35), (0, 0, 0)), ("J_Bip_R_UpperArm", (0, 0, 35), (0, 0, 0)), ("J_Opt_C_FoxTail1_01", (25, 0, 0), (0, 0, 0)), ("J_Opt_C_FoxTail3_01", (20, 0, 0), (0, 0, 0))))
    wg = pose_and_eval("walk", 35.0, (0.0, 0.05, 0.60), 1.45, (("J_Bip_C_Hips", (0, 0, 5), (0, 0, -0.02)), ("J_Bip_L_UpperLeg", (-28, 0, 0), (0, 0, 0)),
        ("J_Bip_R_UpperLeg", (24, 0, 0), (0, 0, 0)), ("J_Bip_R_LowerLeg", (32, 0, 0), (0, 0, 0)), ("J_Bip_L_UpperArm", (18, 0, -45), (0, 0, 0)),
        ("J_Bip_R_UpperArm", (-20, 0, 45), (0, 0, 0)), ("J_Bip_C_Head", (0, 0, -6), (0, 0, 0))))
    clear(); ok = sg < 0.03 and wg < 0.03
    (OUT_DIR / "pose_sanity.json").write_text(json.dumps({"rest_max_ornament_skirt_gap_m": rg, "sit_max_ornament_skirt_gap_m": sg,
        "walk_max_ornament_skirt_gap_m": wg, "ornaments_attached": ok, "verdict": "PASS" if ok else "FAIL"}, indent=2), encoding="utf-8")


def main():
    skip_renders = "--skip-renders" in sys.argv
    OUT_DIR.mkdir(parents=True, exist_ok=True)
    RAW_DIR.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.open_mainfile(filepath=str(SRC_BLEND))
    sc = bpy.context.scene
    sc.render.engine, sc.cycles.samples, sc.cycles.use_denoising = "CYCLES", 24, True
    sc.render.resolution_x = sc.render.resolution_y = 1024
    sc.render.resolution_percentage, sc.render.film_transparent = 100, True
    sc.view_settings.view_transform, sc.view_settings.look = "Standard", "None"
    sc.render.image_settings.file_format, sc.render.image_settings.color_mode = "PNG", "RGBA"

    views = (
        ("front", 0.0, (0.0, 0.0, 0.67), 1.48), ("three_quarter", 40.0, (0.0, 0.0, 0.67), 1.48),
        ("side", 90.0, (0.0, 0.08, 0.67), 1.48), ("back", 180.0, (0.0, 0.0, 0.67), 1.48),
        ("face", 0.0, (0.0, -0.02, 0.86), 0.56),
    )
    if not skip_renders:
        for vn, ang, tgt, scale in views:
            p = RAW_DIR / f"before_{vn}.png"
            if not p.exists() or "--force-before" in sys.argv:
                render_to(p, ang, tgt, scale)

    repair_face_images()
    repair_geometry()
    for mat in bpy.data.materials:
        build_cel_shader(mat)
    add_closed_mesh_outlines()
    bpy.ops.wm.save_as_mainfile(filepath=str(MASTER_BLEND))
    if skip_renders:
        return

    for vn, ang, tgt, scale in views:
        render_to(RAW_DIR / f"after_{vn}.png", ang, tgt, scale)
    run_face_overlay_checks()
    run_pose_sanity()
    subprocess.run(
        ["uv", "run", "--project", str(REPO_ROOT / "tools" / "art-pipeline"), "--locked", "--offline", "python", "-"],
        input=POST_PY.replace("{OUT_DIR}", str(OUT_DIR)), text=True, check=True,
    )


if __name__ == "__main__":
    main()
