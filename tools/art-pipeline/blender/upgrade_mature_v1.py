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
from pathlib import Path

import bpy
import numpy as np
from mathutils import Matrix, Vector

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))

import mature_06 as studio  # noqa: E402
from bloomers_v1 import build_bloomers_and_tail_hole  # noqa: E402
from glb_bake_utils import export_clean_glb  # noqa: E402
from mature_caudal import smooth  # noqa: E402
from mature_tail_v2 import build_mature_tail_v2  # noqa: E402
from mature_waist_06 import LINING, SASH  # noqa: E402

REPO_ROOT = HERE.parents[2]
DEFAULT_SOURCE = (
    Path(env_src)
    if (env_src := os.environ.get("AQUA_MATURE_SOURCE"))
    else REPO_ROOT / ".local/source-assets/blender/Aqua_成熟版.blend"
)
DEFAULT_MODEL_DIR = REPO_ROOT / ".local/models/mature_v1"
DEFAULT_REVIEW_DIR = REPO_ROOT / ".local/reviews/tail-11/mature"


def tailor_mature_skirt(scene) -> dict:
    """Non-destructively raise Mature's knee-length skirt hem to 4K mid-thigh (~37-39%H) and tuck the
    rear tent flare inward so the proud upper whale-tail root S-curve emerges cleanly in Side 90°.

    Applies ONE continuous C1 ambient-space field across all draped overskirt, gathered ivory/lavender
    lace ruffle, and pleated rear lining meshes — preserving ALL live rig weights, UVs, and gold embroidery.
    """
    skirt_names = (
        "Aqua | Draped skirt left",
        "Aqua | Draped skirt right",
        "Aqua | Draped skirt left | inner gathered lavender",
        "Aqua | Draped skirt left | outer gathered ivory",
        "Aqua | Draped skirt right | inner gathered lavender",
        "Aqua | Draped skirt right | outer gathered ivory",
        LINING,
    )
    z_waist = 1.042
    z_hem_old = 0.409
    z_span = z_waist - z_hem_old
    moved = 0
    for name in skirt_names:
        obj = scene.objects.get(name)
        if obj is None or obj.type != "MESH":
            continue
        mesh = obj.data
        n_v = len(mesh.vertices)
        if n_v == 0:
            continue
        mw = np.asarray(obj.matrix_world, dtype=np.float64)
        inv = np.asarray(obj.matrix_world.inverted(), dtype=np.float64)
        raw = np.empty(n_v * 3, dtype=np.float32)
        mesh.vertices.foreach_get("co", raw)
        pts = raw.reshape((-1, 3)).astype(np.float64)
        w = pts @ mw[:3, :3].T + mw[:3, 3]

        x = w[:, 0].copy()
        y = w[:, 1].copy()
        z = w[:, 2].copy()

        # 1. Smooth C1 monotone bell-cone hem lift pinned at waist (z=1.042):
        #    Front hem lifts gently to ~548mm (~35%H matching 4K mid-thigh front hem),
        #    while rear hem rises smoothly diagonally to ~592mm (~37.5%H) framing the emerging upper tail root!
        t_down = np.clip((z_waist - z) / z_span, 0.0, 1.0)
        wy_rear = np.clip((y - 0.035) / 0.140, 0.0, 1.0)
        wy_rear = wy_rear * wy_rear * (3.0 - 2.0 * wy_rear)
        z_new = z + (0.138 + 0.046 * wy_rear) * (t_down ** 1.45)

        # 2. Strictly monotonic C1 rear tent-flare tuck starting smoothly from the waist (t_down=0):
        #    Compresses excess rear flare (y > 0.115) smoothly so sk_back increases strictly monotonically
        #    from 133mm at waist to ~235-240mm at hem (ZERO crumpled upper dent/reversal, front y<=0.035 untouched!)
        rear_excess = np.maximum(0.0, y - 0.115)
        tuck_frac = 0.50 * (t_down ** 0.85) * wy_rear
        y_new = y - rear_excess * tuck_frac

        # 3. Gentle lateral wrap ONLY around the broadest upper tail root (z in [0.74, 0.92]) so the lower
        #    skirt panels drape snugly alongside the thighs & tail in Rear 180° (ZERO bare-thigh slit gap!).
        if name != LINING:
            side_sign = -1.0 if "left" in name else 1.0
            rear_slit = np.clip((y - 0.110) / 0.095, 0.0, 1.0) * wy_rear
            near_mid = np.exp(-((x / 0.145) ** 2))
            z_upper_root = np.clip((z_new - 0.720) / 0.080, 0.0, 1.0) * np.clip((0.955 - z_new) / 0.070, 0.0, 1.0)
            x_new = x + side_sign * 0.012 * rear_slit * near_mid * z_upper_root
        else:
            # Keep pleated rear lining cleanly tucked inside raised skirt hem & behind bloomers (never peeking above tail)
            z_new = np.clip(z_new, 0.675, 0.915)
            y_new = np.minimum(y_new, 0.138)
            x_new = x * 0.92

        w_new = np.column_stack([x_new, y_new, z_new])
        loc_new = (w_new @ inv[:3, :3].T + inv[:3, 3]).astype(np.float32)
        mesh.vertices.foreach_set("co", loc_new.ravel())
        mesh.update()
        moved += n_v

    bpy.context.view_layer.update()
    return {"tailored_skirt_verts": moved}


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
    """Clone atlas and harmonize cool purple-grey blotches on shin/ankle skin UVs without darkening fair peach tone."""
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
        if not (0.085 <= ctr.z <= 0.80):
            continue
        uvs = np.array([uv_layer[li].uv[:] for li in p.loop_indices], dtype=np.float32)
        u0, u1 = max(0, int(np.floor(uvs[:, 0].min() * w)) - 1), min(w - 1, int(np.ceil(uvs[:, 0].max() * w)) + 1)
        v0, v1 = max(0, int(np.floor(uvs[:, 1].min() * h)) - 1), min(h - 1, int(np.ceil(uvs[:, 1].max() * h)) + 1)
        patch = rgba[v0 : v1 + 1, u0 : u1 + 1]
        # Below z=0.30 mask ONLY bright skin texels (never dark navy shoe leather or gold buckles!).
        # Above z=0.30 all polygons in this slot are pure thigh/calf skin, so clean dark baked skirt-shadow streaks too!
        if ctr.z >= 0.30:
            is_bright = np.ones(patch.shape[:2], dtype=bool)
        else:
            is_bright = (patch[:, :, 0] > 0.44) | ((patch[:, :, 2] > 0.50) & (patch[:, :, 0] > 0.34))
        mask[v0 : v1 + 1, u0 : u1 + 1] |= is_bright
        # Sample target fair peach-ivory tone strictly from the upper/mid shin (never near shoe buckles!).
        if 0.28 <= ctr.z <= 0.56:
            for u, v in uvs:
                r, g, b = rgba[min(h - 1, max(0, int(v * h))), min(w - 1, max(0, int(u * w))), :3]
                if r > 0.84 and g > 0.68 and b > 0.60 and r > b * 1.05:
                    warm_samples.append((r, g, b))

    # Keep bright luminous anime porcelain-peach tone matching Mature's hands & face!
    target_skin = (
        np.percentile(np.array(warm_samples, dtype=np.float32), 75, axis=0)
        if warm_samples
        else np.array([0.97, 0.83, 0.78], dtype=np.float32)
    )
    target_skin = np.maximum(target_skin, np.array([0.95, 0.80, 0.75], dtype=np.float32))
    region = rgba[mask]
    r, b = region[:, 0], region[:, 2]
    cool_ratio = np.clip((b - r * 0.92) / 0.12, 0.0, 1.0)
    dark_blotch = np.clip((target_skin[0] - r - 0.04) / 0.16, 0.0, 1.0)
    blend_w = np.clip(np.maximum(cool_ratio, dark_blotch * 0.90), 0.0, 1.0)
    region[:, :3] = region[:, :3] * (1.0 - blend_w[:, None] * 0.94) + target_skin[None, :] * (blend_w[:, None] * 0.94)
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


