"""Non-destructive Mature v1 upgrade on top of the sculpted studio .blend.

Opens the local private master read-only (never overwrites source-assets),
preserves the existing face, eyes, hair curls, maid outfit, gold embroidery,
hands, and shoes, and fixes documented figure-08 defects:
  1. Graceful J-arc whale tail, zero side-fluke triangle illusion, zero axial
     twist pinch, smooth white-belly blend, and tailored rear skirt lining.
  2. Clean peach-ivory shin/ankle skin (removes purple blotches on shins).
  3. Crisp white lace/organza/waist bow & glossy navy patent shoes.
  4. Thickened continuous ahoge ribbon & slight front hair tip clearance.
  5. Slight hand finger separation refinement.
  6. Additive AI Care BlendShapes derived from real Head EA_* keys.
  7. Saves aqua_mature_v1.blend, exports GLB, and renders all 11 review views.

Pure local Blender 5.3 only — zero external uploads or network calls.
"""

from __future__ import annotations

import argparse
import json
import math
import os
import sys
import tempfile
from math import cos, exp, sin, sqrt
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import mature_06 as studio  # noqa: E402
import mature_fluke_06 as loft  # noqa: E402
from mature_caudal import bind_skin, blend, smooth  # noqa: E402
from mature_waist_06 import LINING, SASH  # noqa: E402

REPO_ROOT = HERE.parents[2]
DEFAULT_SOURCE = (
    Path(env_src)
    if (env_src := os.environ.get("AQUA_MATURE_SOURCE"))
    else REPO_ROOT / ".local/source-assets/blender/Aqua_成熟版.blend"
)
DEFAULT_MODEL_DIR = REPO_ROOT / ".local/models/mature_v1"
DEFAULT_REVIEW_DIR = REPO_ROOT / ".local/reviews/tail-10/mature"

# First 5 stations match mature_fluke_06 to keep pelvic/skirt-root seating watertight.
V1_RINGS = loft.SECTIONS[:5] + (
    (0.234, 0.565, 0.095, 0.118, 3.3),
    (0.246, 0.474, 0.085, 0.112, 3.9),
    (0.272, 0.395, 0.072, 0.100, 4.35),
    (0.318, 0.316, 0.059, 0.084, 4.8),
    (0.376, 0.253, 0.049, 0.068, 5.2),
    (0.432, 0.207, 0.045, 0.054, 5.6),
    (0.472, 0.178, 0.048, 0.045, 5.9),
    (0.498, 0.159, 0.062, 0.040, 6.2),
    (0.516, 0.145, 0.096, 0.037, 6.5),
    (0.532, 0.131, 0.146, 0.034, 6.8),
    (0.549, 0.113, 0.198, 0.029, 7.0),
    (0.566, 0.095, 0.238, 0.024, 7.0),
    (0.583, 0.074, 0.268, 0.017, 7.0),
    (0.599, 0.053, 0.289, 0.011, 7.0),
    (0.613, 0.036, 0.303, 0.006, 7.0),
    (0.625, 0.022, 0.311, 0.002, 7.0),
    (0.635, 0.010, 0.315, 0.000, 7.0),
    (0.644, 0.000, 0.318, 0.000, 7.0),
)
V1_SPAN = V1_RINGS[-1][2]


