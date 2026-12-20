"""Non-destructive surgical upgrade of the existing sculpted Aqua Chibi `.blend` (`tail-08`).

NEVER modifies `.local/source-assets/blender/` or `tail-08/chibi/chibi.blend`.
Writes upgraded `.local/models/chibi_v1/aqua_chibi_v1.blend`.

Surgical fixes (matching `evaluations/results/figure-08/chibi.json` & `v1` sheets):
  1. Retract protruding dark triangular rear waist bustle (`Q05 sash`, `y > 0.068`).
  2. Cleanly repaint `'Q08 blue wash'` on `Aqua Q reference caudal skin`: remove 5 pale dorsal
     midline dots and smooth the sharp ventral white-to-blue cuff step into an organic gradient.
  3. Round the flat-bottomed twin-bun side fluke edge gently while preserving rounded lobe
     ground-contact pads at `z = 0.000 m` (zero 180-deg flip, zero dorsal fin).
  4. Widen ivory rear bow swallowtail ribbons (~1.45x) and brighten dull lavender ivory tint.
  5. Slightly relax arms outward (~9 deg) so hands/fingers show clearly in front & 3/4 views.
  6. Add additive AI Care shape keys (`Mouth_Gulp_Open`, `Cheek_Puff_Chew`, `Eye_Peek_Curious`,
     `Eye_Happy_Arc`) composed directly from existing sculpted 140 shape keys.
  7. Bind `Aqua Q reference caudal skin` smoothly to real tail bones for runtime animation.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Euler, Vector

REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_SRC = REPO_ROOT / ".local" / "reviews" / "tail-08" / "chibi" / "chibi.blend"
DEFAULT_OUT = REPO_ROOT / ".local" / "models" / "chibi_v1" / "aqua_chibi_v1.blend"

BODY_NAME = "Mzkagami | Original full body, with native vertex IDs"
TAIL_NAME = "Aqua Q reference caudal skin"
SASH_NAME = "Q05 sash"
ARM_NAME = "Prefab rig | 171 ordered original bind matrices"


def _smoothstep(e0: float, e1: float, x: np.ndarray) -> np.ndarray:
    t = np.clip((x - e0) / (e1 - e0 + 1e-12), 0.0, 1.0)
    return t * t * (3.0 - 2.0 * t)


def _fix_rear_sash_bustle() -> dict:
    """Smoothly tuck the protruding dark triangular wedge behind the waist (`Q05 sash`)."""
    sash = bpy.data.objects.get(SASH_NAME)
    if sash is None:
        return {"skipped": True}
    pts = np.empty(len(sash.data.vertices) * 3, dtype=np.float32)
    sash.data.vertices.foreach_get("co", pts)
    pts = pts.reshape((-1, 3))
    before_max_y = float(pts[:, 1].max())
    # Retract only the protruding rear bulge smoothly into the waist belt curve (y <= 0.072)
    mask = pts[:, 1] > 0.056
    excess = np.maximum(0.0, pts[:, 1] - 0.056)
    pts[mask, 1] = 0.056 + excess[mask] * 0.22
    # Also soften sharp rear bottom peak downward slightly so side profile stays tailored
    rear_low = (pts[:, 1] > 0.045) & (pts[:, 2] < 0.505)
    pts[rear_low, 2] += (0.505 - pts[rear_low, 2]) * 0.35
    sash.data.vertices.foreach_set("co", pts.ravel())
    sash.data.update()
    return {
        "movedVerts": int(mask.sum()),
        "beforeMaxY": round(before_max_y, 4),
        "afterMaxY": round(float(pts[:, 1].max()), 4),
    }


def _upgrade_tail_color_and_silhouette() -> dict:
    """Remove pale dorsal midline dots, soften ventral white-to-blue step, round flat fluke edge."""
    tail = bpy.data.objects.get(TAIL_NAME)
    if tail is None:
        return {"skipped": True}
    mesh = tail.data
    n = len(mesh.vertices)
    pts = np.empty(n * 3, dtype=np.float32)
    mesh.vertices.foreach_get("co", pts)
    pts = pts.reshape((-1, 3))
    norms = np.empty(n * 3, dtype=np.float32)
    mesh.vertices.foreach_get("normal", norms)
    norms = norms.reshape((-1, 3))

    # --- 1. Gentle geometry polish on the flat-bottomed fluke rim (side.png) ---
    # Keep twin rounded belly contact cushions strictly on z = 0.000m,
    # softly lift the extreme chopped-off rear/outer edges (3-9 mm) for a plush rounded arc!
    orig_min_z = float(pts[:, 2].min())
    fluke_zone = _smoothstep(0.32, 0.42, pts[:, 1])
    # Two rounded lobe belly pad centers in Q08 rotated frame (shifted slightly right)
    pad_l = np.exp(-(((pts[:, 0] + 0.075) / 0.072) ** 2 + ((pts[:, 1] - 0.415) / 0.068) ** 2))
    pad_r = np.exp(-(((pts[:, 0] - 0.115) / 0.072) ** 2 + ((pts[:, 1] - 0.400) / 0.068) ** 2))
    pad_keep = np.clip(pad_l + pad_r, 0.0, 1.0)
    # Gently round low rim vertices far from the belly pad centers upward slightly
    low_rim = _smoothstep(0.036, 0.000, pts[:, 2]) * fluke_zone * (1.0 - pad_keep * 0.85)
    pts[:, 2] += low_rim * 0.011
    # Re-seat lowest lobe contact strictly to z = 0.000 m
    new_min_z = float(pts[:, 2].min())
    if new_min_z > 0.0:
        shift = np.clip((0.08 - pts[:, 2]) / 0.08, 0.0, 1.0) * fluke_zone
        pts[:, 2] = np.maximum(0.0, pts[:, 2] - new_min_z * shift)
    # Gently trim tiny vertical flare jump where peduncle enters fluke (smooth continuous curve)
    stem_taper = _smoothstep(0.24, 0.34, pts[:, 1]) * (1.0 - _smoothstep(0.34, 0.41, pts[:, 1]))
    pts[:, 0] *= (1.0 - 0.045 * stem_taper * (1.0 - np.abs(norms[:, 2])))

    mesh.vertices.foreach_set("co", pts.ravel())
    mesh.update()

    # --- 2. Repaint 'Q08 blue wash' smoothly: ZERO dorsal dots, ZERO harsh ventral cuff step ---
    ca = mesh.color_attributes.get("Q08 blue wash")
    if ca is not None and len(ca.data) == n:
        x, y, z = pts[:, 0], pts[:, 1], pts[:, 2]
        nx, ny, nz = norms[:, 0], norms[:, 1], norms[:, 2]

        # Base rich deep-sea cobalt-sapphire
        col = np.tile(np.array([0.015, 0.048, 0.48], dtype=np.float32), (n, 1))

        def _tint(rgb: tuple[float, float, float], mask: np.ndarray) -> None:
            m = np.clip(mask, 0.0, 1.0)[:, None].astype(np.float32)
            col[:] += m * (np.array(rgb, dtype=np.float32)[None, :] - col)

        # Rich mid-blue smooth dorsal sheen
        _tint((0.032, 0.115, 0.78), 0.76 * (1.0 - nx * nx * 0.85))

        # Smooth organic pale ice-blue ventral belly transition (eliminates harsh white cuff step!)
        # Driven smoothly by actual downward+forward surface normal (ny < 0, nz < 0.25)
        ventral_facing = _smoothstep(-0.08, -0.78, ny * 0.82 + nz * 0.48)
        belly_range = _smoothstep(0.015, 0.135, z) * (1.0 - _smoothstep(0.41, 0.49, z))
        # Feather softly into fluke base instead of stopping abruptly at z=0.12
        _tint((0.36, 0.60, 0.96), ventral_facing * _smoothstep(0.005, 0.11, z) * 0.55)
        _tint((0.68, 0.83, 1.00), ventral_facing * belly_range * 0.86)

        # Soft luminous cerulean-aqua sweep across outer horizontal fluke wings
        fan = _smoothstep(0.32, 0.44, y)
        _tint((0.14, 0.40, 0.96), fan * _smoothstep(0.14, 0.015, z) * 0.88)
        _tint((0.38, 0.66, 1.00), fan * _smoothstep(0.075, 0.004, z) * 0.80)
        # Subtle trailing-edge translucent aqua glow
        _tint((0.52, 0.79, 1.00), _smoothstep(0.44, 0.52, y) * 0.48)
        # Soft lateral shade under fluke curve for 3D depth
        _tint((0.04, 0.11, 0.58), fan * _smoothstep(0.15, -0.60, nz) * 0.42)

        # NOTE: Deliberately omits the old q_tail_08.py pale midline diamond dots!
        rgba = np.ones((n, 4), dtype=np.float32)
        rgba[:, :3] = np.clip(col, 0.0, 1.0)
        ca.data.foreach_set("color", rgba.ravel())

    return {
        "origMinZ": round(orig_min_z, 4),
        "newMinZ": round(float(pts[:, 2].min()), 4),
        "widthMeters": round(float(pts[:, 0].max() - pts[:, 0].min()), 4),
        "lengthMeters": round(float(pts[:, 1].max() - pts[:, 1].min()), 4),
        "colorAttrRepainted": ca is not None,
    }


def _widen_waist_bow_and_ivory() -> dict:
    """Widen narrow rope-like rear waist bow ribbons (~1.45x) and brighten ivory tint slightly."""
    widened = []
    for name in ("Ivory rear ribbon swallowtail", "Ivory rear ribbon swallowtail.001"):
        o = bpy.data.objects.get(name)
        if o is None:
            continue
        pts = np.empty(len(o.data.vertices) * 3, dtype=np.float32)
        o.data.vertices.foreach_get("co", pts)
        pts = pts.reshape((-1, 3))
        cx = float(pts[:, 0].mean())
        cy = float(pts[:, 1].mean())
        side = -1.0 if cx < 0.0 else 1.0
        # Widen each ribbon smoothly around its own lateral spine centerline, tapering near knot
        top_fade = np.clip((0.50 - pts[:, 2]) / 0.09, 0.15, 1.0)
        pts[:, 0] = cx + (pts[:, 0] - cx) * (1.0 + 0.45 * top_fade) + side * 0.010 * top_fade
        pts[:, 1] = cy + (pts[:, 1] - cy) * 1.05 + 0.004 * top_fade
        o.data.vertices.foreach_set("co", pts.ravel())
        o.data.update()
        widened.append(name)

    # Gently lift bow loops slightly fuller
    for name in ("Ivory rear satin bow loop", "Ivory rear satin bow loop.001"):
        o = bpy.data.objects.get(name)
        if o is None:
            continue
        pts = np.empty(len(o.data.vertices) * 3, dtype=np.float32)
        o.data.vertices.foreach_get("co", pts)
        pts = pts.reshape((-1, 3))
        cz = float(pts[:, 2].mean())
        pts[:, 2] = cz + (pts[:, 2] - cz) * 1.12
        pts[:, 0] *= 1.10
        o.data.vertices.foreach_set("co", pts.ravel())
        o.data.update()

    # Lift dull lavender-grey ivory material closer to clean warm snowy ivory matching v1 sheet
    pmat = bpy.data.materials.get("Petticoat | warm ivory")
    brightened = False
    if pmat and pmat.use_nodes and pmat.node_tree:
        for node in pmat.node_tree.nodes:
            if node.type == "RGB":
                c = node.outputs[0].default_value
                # Gentle clean lift toward crisp warm white without blowing out highlights
                node.outputs[0].default_value = (
                    min(1.0, c[0] * 1.10 + 0.06),
                    min(1.0, c[1] * 1.12 + 0.08),
                    min(1.0, c[2] * 1.06 + 0.04),
                    1.0,
                )
                brightened = True
    return {"widenedRibbons": widened, "ivoryBrightened": brightened}


def _relax_arms_outward() -> dict:
    """Subtly relax upper arms outward (~9 deg) so cute sculpted hands separate from skirt."""
    arm = bpy.data.objects.get(ARM_NAME)
    if arm is None:
        return {"skipped": True}
    adjusted = []
    bpy.context.view_layer.objects.active = arm
    bpy.ops.object.mode_set(mode="POSE")
    # In this rig's coordinate frame: L_UpperArm head is at -X, R_UpperArm head is at +X
    for bname, deg in (("J_Bip_L_UpperArm", -9.0), ("J_Bip_R_UpperArm", 9.0)):
        pb = arm.pose.bones.get(bname)
        if pb is not None:
            pb.rotation_mode = "XYZ"
            pb.rotation_euler.rotate_axis("Y", math.radians(deg))
            adjusted.append(bname)
    bpy.ops.object.mode_set(mode="OBJECT")
    return {"adjustedBones": adjusted}


def _bind_tail_to_armature() -> dict:
    """Bind upgraded sculpted whale tail smoothly to existing FoxTail bone chain for runtime motion."""
    tail = bpy.data.objects.get(TAIL_NAME)
    arm = bpy.data.objects.get(ARM_NAME)
    if tail is None or arm is None:
        return {"skipped": True}
    bone_chain = [
        "J_Opt_C_FoxTail1_01",
        "J_Opt_C_FoxTail2_01",
        "J_Opt_C_FoxTail3_01",
        "J_Opt_C_FoxTail4_01",
        "J_Opt_C_FoxTail5_01",
        "J_Opt_C_FoxTail5_end_01",
    ]
    available = [b for b in bone_chain if b in arm.data.bones]
    if not available:
        return {"skipped": True, "reason": "no_tail_bones"}

    tail.parent = arm
    vgs = {b: tail.vertex_groups.get(b) or tail.vertex_groups.new(name=b) for b in available}
    pts = np.array([v.co[:] for v in tail.data.vertices])
    y_min, y_max = float(pts[:, 1].min()), float(pts[:, 1].max())
    stations = np.linspace(y_min + 0.02, y_max - 0.04, len(available))
    sigma = max(0.05, (y_max - y_min) / (len(available) * 1.15))

    for idx, p in enumerate(pts):
        ws = [math.exp(-(((p[1] - sy) / sigma) ** 2)) for sy in stations]
        tot = sum(ws) + 1e-12
        for b, w in zip(available, ws):
            nw = w / tot
            if nw > 1e-3:
                vgs[b].add([idx], nw, "REPLACE")

    if not any(m.type == "ARMATURE" for m in tail.modifiers):
        mod = tail.modifiers.new(name="Tail_Armature", type="ARMATURE")
        mod.object = arm
    return {"boundBones": available}


def _add_ai_care_shape_keys() -> list[str]:
    """Compose 4 additive AI Care shape keys losslessly from existing sculpted 140 shape keys."""
    body = bpy.data.objects.get(BODY_NAME)
    if body is None or not body.data.shape_keys:
        return []
    kbs = body.data.shape_keys.key_blocks
    basis = np.empty(len(body.data.vertices) * 3, dtype=np.float32)
    kbs["Basis"].data.foreach_get("co", basis)
    basis = basis.reshape((-1, 3))

    def _delta(name: str) -> np.ndarray:
        kb = kbs.get(name)
        if kb is None:
            return np.zeros_like(basis)
        arr = np.empty_like(basis)
        kb.data.foreach_get("co", arr.ravel())
        return arr - basis

    recipes = {
        "Mouth_Gulp_Open": [("jawOpen", 0.72), ("Fcl_MTH_O", 0.58), ("eyeWideLeft", 0.22), ("eyeWideRight", 0.22)],
        "Cheek_Puff_Chew": [("cheekPuff", 1.00), ("mouthPucker", 0.35), ("mouthSmileLeft", 0.16), ("mouthSmileRight", 0.16)],
        "Eye_Peek_Curious": [("eyeWideLeft", 0.62), ("eyeWideRight", 0.62), ("browInnerUp", 0.55), ("browOuterUpLeft", 0.28), ("browOuterUpRight", 0.28)],
        "Eye_Happy_Arc": [("Fcl_EYE_Joy", 1.00), ("mouthSmileLeft", 0.48), ("mouthSmileRight", 0.48), ("Fcl_BRW_Joy", 0.28)],
    }

    added = []
    for key_name, terms in recipes.items():
        old = kbs.get(key_name)
        if old is not None:
            body.shape_key_remove(old)
        acc = np.zeros_like(basis)
        for src_name, w in terms:
            acc += _delta(src_name) * float(w)
        kb = body.shape_key_add(name=key_name, from_mix=False)
        kb.data.foreach_set("co", (basis + acc).ravel())
        kb.value = 0.0
        added.append(key_name)

    # Guarantee Basis active (all non-Basis keys zeroed)
    for kb in kbs:
        if kb.name != "Basis":
            kb.value = 0.0
    body.active_shape_key_index = 0
    return added


def upgrade(src_blend: Path, out_blend: Path) -> dict:
    bpy.ops.wm.open_mainfile(filepath=str(src_blend.resolve()))
    report = {
        "source": src_blend.name,
        "blenderVersion": bpy.app.version_string,
        "sashFix": _fix_rear_sash_bustle(),
        "tailFix": _upgrade_tail_color_and_silhouette(),
        "bowFix": _widen_waist_bow_and_ivory(),
        "armsPose": _relax_arms_outward(),
        "tailBind": _bind_tail_to_armature(),
        "aiCareShapeKeysAdded": _add_ai_care_shape_keys(),
    }
    body = bpy.data.objects.get(BODY_NAME)
    arm = bpy.data.objects.get(ARM_NAME)
    report["totalShapeKeys"] = len(body.data.shape_keys.key_blocks) - 1 if body and body.data.shape_keys else 0
    report["totalBones"] = len(arm.data.bones) if arm else 0
    report["visibleMeshes"] = sum(1 for o in bpy.data.objects if o.type == "MESH" and not o.hide_render)

    out_blend.parent.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.save_as_mainfile(filepath=str(out_blend.resolve()))
    print("UPGRADE_CHIBI_V1:", json.dumps(report, ensure_ascii=False))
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