def _rebuild_toon_silk_emission(mat, shadow_rgb, light_rgb, rim_rgb=(0.40, 0.42, 0.68)) -> None:
    """Replace noisy Principled BSDF on waist bow knot with harmonious soft-shaded toon satin."""
    if not mat or not mat.node_tree:
        return
    nt = mat.node_tree
    nt.nodes.clear()
    geom = nt.nodes.new("ShaderNodeNewGeometry")
    dot = nt.nodes.new("ShaderNodeVectorMath")
    dot.operation = "DOT_PRODUCT"
    nt.links.new(geom.outputs["Normal"], dot.inputs[0])
    dot.inputs[1].default_value = Vector((-0.42, -0.60, 0.68)).normalized()
    ramp = nt.nodes.new("ShaderNodeMapRange")
    ramp.clamp = True
    ramp.interpolation_type = "SMOOTHSTEP"
    nt.links.new(dot.outputs["Value"], ramp.inputs["Value"])
    ramp.inputs["From Min"].default_value = -0.30
    ramp.inputs["From Max"].default_value = 0.72
    mix = nt.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    nt.links.new(ramp.outputs["Result"], mix.inputs[0])
    mix.inputs[6].default_value = (*shadow_rgb, 1.0)
    mix.inputs[7].default_value = (*light_rgb, 1.0)
    facing = nt.nodes.new("ShaderNodeVectorMath")
    facing.operation = "DOT_PRODUCT"
    nt.links.new(geom.outputs["Normal"], facing.inputs[0])
    nt.links.new(geom.outputs["Incoming"], facing.inputs[1])
    rim_r = nt.nodes.new("ShaderNodeMapRange")
    rim_r.clamp = True
    nt.links.new(facing.outputs["Value"], rim_r.inputs["Value"])
    rim_r.inputs["From Min"].default_value = 0.04
    rim_r.inputs["From Max"].default_value = 0.24
    rim_r.inputs["To Min"].default_value = 0.50
    rim_r.inputs["To Max"].default_value = 0.0
    edge = nt.nodes.new("ShaderNodeMix")
    edge.data_type = "RGBA"
    nt.links.new(rim_r.outputs["Result"], edge.inputs[0])
    nt.links.new(mix.outputs[2], edge.inputs[6])
    edge.inputs[7].default_value = (*rim_rgb, 1.0)
    em = nt.nodes.new("ShaderNodeEmission")
    em.inputs["Strength"].default_value = 1.0
    nt.links.new(edge.outputs[2], em.inputs["Color"])
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    nt.links.new(em.outputs["Emission"], out.inputs["Surface"])
    mat.pass_index = 3
    mat.cycles.emission_sampling = "NONE"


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
            _set_mix_or_bsdf_color(mat, (0.99, 0.99, 1.0))
            _recolor_emission(mat, (1.08, 1.11, 1.04))
        elif mat.name.startswith("Aqua Mature | lavender underskirt organza"):
            _set_mix_or_bsdf_color(mat, (0.88, 0.89, 0.99))
            _recolor_emission(mat, (1.10, 1.14, 1.04))
        elif mat.name == "Waist bow | ivory satin":
            _rebuild_toon_silk_emission(mat, (0.76, 0.72, 0.93), (0.97, 0.95, 1.00), (0.42, 0.40, 0.66))
        elif mat.name == "Waist bow | binding shadows":
            _rebuild_toon_silk_emission(mat, (0.64, 0.61, 0.85), (0.86, 0.83, 0.96), (0.36, 0.35, 0.60))
    _recolor_emission(bpy.data.materials.get("Material_accessories"), (1.22, 1.26, 1.08))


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
    gulp_delta = d_aa * 0.88 + d_oh * 0.22
    gulp_delta[is_tongue] *= 0.40
    upsert_key("Mouth_Gulp_Open", gulp_delta)

    # 2. Cheek_Puff_Chew: broad soft cute chewing cheeks (zero outline crease / hair clip) + puckered mouth!
    cheek_r = np.exp(-((np.abs(wx) - 0.036) / 0.032) ** 2 - ((wz - 1.382) / 0.030) ** 2)
    cheek_front = np.clip((-0.010 - wy) / 0.048, 0.0, 1.0)
    puff_world = np.zeros_like(world_co)
    puff_world[:, 0] = np.sign(wx) * 0.0085 * cheek_r * cheek_front
    puff_world[:, 1] = -0.0095 * cheek_r * cheek_front
    puff_world[:, 2] = 0.0010 * cheek_r * cheek_front
    upsert_key("Cheek_Puff_Chew", puff_world @ np.linalg.inv(mw[:3, :3]).T + d_ou * 0.65)

    # 3. Eye_Peek_Curious: unmistakable wide curious gaze + arched brows + cute slight 'o' mouth!
    left_mask = np.clip((wx + 0.012) / 0.028, 0.0, 1.0)[:, None]
    upsert_key(
        "Eye_Peek_Curious",
        d_surp_eye * (0.90 + 0.45 * left_mask)
        + d_brow_surp * (0.95 + 0.45 * left_mask)
        + d_oh * 0.48,
    )

    # 4. Eye_Happy_Arc: unmistakable joyful closed anime crescent smiling eyes (^ ^) + gentle smile.
    upsert_key("Eye_Happy_Arc", d_blink * 0.94 + d_happy_eye * 1.15 + d_brow_happy * 0.65 + d_happy_mouth * 0.55)

    # Zero all non-Basis shape keys at rest so rest pose and every BlendShape start cleanly from Basis.
    for kb in keys:
        if kb.name != "Basis":
            kb.value = 0.0
    head.active_shape_key_index = 0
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