class MatureV1Profile:
    """Symmetric, grounded J-arc whale tail with zero axial twist and zero dorsal fin."""

    sweep = 0.068
    offset = 0.012
    twist = 0.0

    def section(self, t: float):
        y, z, x, d, bone = loft.section(t, V1_RINGS)
        return y + self.offset * smooth(t, 5, 13), z, x, d, bone

    @staticmethod
    def edge(a: float) -> float:
        notch = 0.050 * exp(-(sqrt(a * a + 0.000025) - 0.005) / 0.038) * (1.0 - smooth(a, 0.044, 0.118))
        arch = 0.014 * smooth(a, 0.145, 0.265) - 0.008 * smooth(a, 0.265, V1_SPAN)
        return 0.00015 + notch + arch

    def point(self, t: float, angle: float, row):
        cy, z, radius, dy, bone = row
        s, c = sin(angle), cos(angle)
        x = radius * s
        a = abs(x)
        y = cy + dy * c + self.sweep * (a / V1_SPAN) ** 1.85 * smooth(t, 10.5, 16.5)
        z *= 1.0 + 0.12 * smooth(t, 12.0, 18.0) * max(c, 0.0) * smooth(a, 0.0, 0.12)
        z *= 1.0 - smooth(t, 13.5, 18.5) * smooth(-c, 0.0, 0.55)
        z += self.edge(a) * smooth(t, 11.5, 17.5)
        return (x, y, max(0.0, z)), bone

    def pigment(self, t: float, angle: float, x: float, z: float):
        a, c = abs(x), cos(angle)
        base = blend((0.012, 0.032, 0.220), (0.032, 0.102, 0.590), 0.26 + 0.66 * abs(c))
        base = blend(base, (0.038, 0.115, 0.480), 0.58 * smooth(z, 0.52, 0.96))
        seam = 0.14 - 0.28 * smooth(t, 4.0, 9.0) + 0.34 * smooth(t, 9.2, 13.5)
        belly = smooth(-c, seam - 0.34, seam + 0.24) * (1.0 - smooth(t, 10.6, 16.2))
        pearl = blend((0.30, 0.42, 0.76), (0.88, 0.92, 0.99), smooth(-c, 0.20, 0.90))
        body = blend(base, pearl, belly)
        body = blend(body, (0.016, 0.028, 0.155), 0.65 * smooth(z, 0.87, 0.99))
        dorsal = exp(-(x / 0.004) ** 2) * smooth(c, 0.88, 0.99) * smooth(z, 0.20, 0.52)
        shine = 0.22 * dorsal * (1.0 - smooth(z, 0.86, 0.95)) * (0.15 + 0.85 * cos(z * 40) ** 12)
        flash = exp(-((abs(sin(angle)) - 0.90 - 0.03 * sin(16 * z)) / 0.045) ** 2)
        shine += 0.14 * flash * smooth(z, 0.20, 0.45) * (0.35 + 0.65 * cos(z * 36) ** 8)
        body = blend(body, (0.32, 0.66, 1.0), shine)
        fan = smooth(t, 11.2, 16.2)
        fan += (1.0 - fan) * smooth(t, 10.6, 14.4) * smooth(a, 0.012, 0.085)
        fan *= 1.0 - smooth(-c, 0.90, 1.0) * (1.0 - smooth(t, 15.0, 19.0))
        lift = max(0.0, z - self.edge(a))
        tip = 1.0 - smooth(lift, 0.003, 0.115)
        blade = blend((0.030, 0.095, 0.540), (0.20, 0.52, 1.0), 0.84 * tip + 0.16 * a / V1_SPAN)
        blade = blend(blade, (0.50, 0.84, 1.0), 0.72 * (1.0 - smooth(lift, 0.004, 0.048)))
        blade = blend(blade, (0.012, 0.060, 0.360), 0.22 * exp(-(a / 0.0035) ** 2))
        color = blend(body, blade, fan)
        rim = t - 0.85 * smooth(a, 0.040, 0.180) + 0.15 * smooth(a, 0.215, V1_SPAN)
        color = blend(color, (0.76, 0.93, 1.0), 0.50 * exp(-((rim - 19.55) / 0.28) ** 2))
        return blend(color, (0.010, 0.028, 0.165), 0.82 * smooth(rim, 20.35, 21.3))

    def geometry(self):
        return loft.geometry(self.point, self.section, self.pigment)

    def fit_skeleton(self, rig, chain, leaves):
        def anchors(sign: float):
            return (
                (0.034 * sign, self.section(15.0)[0], 0.092),
                (0.255 * sign, self.section(19.0)[0] + 0.55 * self.sweep, 0.046),
            )

        loft.fit_skeleton(rig, chain, leaves, self.section, anchors)

    def build(self, tail, chain, leaves):
        data = self.geometry()
        mesh = bind_skin(tail, chain, leaves, data)
        loft.feathering(mesh, data[0], self.edge)
        mesh.name = "Aqua Mature v1 | J-arc twin flukes"
        mesh.materials[0].name = "Aqua Mature v1 | Whale tail"
        mesh.materials[0].pass_index = 4
        return mesh


def refine_rear_lining(scene) -> None:
    """Tuck rear skirt opening lining inward and lift blunt lower white corners."""
    lining = scene.objects.get(LINING)
    if lining and lining.type == "MESH":
        mesh = lining.data
        inv = lining.matrix_world.inverted()
        for v in mesh.vertices:
            p = lining.matrix_world @ v.co
            edge = smooth(abs(p.x), 0.088, 0.172)
            upper = smooth(p.z, 0.62, 0.88)
            lower_corner = smooth(0.68 - p.z, 0.0, 0.08) * edge
            p.y -= 0.014 * edge * upper
            p.x *= 1.0 - 0.068 * edge * upper - 0.09 * lower_corner
            p.z += 0.018 * lower_corner
            v.co = inv @ p
        mesh.update()
        col = mesh.color_attributes.get("Silk fold")
        if col:
            arr = np.empty(len(col.data) * 4, dtype=np.float32)
            col.data.foreach_get("color", arr)
            rgba = arr.reshape((-1, 4))
            light = rgba[:, 0] > 0.15
            rgba[light, 0] = np.clip(rgba[light, 0] * 1.24, 0.0, 0.98)
            rgba[light, 1] = np.clip(rgba[light, 1] * 1.28, 0.0, 0.98)
            rgba[light, 2] = np.clip(rgba[light, 2] * 1.15, 0.0, 1.0)
            col.data.foreach_set("color", rgba.ravel())

    sash = scene.objects.get(SASH)
    if sash and sash.type == "MESH":
        col = sash.data.color_attributes.get("Silk fold")
        if col:
            arr = np.empty(len(col.data) * 4, dtype=np.float32)
            col.data.foreach_get("color", arr)
            rgba = arr.reshape((-1, 4))
            rgba[:, 0] = np.clip(rgba[:, 0] * 1.18, 0.0, 0.99)
            rgba[:, 1] = np.clip(rgba[:, 1] * 1.28, 0.0, 0.99)
            rgba[:, 2] = np.clip(rgba[:, 2] * 1.02, 0.0, 1.0)
            col.data.foreach_set("color", rgba.ravel())


