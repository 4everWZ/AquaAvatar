"""Non-destructive high-standard anime-game upgrade of sculpted Aqua Chibi `.blend`.

NEVER modifies `.local/source-assets/blender/` or `.local/reviews/tail-08/chibi/chibi.blend`.
Writes upgraded `.local/models/chibi_v1/aqua_chibi_v1.blend` (or `--out-blend` milestone).

Upgrades (aligned to 4K Chibi 3-view structure sheet & 5-view detail sheet):
  1. Rebuilds `Aqua Q reference caudal skin` via `chibi_tail_v2.py` into a C2-smooth,
     symmetric (0 deg yaw), zero-kink, zero-flip, zero-dorsal-fin horizontal whale tail
     with refitted real tail + fluke bones and normalized <=3-influence WebGL2 skin weights.
  2. Smoothly retracts protruding rear waist bustle (`Q05 sash`) into the fitted waist curve.
  3. Rebuilds the stiff hollow rear waist bow & pinched ribbons into a plush snowy-white
     anime maid bow with broad smoothly curving swallowtail ribbons.
  4. Purifies white lace, petticoat tiers, socks frills, and inner ear ruffles from muddy
     lilac-grey to crisp luminous snow-white with soft sky-periwinkle anime cel shadows.
  5. Gently relaxes upper arms outward (~10.5 deg) so cute fingers read cleanly from front/3/4.
  6. Adds expressive AI Care shape keys (`Mouth_Gulp_Open`, `Cheek_Puff_Chew` with sculpted
     bilateral cheek puff, `Eye_Peek_Curious`, `Eye_Happy_Arc`), keeping expression keys at 0.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import bpy
import numpy as np

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from bloomers_v1 import build_bloomers_and_tail_hole  # noqa: E402
from chibi_tail_v2 import rebuild_chibi_rear_bow, rebuild_chibi_tail_and_rig  # noqa: E402

REPO_ROOT = HERE.parents[2]
DEFAULT_SRC = REPO_ROOT / ".local" / "reviews" / "tail-08" / "chibi" / "chibi.blend"
DEFAULT_OUT = REPO_ROOT / ".local" / "models" / "chibi_v1" / "aqua_chibi_v1.blend"

BODY_NAME = "Mzkagami | Original full body, with native vertex IDs"
SASH_NAME = "Q05 sash"
ARM_NAME = "Prefab rig | 171 ordered original bind matrices"


def _fix_rear_sash_bustle() -> dict:
    """Smoothly tuck the protruding dark vertical wedge (`Q05 sash`) flush into the waist."""
    sash = bpy.data.objects.get(SASH_NAME)
    if sash is None:
        return {"skipped": True}
    pts = np.empty(len(sash.data.vertices) * 3, dtype=np.float32)
    sash.data.vertices.foreach_get("co", pts)
    pts = pts.reshape((-1, 3))
    before_max_y = float(pts[:, 1].max())
    # Tuck the protruding rear slab cleanly inside the waist band (y <= 0.054) and cap upper rear corners below bow
    mask = pts[:, 1] > 0.036
    excess = np.maximum(0.0, pts[:, 1] - 0.036)
    pts[mask, 1] = 0.036 + excess[mask] * 0.14
    rear_hi = (pts[:, 1] > 0.020) & (pts[:, 2] > 0.495)
    pts[rear_hi, 2] = 0.495 + (pts[rear_hi, 2] - 0.495) * 0.15
    sash.data.vertices.foreach_set("co", pts.ravel())
    sash.data.update()
    # Also gently ease the flat horizontal rear-skirt top shelf so it flows cleanly under the waist bow
    skirt = bpy.data.objects.get("Pleated navy overskirt • rear caudal opening")
    if skirt is not None and skirt.type == "MESH":
        s_pts = np.empty(len(skirt.data.vertices) * 3, dtype=np.float32)
        skirt.data.vertices.foreach_get("co", s_pts)
        s_pts = s_pts.reshape((-1, 3))
        inv = np.asarray(skirt.matrix_world.inverted(), dtype=np.float64)
        mw = np.asarray(skirt.matrix_world, dtype=np.float64)
        w_pts = s_pts @ mw[:3, :3].T + mw[:3, 3]
        shelf = (w_pts[:, 1] > 0.068) & (w_pts[:, 2] > 0.455) & (np.abs(w_pts[:, 0]) < 0.12)
        if np.any(shelf):
            wz = np.clip((w_pts[shelf, 2] - 0.455) / 0.042, 0.0, 1.0)
            wy = np.clip((w_pts[shelf, 1] - 0.068) / 0.065, 0.0, 1.0)
            w_pts[shelf, 2] -= 0.018 * wz * wy
            w_pts[shelf, 1] -= 0.012 * wz * wy
            new_local = w_pts @ inv[:3, :3].T + inv[:3, 3]
            skirt.data.vertices.foreach_set("co", new_local.astype(np.float32).ravel())
            skirt.data.update()
    return {
        "movedVerts": int(mask.sum()),
        "beforeMaxY": round(before_max_y, 4),
        "afterMaxY": round(float(pts[:, 1].max()), 4),
    }


def _purify_anime_whites_and_lace() -> dict:
    """Shift muddy purple-grey lace/petticoat/frill materials toward crisp luminous anime white."""
    updated = []
    # 1. Lift Q05 ivory silk (ankle sock ruffles, ear inner ruffles, underskirt) shadow tint
    for mname in ("Q05 ivory silk", "Q05 ivory silk.001"):
        mat = bpy.data.materials.get(mname)
        if not mat or not mat.node_tree:
            continue
        for node in mat.node_tree.nodes:
            if node.type == "MIX" and node.data_type == "RGBA":
                node.inputs[6].default_value = (0.84, 0.88, 0.99, 1.0)
                node.inputs[7].default_value = (1.00, 0.998, 1.00, 1.0)
                updated.append(mname)
                break

    # 2. Lift petticoat tiers and ruffle piping from dull lavender-grey to crisp snowy ivory + soft sky tint
    rgb_lifts = {
        "Petticoat | warm ivory": (0.99, 0.995, 1.00),
        "Pale lilac cloth turn 1": (0.92, 0.95, 1.00),
        "Pale lilac cloth turn 2": (0.87, 0.91, 0.99),
        "Q Front | ivory organza": (0.995, 0.995, 1.00),
        "Q Front | fold shadow": (0.82, 0.87, 0.98),
    }
    for mname, target_rgb in rgb_lifts.items():
        mat = bpy.data.materials.get(mname)
        if not mat or not mat.node_tree:
            continue
        for node in mat.node_tree.nodes:
            if node.type == "RGB":
                node.outputs[0].default_value = (*target_rgb, 1.0)
                updated.append(mname)
                break

    # 3. Directly brighten vertex-colored petticoat tiers toward luminous snowy anime white
    for oname, tint_pow, bias in (
        ("Ruffled gathered petticoat tier 1", (1.28, 1.34, 1.04), (0.14, 0.16, 0.04)),
        ("Ruffled gathered petticoat tier 2", (1.36, 1.44, 1.05), (0.18, 0.20, 0.05)),
    ):
        obj = bpy.data.objects.get(oname)
        if obj and obj.data.color_attributes:
            for ca in obj.data.color_attributes:
                arr = np.empty(len(ca.data) * 4, dtype=np.float32)
                ca.data.foreach_get("color", arr)
                rgba = arr.reshape((-1, 4))
                for ch in range(3):
                    rgba[:, ch] = np.clip(rgba[:, ch] * tint_pow[ch] + bias[ch], 0.0, 1.0)
                ca.data.foreach_set("color", rgba.ravel())
            updated.append(oname)

    # 4. Gently warm/brighten white ankle stockings on Body (`Onepiece_00_CLOTH_01`)
    sock_mat = bpy.data.materials.get("N00_010_01_Onepiece_00_CLOTH_01")
    if sock_mat and sock_mat.node_tree:
        nt = sock_mat.node_tree
        emit = next((n for n in nt.nodes if n.type == "EMISSION"), None)
        if emit and emit.inputs["Color"].is_linked:
            src = emit.inputs["Color"].links[0].from_socket
            lift = nt.nodes.new("ShaderNodeMix")
            lift.data_type = "RGBA"
            lift.blend_type = "MULTIPLY"
            lift.clamp_result = True
            lift.inputs[0].default_value = 1.0
            lift.inputs[7].default_value = (1.14, 1.15, 1.04, 1.0)
            nt.links.new(src, lift.inputs[6])
            nt.links.new(lift.outputs[2], emit.inputs["Color"])
            updated.append(sock_mat.name)

    return {"purifiedMaterials": updated}


def _relax_arms_outward() -> dict:
    """Subtly relax upper arms outward (~10.5 deg) so sculpted cute hands clear the skirt cleanly."""
    arm = bpy.data.objects.get(ARM_NAME)
    if arm is None:
        return {"skipped": True}
    adjusted = []
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="POSE")
    for bname, deg in (("J_Bip_L_UpperArm", -10.5), ("J_Bip_R_UpperArm", 10.5)):
        pb = arm.pose.bones.get(bname)
        if pb is not None:
            pb.rotation_mode = "XYZ"
            pb.rotation_euler.rotate_axis("Y", math.radians(deg))
            adjusted.append(bname)
    bpy.ops.object.mode_set(mode="OBJECT")
    return {"adjustedBones": adjusted}


def _add_ai_care_shape_keys() -> list[str]:
    """Compose 4 expressive additive AI Care shape keys on sculpted Chibi body."""
    body = bpy.data.objects.get(BODY_NAME)
    if body is None or not body.data.shape_keys:
        return []
    kbs = body.data.shape_keys.key_blocks
    n_v = len(body.data.vertices)
    basis = np.empty(n_v * 3, dtype=np.float32)
    kbs["Basis"].data.foreach_get("co", basis)
    basis = basis.reshape((-1, 3))

    # Mask facial deltas strictly to facial/eye/mouth material slots so legacy VRoid hair/ahoge
    # offsets in Basis never pull the ahoge through the white headband during expressions!
    face_skin_slots = {
        i for i, slot in enumerate(body.material_slots)
        if slot.material and slot.material.name.endswith("Face_00_SKIN")
    }
    facial_all_slots = {
        i for i, slot in enumerate(body.material_slots)
        if slot.material and any(
            slot.material.name.endswith(sfx)
            for sfx in ("Face_00_SKIN", "FaceMouth_00_FACE", "EyeIris_00_EYE", "EyeHighlight_00_EYE",
                        "EyeWhite_00_EYE", "FaceBrow_00_FACE", "FaceEyelash_00_FACE", "FaceEyeline_00_FACE")
        )
    }
    is_face_skin = np.zeros(n_v, dtype=bool)
    is_facial = np.zeros(n_v, dtype=bool)
    for poly in body.data.polygons:
        if poly.material_index in facial_all_slots:
            for vi in poly.vertices:
                is_facial[vi] = True
                if poly.material_index in face_skin_slots:
                    is_face_skin[vi] = True
    facial_mask = is_facial.astype(np.float32)[:, None]

    def _delta(name: str) -> np.ndarray:
        kb = kbs.get(name)
        if kb is None:
            return np.zeros_like(basis)
        arr = np.empty_like(basis)
        kb.data.foreach_get("co", arr.ravel())
        return (arr - basis) * facial_mask

    # Sculpt plump, soft, ROUND bilateral cheek puff strictly BELOW the lower eyelids (z < 0.772)
    bx, by, bz = basis[:, 0], basis[:, 1], basis[:, 2]
    below_eye = np.clip((0.772 - bz) / 0.022, 0.0, 1.0)
    above_chin = np.clip((bz - 0.708) / 0.022, 0.0, 1.0)
    cheek_env = (
        np.exp(-(((np.abs(bx) - 0.082) / 0.042) ** 2) - (((bz - 0.742) / 0.024) ** 2))
        * np.clip((-0.015 - by) / 0.075, 0.0, 1.0)
        * below_eye
        * above_chin
        * is_face_skin.astype(np.float32)
    )
    cheek_puff_sculpt = np.zeros_like(basis)
    cheek_puff_sculpt[:, 0] = np.sign(bx) * 0.0155 * cheek_env
    cheek_puff_sculpt[:, 1] = -0.0165 * cheek_env
    cheek_puff_sculpt[:, 2] = 0.0015 * cheek_env

    recipes = {
        "Mouth_Gulp_Open": [("jawOpen", 0.75), ("Fcl_MTH_O", 0.62), ("eyeWideLeft", 0.28), ("eyeWideRight", 0.28)],
        "Cheek_Puff_Chew": [("cheekPuff", 0.55), ("mouthPucker", 0.48), ("Fcl_MTH_Small", 0.42), ("mouthSmileLeft", 0.16), ("mouthSmileRight", 0.16)],
        "Eye_Peek_Curious": [
            ("Fcl_EYE_Surprised", 0.65),
            ("eyeWideLeft", 0.85),
            ("eyeWideRight", 0.85),
            ("Fcl_BRW_Surprised", 0.65),
            ("browInnerUp", 0.72),
            ("Fcl_MTH_Small", 0.45),
            ("Fcl_MTH_O", 0.26),
        ],
        "Eye_Happy_Arc": [("Fcl_EYE_Joy", 1.00), ("mouthSmileLeft", 0.56), ("mouthSmileRight", 0.56), ("Fcl_BRW_Joy", 0.36)],
    }

    added = []
    for key_name, terms in recipes.items():
        old = kbs.get(key_name)
        if old is not None:
            body.shape_key_remove(old)
        acc = np.zeros_like(basis)
        for src_name, w in terms:
            acc += _delta(src_name) * float(w)
        if key_name == "Cheek_Puff_Chew":
            acc += cheek_puff_sculpt
        kb = body.shape_key_add(name=key_name, from_mix=False)
        kb.data.foreach_set("co", (basis + acc).ravel())
        kb.value = 0.0
        added.append(key_name)

    # Guarantee all expression shape keys are zeroed at rest while preserving structural Q05 fit keys
    for kb in kbs:
        if kb.name == "Basis":
            continue
        if kb.name.startswith("Q05 "):
            kb.value = 1.0
        else:
            kb.value = 0.0
    body.active_shape_key_index = 0
    return added


def _tuck_protruding_rear_hair() -> dict:
    """Smoothly tuck Chibi's protruding back hair (372mm -> ~242mm) to match chibi-3view-4k.png Side 90°.

    Applies the exact same displacement across `Basis`, mesh vertices, and every shape key
    so facial expressions & Q05 structural keys stay 100% intact.
    """
    body = bpy.data.objects.get(BODY_NAME)
    if body is None or body.type != "MESH":
        return {"skipped": True}

    mats = [ms.material.name if ms.material else "" for ms in body.material_slots]
    rear_hair_slots = {i for i, mn in enumerate(mats) if mn in ("N00_000_Hair_00_HAIR_08", "N00_000_Hair_00_HAIR_09")}
    n_v = len(body.data.vertices)
    is_rear_hair = np.zeros(n_v, dtype=bool)
    for poly in body.data.polygons:
        if poly.material_index in rear_hair_slots:
            for vi in poly.vertices:
                is_rear_hair[vi] = True

    kbs = body.data.shape_keys.key_blocks if body.data.shape_keys else None
    src_co = np.empty(n_v * 3, dtype=np.float32)
    if kbs is not None and "Basis" in kbs:
        kbs["Basis"].data.foreach_get("co", src_co)
    else:
        body.data.vertices.foreach_get("co", src_co)
    pts = src_co.reshape((-1, 3)).astype(np.float64)
    mw = np.asarray(body.matrix_world, dtype=np.float64)
    inv_rot = np.linalg.inv(mw[:3, :3])
    world = pts @ mw[:3, :3].T + mw[:3, 3]

    before_max_y = float(world[is_rear_hair, 1].max()) if np.any(is_rear_hair) else 0.0
    # Smoothly compress excess rear protrusion beyond y=0.145 into [0.145, 0.244] with smooth cubic Z-fade
    # across the upper back of the head (z in [0.84, 1.02]) so there is ZERO skull-step crease!
    y_start = 0.145
    y_cap = 0.244
    mask = is_rear_hair & (world[:, 1] > y_start)
    delta_w = np.zeros_like(world)
    if np.any(mask):
        wy = world[mask, 1]
        wz = world[mask, 2]
        zt = np.clip((1.01 - wz) / 0.18, 0.0, 1.0)
        z_fade = zt * zt * (3.0 - 2.0 * zt)
        excess = wy - y_start
        span = y_cap - y_start
        y_new = y_start + span * np.tanh(excess / 0.155)
        z_lift = np.where((wz < 0.54) & (np.abs(world[mask, 0]) < 0.13), (0.54 - wz) * 0.28, 0.0)
        delta_w[mask, 1] = (y_new - wy) * z_fade
        delta_w[mask, 2] = z_lift * z_fade

    # Also tuck stray legacy `Original dress under reference-fit Q skirt` edges tucked safely inside overskirt
    old_dress_slots = {i for i, mn in enumerate(mats) if mn == "Original dress under reference-fit Q skirt"}
    is_old_dress = np.zeros(n_v, dtype=bool)
    for poly in body.data.polygons:
        if poly.material_index in old_dress_slots:
            for vi in poly.vertices:
                is_old_dress[vi] = True
    dress_mask = is_old_dress & (world[:, 1] > 0.08)
    if np.any(dress_mask):
        delta_w[dress_mask, 0] = -world[dress_mask, 0] * 0.35
        delta_w[dress_mask, 1] = -(world[dress_mask, 1] - 0.06) * 0.65

    delta_local = (delta_w @ inv_rot.T).astype(np.float32)

    # Apply identically to mesh vertices AND every shape key so deltas never drift!
    v_arr = np.empty(n_v * 3, dtype=np.float32)
    body.data.vertices.foreach_get("co", v_arr)
    body.data.vertices.foreach_set("co", (v_arr.reshape((-1, 3)) + delta_local).ravel())
    if kbs is not None:
        for kb in kbs:
            arr = np.empty(n_v * 3, dtype=np.float32)
            kb.data.foreach_get("co", arr)
            kb.data.foreach_set("co", (arr.reshape((-1, 3)) + delta_local).ravel())
    body.data.update()

    after_world = world + delta_w
    after_max_y = float(after_world[is_rear_hair, 1].max()) if np.any(is_rear_hair) else 0.0
    return {
        "movedHairVerts": int(mask.sum()),
        "beforeMaxYmm": round(before_max_y * 1000.0, 2),
        "afterMaxYmm": round(after_max_y * 1000.0, 2),
    }


def upgrade(src_blend: Path, out_blend: Path) -> dict:
    bpy.ops.wm.open_mainfile(filepath=str(src_blend.resolve()), load_ui=False, use_scripts=False)
    arm = bpy.data.objects.get(ARM_NAME)
    if arm is None:
        raise RuntimeError(f"Armature not found: {ARM_NAME}")

    report = {
        "source": src_blend.name,
        "blenderVersion": bpy.app.version_string,
        "sashFix": _fix_rear_sash_bustle(),
        "hairTuck": _tuck_protruding_rear_hair(),
        "tailRebuild": rebuild_chibi_tail_and_rig(arm),
        "bloomerBuild": build_bloomers_and_tail_hole(arm, "chibi"),
        "bowRebuild": rebuild_chibi_rear_bow(arm),
        "whitesPolish": _purify_anime_whites_and_lace(),
        "armsPose": _relax_arms_outward(),
        "aiCareShapeKeysAdded": _add_ai_care_shape_keys(),
    }
    bpy.context.view_layer.update()

    body = bpy.data.objects.get(BODY_NAME)
    report["totalShapeKeys"] = len(body.data.shape_keys.key_blocks) - 1 if body and body.data.shape_keys else 0
    report["totalBones"] = len(arm.data.bones)
    report["visibleMeshes"] = sum(1 for o in bpy.data.objects if o.type == "MESH" and not o.hide_render)

    out_blend.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(out_blend.resolve()))
    print("UPGRADE_CHIBI_V1:", json.dumps(report, ensure_ascii=False), flush=True)
    return report


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[1:]
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    p = argparse.ArgumentParser()
    p.add_argument("--src-blend", type=Path, default=DEFAULT_SRC)
    p.add_argument("--out-blend", type=Path, default=DEFAULT_OUT)
    return p.parse_args(argv)


if __name__ == "__main__":
    args = _parse_args()
    upgrade(args.src_blend, args.out_blend)