def export_glb(output_glb: Path, max_tex_size: int = 1024) -> None:
    export_clean_glb(output_glb, max_tex_size=max_tex_size, bake_q05_keys=False)


def fix_floating_hair_bows_and_ribbons(scene) -> dict:
    """Seat floating head/ear/waist bows flush, tuck protruding back hair & flying ribbons."""
    from mathutils.bvhtree import BVHTree

    deps = bpy.context.evaluated_depsgraph_get()

    def _eval_pts_tris(obj):
        ev = obj.evaluated_get(deps)
        me = ev.to_mesh()
        try:
            me.calc_loop_triangles()
            n = len(me.vertices)
            co = np.empty(n * 3, dtype=np.float32)
            me.vertices.foreach_get("co", co)
            pts = co.reshape((-1, 3)).astype(np.float64)
            m = np.asarray(ev.matrix_world, dtype=np.float64)
            w = pts @ m[:3, :3].T + m[:3, 3]
            tris = [(int(t.vertices[0]), int(t.vertices[1]), int(t.vertices[2])) for t in me.loop_triangles]
            return w, tris
        finally:
            ev.to_mesh_clear()

    def _shift_mesh_world(obj, d_world: Vector) -> None:
        if obj is None or obj.type != "MESH":
            return
        inv3 = obj.matrix_world.to_3x3().inverted()
        d_loc = inv3 @ d_world
        for v in obj.data.vertices:
            v.co += d_loc
        obj.data.update()

    # 1. Seat floating Rear Hair Bow (`M braided crown back satin | *`, was 8.4mm floating!) flush onto Hair braid
    for obj in scene.objects:
        if obj.type == "MESH" and obj.name.startswith("M braided crown back satin"):
            _shift_mesh_world(obj, Vector((0.0, -0.022, -0.002)))

    # 2. Seat floating Left & Right Cerulean Ear Bows (`M cerulean L/R`, were 5.4mm floating!) flush onto hair/ear root
    for obj in scene.objects:
        if obj.type == "MESH" and obj.name.startswith("M cerulean L"):
            _shift_mesh_world(obj, Vector((0.016, 0.012, -0.002)))
        elif obj.type == "MESH" and obj.name.startswith("M cerulean R"):
            _shift_mesh_world(obj, Vector((-0.016, 0.012, -0.002)))

    # 3. Seat floating lower back hair chunks (`Spring_13/14`) snugly into `Spring_40` curls above waist bow
    for name in ("Spring_13_hair_00025", "Spring_14_hair_00026"):
        _shift_mesh_world(scene.objects.get(name), Vector((0.0, -0.056, 0.034)))

    # 4. Snap tiny floating chest/collar hair wisps (`Spring_47/48`) directly flush onto Body surface
    body_obj = scene.objects.get("Body")
    if body_obj is not None:
        bw, btris = _eval_pts_tris(body_obj)
        bvh_body = BVHTree.FromPolygons([Vector(p) for p in bw], btris)
        for name in ("Spring_47_hair_00064", "Spring_48_hair_00065"):
            obj = scene.objects.get(name)
            if obj is None or obj.type != "MESH":
                continue
            ow, _ = _eval_pts_tris(obj)
            best_d = 999.0
            best_vec = Vector((0.0, 0.0, 0.0))
            for pt in ow:
                vp = Vector((float(pt[0]), float(pt[1]), float(pt[2])))
                loc, _, _, d = bvh_body.find_nearest(vp)
                if d is not None and d < best_d:
                    best_d = float(d)
                    best_vec = loc - vp
            if best_d > 0.0005:
                _shift_mesh_world(obj, best_vec)

    # 5. Apply a single continuous C-infinity ambient-space tuck to ALL rear hair meshes so back hair
    #    compresses smoothly from 350mm -> <=298mm (matching true 4K heel-calibrated target 304.5mm) with ZERO new gaps!
    y_start = 0.168
    y_cap = 0.298
    span = y_cap - y_start
    for obj in scene.objects:
        if obj.type != "MESH" or "hair" not in obj.name.lower() or obj.name == "Spring_35_hair_00050":
            continue
        mw = np.asarray(obj.matrix_world, dtype=np.float64)
        inv = np.asarray(obj.matrix_world.inverted(), dtype=np.float64)
        n = len(obj.data.vertices)
        co = np.empty(n * 3, dtype=np.float32)
        obj.data.vertices.foreach_get("co", co)
        pts = co.reshape((-1, 3)).astype(np.float64)
        w = pts @ mw[:3, :3].T + mw[:3, 3]
        mask = w[:, 1] > y_start
        if np.any(mask):
            excess = w[mask, 1] - y_start
            w[mask, 1] = y_start + span * np.tanh(excess / 0.175)
            new_loc = (w @ inv[:3, :3].T + inv[:3, 3]).astype(np.float32)
            obj.data.vertices.foreach_set("co", new_loc.ravel())
            obj.data.update()

    # 6. Tuck `06 | Rear waist wrap` upper lip slightly below bow loops, widen loops gently, and
    #    re-drape flying waist ribbons (`Spring_63/64`, was 384mm!) gracefully along the sleeker tail flanks!
    wrap = scene.objects.get(SASH)
    if wrap is not None and wrap.type == "MESH":
        inv = wrap.matrix_world.inverted()
        for v in wrap.data.vertices:
            p = wrap.matrix_world @ v.co
            if p.z > 1.036:
                p.z = 1.036 + (p.z - 1.036) * 0.25
                v.co = inv @ p
        wrap.data.update()

    for name in ("Spring_61_ribbon_left_loop", "Spring_62_ribbon_right_loop"):
        obj = scene.objects.get(name)
        if obj is None or obj.type != "MESH":
            continue
        inv = obj.matrix_world.inverted()
        for v in obj.data.vertices:
            p = obj.matrix_world @ v.co
            # Keep inner knot contact pinned while gently widening outer bow silhouette toward 4K proportion
            if abs(p.x) > 0.016:
                p.x = math.copysign(0.016 + (abs(p.x) - 0.016) * 1.38, p.x)
            if p.y > 0.175:
                p.y = 0.175 + (p.y - 0.175) * 0.72
            v.co = inv @ p
        obj.data.update()

    for name in ("Spring_63_ribbon_left_tail", "Spring_64_ribbon_right_tail"):
        obj = scene.objects.get(name)
        if obj is None or obj.type != "MESH":
            continue
        inv = obj.matrix_world.inverted()
        for v in obj.data.vertices:
            p = obj.matrix_world @ v.co
            if p.y > 0.160:
                ex = p.y - 0.160
                # Drape cleanly OVER the outer flanks of the emerging upper tail (never slicing through the blue tail!)
                p.y = 0.160 + 0.105 * math.tanh(ex / 0.155)
                p.z -= 0.015 * min(1.0, ex / 0.18)
            if abs(p.x) > 0.025 and p.z < 0.96:
                t_low = min(1.0, max(0.0, (0.96 - p.z) / 0.22))
                p.x = math.copysign(abs(p.x) + 0.024 * (t_low ** 1.15), p.x)
            v.co = inv @ p
        obj.data.update()

    # 7. Seat floating `Mature waist bow | folded silk knot` (was 18.05mm floating!) flush onto wrap & loops!
    bpy.context.view_layer.update()
    knot = scene.objects.get("Mature waist bow | folded silk knot")
    if knot is not None and knot.type == "MESH":
        kw, _ = _eval_pts_tris(knot)
        cur_ctr = Vector(kw.mean(axis=0))
        target_ctr = Vector((0.0, 0.158, 1.021))
        _shift_mesh_world(knot, target_ctr - cur_ctr)

    bpy.context.view_layer.update()
    return {"fixed_floating_bows_and_hair": True}