def _clean_shin_image(src_img, body_obj, slot_idx: int):
    """Clone atlas and harmonize cool purple-grey blotches on shin/ankle skin UVs only."""
    w, h = src_img.size[0], src_img.size[1]
    clean = src_img.copy()
    clean.name = "AquaMatureV1_ShinClean"
    raw = np.empty(w * h * 4, dtype=np.float32)
    clean.pixels.foreach_get(raw)
    rgba = raw.reshape((h, w, 4))

    uv_layer = body_obj.data.uv_layers.active.data
    mask = np.zeros((h, w), dtype=bool)
    warm_samples = []
    for p in body_obj.data.polygons:
        if p.material_index != slot_idx:
            continue
        ctr = body_obj.matrix_world @ p.center
        if not (0.125 <= ctr.z <= 0.62):
            continue
        uvs = np.array([uv_layer[li].uv[:] for li in p.loop_indices], dtype=np.float32)
        u0, u1 = max(0, int(np.floor(uvs[:, 0].min() * w)) - 1), min(w - 1, int(np.ceil(uvs[:, 0].max() * w)) + 1)
        v0, v1 = max(0, int(np.floor(uvs[:, 1].min() * h)) - 1), min(h - 1, int(np.ceil(uvs[:, 1].max() * h)) + 1)
        # Only mark skin-bright texels (skip dark navy shoe strap/heel pixels).
        patch = rgba[v0 : v1 + 1, u0 : u1 + 1]
        is_bright = (patch[:, :, 0] > 0.42) | ((patch[:, :, 2] > 0.50) & (patch[:, :, 0] > 0.30))
        mask[v0 : v1 + 1, u0 : u1 + 1] |= is_bright
        for u, v in uvs:
            r, g, b = rgba[min(h - 1, max(0, int(v * h))), min(w - 1, max(0, int(u * w))), :3]
            if r > 0.72 and r > b * 1.06 and g > 0.55:
                warm_samples.append((r, g, b))

    target_skin = (
        np.median(np.array(warm_samples, dtype=np.float32), axis=0)
        if warm_samples
        else np.array([0.96, 0.80, 0.76], dtype=np.float32)
    )
    region = rgba[mask]
    r, b = region[:, 0], region[:, 2]
    cool_ratio = np.clip((b - r * 0.90) / 0.14, 0.0, 1.0)
    dark_blotch = np.clip((target_skin[0] - r - 0.03) / 0.16, 0.0, 1.0)
    blend_w = np.clip(np.maximum(cool_ratio, dark_blotch * 0.92), 0.0, 1.0)
    region[:, :3] = region[:, :3] * (1.0 - blend_w[:, None] * 0.95) + target_skin[None, :] * (blend_w[:, None] * 0.95)
    rgba[mask] = region
    clean.pixels.foreach_set(rgba.ravel())
    clean.update()
    clean.pack()
    return clean


def _recolor_emission(mat, tint_rgb, mix_factor=1.0, blend_type="MULTIPLY") -> None:
    if not mat or not mat.node_tree:
        return
    nt = mat.node_tree
    em = next((n for n in nt.nodes if n.type == "EMISSION"), None)
    if not em or not em.inputs["Color"].is_linked:
        return
    src = em.inputs["Color"].links[0].from_socket
    node = nt.nodes.new("ShaderNodeMix")
    node.data_type = "RGBA"
    node.blend_type = blend_type
    node.inputs[0].default_value = mix_factor
    node.inputs[7].default_value = (*tint_rgb, 1.0)
    nt.links.new(src, node.inputs[6])
    nt.links.new(node.outputs[2], em.inputs["Color"])


def _set_mix_or_bsdf_color(mat, rgb) -> None:
    if not mat.node_tree:
        return
    for n in mat.node_tree.nodes:
        if n.type == "MIX_RGB":
            n.inputs["Color2"].default_value = (*rgb, 1.0)
        elif n.type == "BSDF_PRINCIPLED":
            n.inputs["Base Color"].default_value = (*rgb, 1.0)


def fix_shin_shoes_and_lace(scene) -> None:
    """Remove purple shin blotches, separate glossy navy shoes only, brighten white lace."""
    body = scene.objects.get("Body")
    shin_mat = bpy.data.materials.get("Aqua mature | skin below knee")
    if body and shin_mat and shin_mat.node_tree:
        slot_idx = body.data.materials.find(shin_mat.name)
        tex = next((n for n in shin_mat.node_tree.nodes if n.type == "TEX_IMAGE" and n.image), None)
        if slot_idx >= 0 and tex is not None:
            clean_img = _clean_shin_image(tex.image, body, slot_idx)
            tex.image = clean_img
            for n in shin_mat.node_tree.nodes:
                if n.type == "MIX_RGB" and n.blend_type == "MULTIPLY":
                    n.inputs["Color2"].default_value = (1.0, 0.94, 0.90, 1.0)
                elif n.type == "MIX" and n.blend_type == "MULTIPLY" and not n.inputs[7].is_linked:
                    c7 = tuple(n.inputs[7].default_value[:3])
                    if c7[2] > c7[0] + 0.08:
                        n.inputs[7].default_value = (1.02, 0.95, 0.93, 1.0)
            _recolor_emission(shin_mat, (1.03, 1.02, 1.01))

        # Build dedicated patent shoe shader ONLY for dark navy shoe polygons (never ankle skin!).
        shoe_mat = shin_mat.copy()
        shoe_mat.name = "Aqua Mature v1 | Patent shoes"
        nt = shoe_mat.node_tree
        em = next((n for n in nt.nodes if n.type == "EMISSION"), None)
        if em and em.inputs["Color"].is_linked:
            src = em.inputs["Color"].links[0].from_socket
            geom = nt.nodes.new("ShaderNodeNewGeometry")
            vec = nt.nodes.new("ShaderNodeVectorMath")
            vec.operation = "DOT_PRODUCT"
            nt.links.new(geom.outputs["Normal"], vec.inputs[0])
            vec.inputs[1].default_value = Vector((-0.38, -0.58, 0.72)).normalized()
            ramp = nt.nodes.new("ShaderNodeMapRange")
            ramp.clamp = True
            ramp.inputs["From Min"].default_value = 0.70
            ramp.inputs["From Max"].default_value = 0.92
            ramp.inputs["To Min"].default_value = 0.0
            ramp.inputs["To Max"].default_value = 0.72
            nt.links.new(vec.outputs["Value"], ramp.inputs["Value"])
            gloss = nt.nodes.new("ShaderNodeMix")
            gloss.data_type = "RGBA"
            gloss.blend_type = "SCREEN"
            nt.links.new(ramp.outputs["Result"], gloss.inputs[0])
            nt.links.new(src, gloss.inputs[6])
            gloss.inputs[7].default_value = (0.62, 0.76, 1.0, 1.0)
            nt.links.new(gloss.outputs[2], em.inputs["Color"])

        # Sample cleaned atlas pixel luma per polygon so only dark navy shoe faces switch slots.
        shoe_img = next((n.image for n in shin_mat.node_tree.nodes if n.type == "TEX_IMAGE" and n.image), None)
        px_arr = None
        w = h = 0
        if shoe_img:
            w, h = shoe_img.size[0], shoe_img.size[1]
            raw = np.empty(w * h * 4, dtype=np.float32)
            shoe_img.pixels.foreach_get(raw)
            px_arr = raw.reshape((h, w, 4))
        uv_layer = body.data.uv_layers.active.data
        body.data.materials.append(shoe_mat)
        shoe_slot = len(body.data.materials) - 1
        moved = 0
        for p in body.data.polygons:
            if p.material_index != slot_idx or (body.matrix_world @ p.center).z >= 0.118:
                continue
            if px_arr is not None:
                lumas = [
                    float(px_arr[min(h - 1, max(0, int(uv_layer[li].uv[1] * h))),
                                 min(w - 1, max(0, int(uv_layer[li].uv[0] * w))), 0])
                    for li in p.loop_indices
                ]
                if max(lumas) > 0.36:
                    continue
            p.material_index = shoe_slot
            moved += 1
        if moved == 0:
            body.data.materials.pop()

    for mat in bpy.data.materials:
        if mat.name.startswith("Aqua Mature | ivory fluted organza"):
            _set_mix_or_bsdf_color(mat, (0.97, 0.97, 1.0))
            _recolor_emission(mat, (1.06, 1.08, 1.04))
        elif mat.name.startswith("Aqua Mature | lavender underskirt organza"):
            _set_mix_or_bsdf_color(mat, (0.86, 0.85, 0.98))
            _recolor_emission(mat, (1.08, 1.12, 1.05))
        elif mat.name == "Waist bow | ivory satin":
            bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
            if bsdf:
                bsdf.inputs["Base Color"].default_value = (0.96, 0.96, 1.0, 1.0)
                bsdf.inputs["Roughness"].default_value = 0.34
        elif mat.name == "Waist bow | binding shadows":
            bsdf = next((n for n in mat.node_tree.nodes if n.type == "BSDF_PRINCIPLED"), None)
            if bsdf:
                bsdf.inputs["Base Color"].default_value = (0.76, 0.79, 0.93, 1.0)
                bsdf.inputs["Roughness"].default_value = 0.38
    _recolor_emission(bpy.data.materials.get("Material_accessories"), (1.08, 1.12, 1.06))


def polish_ahoge_and_front_hair(scene) -> None:
    """Thicken the thin ahoge ribbon so it reads from all angles, and clear eye/cheek tips."""
    ahoge = scene.objects.get("Spring_35_hair_00050")
    if ahoge and ahoge.type == "MESH":
        inv = ahoge.matrix_world.to_3x3().inverted()
        for v in ahoge.data.vertices:
            p = ahoge.matrix_world @ v.co
            if p.z > 1.565:
                v.co += inv @ Vector((0.0, 0.0, 0.002 * smooth(p.z, 1.58, 1.64)))
        ahoge.data.update()
        if "V1_AhogeThickness" not in ahoge.modifiers:
            sol = ahoge.modifiers.new(name="V1_AhogeThickness", type="SOLIDIFY")
            sol.thickness = 0.0055
            sol.offset = 0.0
            sol.use_even_offset = True

    tweaks = {
        "Spring_15_hair_00027": (-0.0055, -0.0035, 0.0045),
        "Spring_18_hair_00030": (0.0045, -0.0035, 0.0040),
        "Spring_53_hair_00070": (-0.0030, -0.0025, 0.0035),
        "Spring_07_hair_00012": (0.0040, -0.0020, 0.0015),
    }
    for name, (dx, dy, dz) in tweaks.items():
        obj = scene.objects.get(name)
        if not obj or obj.type != "MESH":
            continue
        inv = obj.matrix_world.to_3x3().inverted()
        for v in obj.data.vertices:
            p = obj.matrix_world @ v.co
            w = smooth(1.468 - p.z, 0.0, 0.042)
            if w > 0.0:
                v.co += inv @ Vector((dx * w, dy * w, dz * w))
        obj.data.update()