def build_v1_scene(source_blend: Path, width: int, samples: int, gpu: bool, *, rounded=False, flexible=False):
    if not bpy.app.background:
        raise RuntimeError("Use an independent Blender background process")
    bpy.ops.wm.open_mainfile(filepath=str(source_blend.resolve()), load_ui=False, use_scripts=False)
    scene = bpy.context.scene
    rig, tail, face, basis = studio.setup(scene, True, width, samples, original=True, gpu=gpu)
    build_mature_tail_v2(tail, rig, studio.CHAIN, studio.LEAVES, rounded=rounded, flexible=flexible)
    studio.detail(scene, rig, basis)
    studio.refit(scene, rig)
    for name in studio.CHAIN + studio.LEAVES:
        bone = rig.pose.bones[name]
        bone.matrix_basis = Matrix.Identity(4)
        basis[name] = bone.rotation_quaternion.copy()
    bpy.context.view_layer.update()
    # Tailor draped skirt BEFORE building bloomers so bloomer clamping obeys the raised mid-thigh skirt cleanly!
    tailor_mature_skirt(scene)
    # Build bloomers & ruffled tail-hole AFTER final hip pose & skirt tailoring so inverse-LBS lands to exact mm!
    build_bloomers_and_tail_hole(rig, "mature")
    refine_rear_lining(scene)
    fix_floating_hair_bows_and_ribbons(scene)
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
    parser.add_argument("--rounded-flukes", action="store_true")
    parser.add_argument("--flexible-tail", action="store_true")
    parser.add_argument("--model-dir", type=Path, default=DEFAULT_MODEL_DIR)
    parser.add_argument("--review-dir", type=Path, default=DEFAULT_REVIEW_DIR)
    parser.add_argument("--skip-render", action="store_true")
    parser.add_argument("--skip-glb", action="store_true")
    parser.add_argument("--max-tex-size", type=int, default=1024)
    args = parser.parse_args(argv)
    args.rounded_flukes |= args.flexible_tail
    if args.rounded_flukes and args.model_dir.resolve() == DEFAULT_MODEL_DIR.resolve():
        parser.error("--rounded-flukes requires a separate --model-dir")
    if not args.source.is_file():
        raise FileNotFoundError(f"Source blend not found: {args.source}")

    args.model_dir.mkdir(parents=True, exist_ok=True)
    args.review_dir.mkdir(parents=True, exist_ok=True)
    studio.OUT = args.review_dir
    scene, rig, tail, face, basis, added_keys = build_v1_scene(
        args.source, args.width, args.samples, args.gpu, rounded=args.rounded_flukes, flexible=args.flexible_tail,
    )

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