def separate_hand_fingers(rig, basis) -> None:
    """Add slight extra spacing between overlapped front/back fingers for silhouette clarity."""
    for side, spread_add, curl_adj in (("L", 2.2, 2.5), ("R", -2.5, -1.8)):
        for finger in ("index", "middle", "ring", "little"):
            bname = f"{finger}_proximal.{side}"
            bone = rig.pose.bones.get(bname)
            if not bone:
                continue
            rest = bone.bone.matrix_local.to_3x3()
            offset = {"index": 1.6, "middle": 0.4, "ring": -0.8, "little": -2.0}[finger] * spread_add
            turn = Matrix.Rotation(math.radians(offset), 3, "Z") @ Matrix.Rotation(math.radians(curl_adj), 3, "Y")
            bone.rotation_quaternion = (bone.rotation_quaternion @ (rest.transposed() @ turn @ rest).to_quaternion()).normalized()
            basis[bname] = bone.rotation_quaternion.copy()
    bpy.context.view_layer.update()


def add_ai_care_blendshapes(scene) -> list[str]:
    """Add clean additive AI Care shape keys on Head derived from real EA_* basis deltas."""
    head = scene.objects.get("Head")
    if not head or not head.data.shape_keys:
        return []
    keys = head.data.shape_keys.key_blocks
    basis = keys["Basis"]
    n_verts = len(basis.data)
    base_co = np.empty(n_verts * 3, dtype=np.float32)
    basis.data.foreach_get("co", base_co)
    base_co = base_co.reshape((-1, 3))
    mw = np.asarray(head.matrix_world, dtype=np.float32)
    world_co = base_co @ mw[:3, :3].T + mw[:3, 3]

    def delta_of(name: str) -> np.ndarray:
        kb = keys.get(name)
        if kb is None:
            return np.zeros_like(base_co)
        arr = np.empty(n_verts * 3, dtype=np.float32)
        kb.data.foreach_get("co", arr)
        return arr.reshape((-1, 3)) - base_co

    def upsert_key(name: str, delta: np.ndarray) -> None:
        kb = keys.get(name) or head.shape_key_add(name=name, from_mix=False)
        kb.value = 0.0
        kb.slider_min = 0.0
        kb.slider_max = 1.0
        kb.data.foreach_set("co", (base_co + delta).astype(np.float32).ravel())

    wx, wy, wz = world_co[:, 0], world_co[:, 1], world_co[:, 2]
    d_aa = delta_of("EA_aa")
    d_oh = delta_of("EA_oh")
    d_ou = delta_of("EA_ou")
    d_blink = delta_of("EA_blink")
    d_happy_eye = delta_of("EA_happy_eye")
    d_happy_mouth = delta_of("EA_happy_mouth")
    d_brow_happy = delta_of("EA_brow_happy")
    d_brow_surp = delta_of("EA_brow_surprised")
    d_surp_eye = delta_of("EA_surprised_eye")

    # 1. Mouth_Gulp_Open: clean rounded open mouth (keep tongue inside mouth — no overshoot!).
    is_tongue = np.zeros(n_verts, dtype=bool)
    tongue_slot = head.data.materials.find("DeepSeek_Mouth_Tongue")
    if tongue_slot >= 0:
        for p in head.data.polygons:
            if p.material_index == tongue_slot:
                for vi in p.vertices:
                    is_tongue[vi] = True
    gulp_delta = d_aa * 0.56 + d_oh * 0.16
    gulp_delta[is_tongue] *= 0.35
    upsert_key("Mouth_Gulp_Open", gulp_delta)

    # 2. Cheek_Puff_Chew: plump chewing cheeks + cute tucked closed mouth.
    cheek_r = np.exp(-((np.abs(wx) - 0.044) / 0.022) ** 2 - ((wz - 1.388) / 0.022) ** 2)
    cheek_front = np.clip((-0.018 - wy) / 0.040, 0.0, 1.0)
    puff_world = np.zeros_like(world_co)
    puff_world[:, 0] = np.sign(wx) * 0.0125 * cheek_r * cheek_front
    puff_world[:, 1] = -0.0070 * cheek_r * cheek_front
    upsert_key("Cheek_Puff_Chew", puff_world @ np.linalg.inv(mw[:3, :3]).T + d_ou * 0.25)

    # 3. Eye_Peek_Curious: curious wide left eye + subtle asymmetric brow raise.
    left_mask = np.clip((wx + 0.012) / 0.028, 0.0, 1.0)[:, None]
    upsert_key("Eye_Peek_Curious", d_surp_eye * (0.30 + 0.70 * left_mask) + d_brow_surp * (0.35 + 0.45 * left_mask))

    # 4. Eye_Happy_Arc: unmistakable joyful smiling crescent eyes + gentle happy smile.
    upsert_key("Eye_Happy_Arc", d_happy_eye * 1.0 + d_blink * 0.30 + d_brow_happy * 0.55 + d_happy_mouth * 0.45)

    head.data.update()
    return ["Mouth_Gulp_Open", "Cheek_Puff_Chew", "Eye_Peek_Curious", "Eye_Happy_Arc"]


def render_desktop_320(scene, out_dir: Path, width: int = 320) -> None:
    cam = scene.camera
    cam.rotation_mode = "XYZ"
    cam.data.type = "ORTHO"
    cam.data.sensor_fit = "VERTICAL"
    cam.data.ortho_scale = 1.78
    scene.render.resolution_x = round(width * 0.72)
    scene.render.resolution_y = width
    ray = Vector((math.sin(math.radians(28)), -math.cos(math.radians(28)), 0.0))
    cam.location = Vector((0.0, 0.16, 0.826)) + ray * 4.0
    cam.rotation_euler = (-ray).to_track_quat("-Z", "Y").to_euler()
    scene.render.filepath = str(out_dir / "desktop-320.png")
    bpy.ops.render.render(write_still=True)


def render_expressions(scene, out_dir: Path, width: int = 448) -> None:
    head = scene.objects.get("Head")
    if not head or not head.data.shape_keys:
        return
    keys = head.data.shape_keys.key_blocks
    cam = scene.camera
    cam.rotation_mode = "XYZ"
    cam.data.type = "ORTHO"
    cam.data.sensor_fit = "VERTICAL"
    cam.data.ortho_scale = 0.36
    scene.render.resolution_x = scene.render.resolution_y = width
    ray = Vector((math.sin(math.radians(8)), -math.cos(math.radians(8)), 0.0))
    cam.location = Vector((0.0, -0.02, 1.430)) + ray * 4.0
    cam.rotation_euler = (-ray).to_track_quat("-Z", "Y").to_euler()

    names = ("Mouth_Gulp_Open", "Cheek_Puff_Chew", "Eye_Peek_Curious", "Eye_Happy_Arc")
    tmp_paths = []
    for name in names:
        for kn in names:
            if kn in keys:
                keys[kn].value = 1.0 if kn == name else 0.0
        p = out_dir / f"_expr_{name}.png"
        scene.render.filepath = str(p)
        bpy.ops.render.render(write_still=True)
        tmp_paths.append(p)
    for kn in names:
        if kn in keys:
            keys[kn].value = 0.0

    imgs = [bpy.data.images.load(str(p), check_existing=False) for p in tmp_paths]
    w, h = imgs[0].size[0], imgs[0].size[1]
    sheet = bpy.data.images.new("expressions_sheet", width=w * 2, height=h * 2, alpha=True)
    canvas = np.zeros((h * 2, w * 2, 4), dtype=np.float32)
    for img, (ox, oy) in zip(imgs, ((0, h), (w, h), (0, 0), (w, 0))):
        buf = np.empty(w * h * 4, dtype=np.float32)
        img.pixels.foreach_get(buf)
        canvas[oy : oy + h, ox : ox + w, :] = buf.reshape((h, w, 4))
    sheet.pixels.foreach_set(canvas.ravel())
    sheet.filepath_raw = str(out_dir / "expressions.png")
    sheet.file_format = "PNG"
    sheet.save()
    for img in imgs:
        bpy.data.images.remove(img)
    bpy.data.images.remove(sheet)
    for p in tmp_paths:
        p.unlink(missing_ok=True)


def _fill_transparent_bake_pixels(image) -> None:
    w, h = image.size[0], image.size[1]
    if w <= 0 or h <= 0:
        return
    arr = np.empty(w * h * 4, dtype=np.float32)
    image.pixels.foreach_get(arr)
    rgba = arr.reshape((h, w, 4))
    valid = rgba[:, :, 3] > 0.05
    if not np.any(valid):
        return
    if not np.all(valid):
        rgb = rgba[:, :, :3].copy()
        median_rgb = np.median(rgb[valid], axis=0)
        filled = valid.copy()
        for _ in range(8):
            missing = ~filled
            if not np.any(missing):
                break
            acc = np.zeros_like(rgb)
            cnt = np.zeros((h, w), dtype=np.float32)
            for dy, dx in ((-1, 0), (1, 0), (0, -1), (0, 1)):
                sv = np.roll(filled, shift=(dy, dx), axis=(0, 1))
                sc = np.roll(rgb, shift=(dy, dx), axis=(0, 1))
                if dy == 1:
                    sv[0, :] = False
                elif dy == -1:
                    sv[-1, :] = False
                if dx == 1:
                    sv[:, 0] = False
                elif dx == -1:
                    sv[:, -1] = False
                acc[sv] += sc[sv]
                cnt[sv] += 1.0
            grow = missing & (cnt > 0.0)
            if not np.any(grow):
                break
            rgb[grow] = acc[grow] / cnt[grow, None]
            filled |= grow
        rgb[~filled] = median_rgb
        rgba[:, :, :3] = rgb
    rgba[:, :, 3] = 1.0
    image.pixels.foreach_set(rgba.ravel())
    image.update()


def _pack_image_as_jpeg(image) -> None:
    fd, tmp_name = tempfile.mkstemp(suffix=".jpg")
    os.close(fd)
    try:
        image.filepath_raw = tmp_name
        image.file_format = "JPEG"
        image.save()
        image.pack()
    finally:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass


def _rebuild_principled(mat, *, base_color=(1, 1, 1, 1), image=None, vcol=None,
                        roughness=0.72, metallic=0.0, emission_strength=0.22) -> None:
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Metallic"].default_value = metallic
    bsdf.inputs["Roughness"].default_value = roughness
    if "Emission Strength" in bsdf.inputs:
        bsdf.inputs["Emission Strength"].default_value = emission_strength
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    if image is not None:
        tex = nt.nodes.new("ShaderNodeTexImage")
        tex.image = image
        nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
        if "Emission Color" in bsdf.inputs and emission_strength > 0:
            nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
    elif vcol is not None:
        vc = nt.nodes.new("ShaderNodeVertexColor")
        vc.layer_name = vcol
        nt.links.new(vc.outputs["Color"], bsdf.inputs["Base Color"])
        if "Emission Color" in bsdf.inputs and emission_strength > 0:
            nt.links.new(vc.outputs["Color"], bsdf.inputs["Emission Color"])
    else:
        bsdf.inputs["Base Color"].default_value = base_color
        if "Emission Color" in bsdf.inputs and emission_strength > 0:
            bsdf.inputs["Emission Color"].default_value = base_color
    if hasattr(mat, "use_backface_culling"):
        mat.use_backface_culling = False


def _bake_material_emit(mat, users: list, tex_size: int) -> None:
    for obj in users:
        if len(obj.data.uv_layers) == 0:
            bpy.ops.object.select_all(action="DESELECT")
            obj.select_set(True)
            bpy.context.view_layer.objects.active = obj
            obj.data.uv_layers.new(name="UVMap")
            bpy.ops.object.mode_set(mode="EDIT")
            bpy.ops.mesh.select_all(action="SELECT")
            bpy.ops.uv.smart_project(angle_limit=1.15192, island_margin=0.02)
            bpy.ops.object.mode_set(mode="OBJECT")

    temps = []
    for src in users:
        dup = src.copy()
        dup.data = src.data.copy()
        dup.modifiers.clear()
        if dup.data.shape_keys:
            dup.shape_key_clear()
        while len(dup.data.uv_layers) > 1:
            first_name = dup.data.uv_layers[0].name
            for uv in list(dup.data.uv_layers):
                if uv.name != first_name:
                    dup.data.uv_layers.remove(uv)
                    break
        bpy.context.scene.collection.objects.link(dup)
        temps.append(dup)

    nt = mat.node_tree
    out_node = next((n for n in nt.nodes if n.type == "OUTPUT_MATERIAL"), None)
    em_node = next((n for n in nt.nodes if n.type == "EMISSION"), None)
    if out_node and em_node:
        for l in list(out_node.inputs["Surface"].links):
            nt.links.remove(l)
        nt.links.new(em_node.outputs["Emission"], out_node.inputs["Surface"])

    safe = "".join(c if c.isalnum() or c in "_-" else "_" for c in mat.name)[:36]
    img = bpy.data.images.new(name=f"v1_bake_{safe}", width=tex_size, height=tex_size, alpha=True)
    bake_tex = nt.nodes.new("ShaderNodeTexImage")
    bake_tex.image = img
    for n in nt.nodes:
        n.select = False
    bake_tex.select = True
    nt.nodes.active = bake_tex

    dummy = bpy.data.materials.new(name="__v1_bake_dummy__")
    for dup in temps:
        for i, s in enumerate(dup.data.materials):
            if s != mat:
                dup.data.materials[i] = dummy

    scene = bpy.context.scene
    prev_engine, prev_samples, prev_dev = scene.render.engine, scene.cycles.samples, scene.cycles.device
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 1
    scene.cycles.use_denoising = False
    scene.render.bake.margin = 24
    bpy.ops.object.select_all(action="DESELECT")
    for dup in temps:
        dup.select_set(True)
    bpy.context.view_layer.objects.active = temps[0]
    if len(temps) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    bpy.ops.object.bake(type="EMIT", margin=24, use_clear=True)
    _fill_transparent_bake_pixels(img)
    _pack_image_as_jpeg(img)
    bpy.data.objects.remove(joined, do_unlink=True)
    bpy.data.materials.remove(dummy, do_unlink=True)
    scene.render.engine, scene.cycles.samples, scene.cycles.device = prev_engine, prev_samples, prev_dev

    is_shoe = "patent shoes" in mat.name.lower()
    _rebuild_principled(
        mat,
        image=img,
        roughness=0.14 if is_shoe else 0.72,
        metallic=0.12 if is_shoe else 0.0,
        emission_strength=0.18 if is_shoe else 0.24,
    )


def export_glb(output_glb: Path, max_tex_size: int = 1024) -> None:
    output_glb.parent.mkdir(parents=True, exist_ok=True)
    for obj in list(bpy.data.objects):
        if obj.type in {"CAMERA", "LIGHT"} or (obj.type == "MESH" and obj.hide_render):
            bpy.data.objects.remove(obj, do_unlink=True)

    for obj in list(bpy.data.objects):
        if obj.type == "MESH" and not obj.data.shape_keys:
            mods = [m.name for m in obj.modifiers if m.type != "ARMATURE" and m.show_render]
            if mods:
                bpy.ops.object.select_all(action="DESELECT")
                obj.select_set(True)
                bpy.context.view_layer.objects.active = obj
                for mn in mods:
                    try:
                        bpy.ops.object.modifier_apply(modifier=mn)
                    except RuntimeError:
                        pass

    for img in bpy.data.images:
        w, h = img.size[0], img.size[1]
        if w > max_tex_size or h > max_tex_size:
            sc = max_tex_size / float(max(w, h))
            img.scale(max(1, int(round(w * sc))), max(1, int(round(h * sc))))
            img.update()

    users_map: dict = {}
    for obj in bpy.data.objects:
        if obj.type == "MESH" and obj.data and not obj.hide_render:
            for slot in obj.material_slots:
                if slot.material and obj not in users_map.setdefault(slot.material, []):
                    users_map[slot.material].append(obj)

    for mat, users in list(users_map.items()):
        if not mat.node_tree:
            continue
        types = {n.type for n in mat.node_tree.nodes}
        if "BSDF_PRINCIPLED" in types and "EMISSION" not in types and "MIX_RGB" not in types:
            continue
        if "MIX_RGB" in types and "TEX_IMAGE" not in types and "ATTRIBUTE" not in types:
            col = tuple(next(n for n in mat.node_tree.nodes if n.type == "MIX_RGB").inputs["Color2"].default_value)
            _rebuild_principled(mat, base_color=col, roughness=0.58, emission_strength=0.22)
            continue
        if "EMISSION" in types and "TEX_IMAGE" not in types and "VERTEX_COLOR" in types and "LAYER_WEIGHT" not in types:
            vc = next(n for n in mat.node_tree.nodes if n.type == "VERTEX_COLOR")
            _rebuild_principled(mat, vcol=vc.layer_name or "", roughness=0.62, emission_strength=0.0)
            continue
        if "EMISSION" in types:
            small = "whale tail" in mat.name.lower() or "patent shoes" in mat.name.lower()
            _bake_material_emit(mat, users, tex_size=512 if small else max_tex_size)

    bpy.ops.export_scene.gltf(
        filepath=str(output_glb.resolve()),
        export_format="GLB",
        export_image_format="AUTO",
        export_image_quality=88,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_unused_images=False,
        export_unused_textures=False,
        export_vertex_color="ACTIVE",
        export_all_vertex_colors=False,
        export_cameras=False,
        export_lights=False,
        use_renderable=True,
        export_yup=True,
        export_animations=False,
        export_skins=True,
        export_morph=True,
        export_morph_normal=False,
        export_morph_tangent=False,
        export_try_sparse_sk=True,
        export_try_omit_sparse_sk=True,
        export_def_bones=False,
    )


def build_v1_scene(source_blend: Path, width: int, samples: int, gpu: bool):
    if not bpy.app.background:
        raise RuntimeError("Use an independent Blender background process")
    bpy.ops.wm.open_mainfile(filepath=str(source_blend.resolve()), load_ui=False, use_scripts=False)
    scene = bpy.context.scene
    profile = MatureV1Profile()
    rig, tail, face, basis = studio.setup(scene, True, width, samples, original=True, gpu=gpu)
    profile.fit_skeleton(rig, studio.CHAIN, studio.LEAVES)
    profile.build(tail, studio.CHAIN, studio.LEAVES)
    studio.detail(scene, rig, basis)
    studio.refit(scene, rig)
    for name in studio.CHAIN + studio.LEAVES:
        bone = rig.pose.bones[name]
        bone.matrix_basis = Matrix.Identity(4)
        basis[name] = bone.rotation_quaternion.copy()
    bpy.context.view_layer.update()
    refine_rear_lining(scene)
    fix_shin_shoes_and_lace(scene)
    polish_ahoge_and_front_hair(scene)
    separate_hand_fingers(rig, basis)
    added_keys = add_ai_care_blendshapes(scene)
    bpy.context.view_layer.update()
    return scene, rig, tail, face, basis, added_keys


def main() -> int:
    argv = sys.argv[sys.argv.index("--") + 1 :] if "--" in sys.argv else []
    parser = argparse.ArgumentParser(description="Upgrade sculpted Mature Aqua .blend to v1")
    parser.add_argument("--source", type=Path, default=DEFAULT_SOURCE)
    parser.add_argument("--width", type=int, default=768)
    parser.add_argument("--samples", type=int, default=14)
    parser.add_argument("--gpu", action="store_true")
    parser.add_argument("--model-dir", type=Path, default=DEFAULT_MODEL_DIR)
    parser.add_argument("--review-dir", type=Path, default=DEFAULT_REVIEW_DIR)
    parser.add_argument("--skip-render", action="store_true")
    parser.add_argument("--skip-glb", action="store_true")
    parser.add_argument("--max-tex-size", type=int, default=1024)
    args = parser.parse_args(argv)
    if not args.source.is_file():
        raise FileNotFoundError(f"Source blend not found: {args.source}")

    args.model_dir.mkdir(parents=True, exist_ok=True)
    args.review_dir.mkdir(parents=True, exist_ok=True)
    studio.OUT = args.review_dir
    scene, rig, tail, face, basis, added_keys = build_v1_scene(args.source, args.width, args.samples, args.gpu)

    blend_path = args.model_dir / "aqua_mature_v1.blend"
    bpy.ops.wm.save_as_mainfile(filepath=str(blend_path.resolve()), copy=True, compress=True)
    print(json.dumps({
        "saved_blend": blend_path.name,
        "bones": len(rig.data.bones),
        "tail_verts": len(tail.data.vertices),
        "added_care_keys": added_keys,
        "head_shape_keys": len(bpy.data.objects["Head"].data.shape_keys.key_blocks),
    }))
    if not args.skip_render:
        studio.render(scene, tail, ["front", "angle", "side", "back-angle", "rear", "hero"], args.width)
        studio.render_waist(scene, args.width)
        render_desktop_320(scene, args.review_dir, 320)
        render_expressions(scene, args.review_dir, 448)
    if not args.skip_glb:
        bpy.ops.wm.open_mainfile(filepath=str(blend_path.resolve()), load_ui=False, use_scripts=False)
        glb_path = args.model_dir / "aqua_mature_v1.glb"
        export_glb(glb_path, max_tex_size=args.max_tex_size)
        print(json.dumps({"exported_glb": glb_path.name, "bytes": glb_path.stat().st_size}))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
