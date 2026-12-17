"""Bake Q clips and face layers at 2×, or 3× for the 03 walking cycle."""

from __future__ import annotations

import argparse
import json
import math
import subprocess
import sys
import time
from contextlib import nullcontext
from pathlib import Path

import bpy
from mathutils import Euler, Matrix, Vector

BLENDER_DIR = Path(__file__).resolve().parent
REPO_ROOT = BLENDER_DIR.parents[2]
if str(BLENDER_DIR) not in sys.path:
    sys.path.insert(0, str(BLENDER_DIR))

from q_actions import (  # noqa: E402
    CLIP_ORDER,
    CLIPS_SPEC,
    FACING_ANGLES,
    apply_clip_frame,
    clip_angle,
    configure_fast_cycles,
    point_camera,
)
from q_actions_core import PoseCtx, ensure_props, set_prop_visible  # noqa: E402
from q_actions_qq import ORTHO_SCALE, WALK_DISTANCE, walk_phases  # noqa: E402

OVERLAY_MATS = {
    "N00_000_00_EyeIris_00_EYE",
    "N00_000_00_EyeHighlight_00_EYE",
    "N00_000_00_FaceEyelash_00_FACE",
    "N00_000_00_FaceEyeline_00_FACE",
    "N00_000_00_FaceBrow_00_FACE",
    "N00_000_00_FaceMouth_00_FACE",
}
EYE_LASH_MATS = {"N00_000_00_FaceEyelash_00_FACE", "N00_000_00_FaceEyeline_00_FACE"}
IRIS_MATS = {"N00_000_00_EyeIris_00_EYE", "N00_000_00_EyeHighlight_00_EYE"}
BROW_MATS = {"N00_000_00_FaceBrow_00_FACE"}
MOUTH_MATS = {"N00_000_00_FaceMouth_00_FACE"}
BANG_MATS = {f"N00_000_Hair_00_HAIR_{i:02d}" for i in (1, 2, 7, 10, 11, 12)}
SKIN_MATS = {"N00_000_00_Face_00_SKIN"}
EYEWHITE_MATS = {"N00_000_00_EyeWhite_00_EYE"}

DESIGN_SIZE = 512
CAM_TARGET = Vector((0.0, 0.05, 0.67))
FACE_PATCH_PX = 160
FACE_ORTHO_SCALE = ORTHO_SCALE * (FACE_PATCH_PX / DESIGN_SIZE)
HEAD_REST_WORLD = Vector((0.0, -0.095, 0.812))

POST_BATCH_PY = r'''
import json, math, sys
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFilter

sys.path.insert(0, r"{BLENDER_DIR}")
from q_contour import add_graded_contour

raw_root = Path(r"{RAW_ROOT}")
stage_dir = Path(r"{STAGE_DIR}")
gate1_mode = int(r"{GATE1}")

def comp_patch(base_im: Image.Image, hd: dict, vspec: dict, brow="neutral", eye="neutral", mouth="closed", gaze=(0, 0)) -> Image.Image:
    fpx = int(r"{FACE_PX}")
    comp = base_im.copy()
    deg = -math.degrees(hd.get("rot", 0.0))
    cx, cy = hd["x"] * 512.0, hd["y"] * 512.0
    layers = [
        (vspec["iris"], (gaze[0], gaze[1])),
        (vspec["eyes"][eye], (0, 0)),
        (vspec["brows"][brow], (0, 0)),
        (vspec["mouths"][mouth], (0, 0)),
    ]
    for rel, (gx, gy) in layers:
        if not rel:
            continue
        p = Image.open(raw_root / rel).convert("RGBA")
        if abs(deg) > 0.05:
            p = p.rotate(deg, resample=Image.Resampling.BICUBIC, expand=True)
        rad = math.radians(hd.get("rot", 0.0))
        dx = gx * math.cos(rad) - gy * math.sin(rad)
        dy = gx * math.sin(rad) + gy * math.cos(rad)
        comp.alpha_composite(p, (round(cx - p.width * 0.5 + dx), round(cy - p.height * 0.5 + dy)))
    return comp

def make_grid(items, cols, dst):
    rows = (len(items) + cols - 1) // cols
    sheet = Image.new("RGB", (512 * cols, 512 * rows), (246, 249, 255))
    draw = ImageDraw.Draw(sheet)
    for i, (label, im) in enumerate(items):
        r, c = divmod(i, cols)
        tile = Image.new("RGBA", (512, 512), (246, 249, 255, 255))
        tile.alpha_composite(im)
        sheet.paste(tile.convert("RGB"), (c * 512, r * 512))
        draw.text((c * 512 + 12, r * 512 + 10), label, fill=(20, 30, 70))
    sheet.save(dst)

manifest = json.loads((raw_root / "raw_manifest.json").read_text(encoding="utf-8"))
total_frames = 0
for cid, cspec in manifest["clips"].items():
    for fr in cspec["frames"]:
        src = stage_dir / fr["file"]
        if not src.is_file():
            continue
        dst = raw_root / fr["file"]
        if dst.is_file() and dst.stat().st_mtime_ns >= src.stat().st_mtime_ns:
            continue
        dst.parent.mkdir(parents=True, exist_ok=True)
        with Image.open(src) as im:
            motion = cid == "walk" and im.width == 1536
            kernel = Image.Resampling.BICUBIC if motion else Image.Resampling.LANCZOS
            add_graded_contour(im, motion=motion).resize((512, 512), kernel).save(dst)
        total_frames += 1

# The renderer supplies the design-space floor. Convert it with the same
# alpha bounds the atlas packer will use, including shadows and contours.
walk = manifest["clips"].get("walk")
if walk and "gait" in walk:
    sys.path.insert(0, str(Path(r"{BLENDER_DIR}").parent))
    from pack_atlas import _tight_alpha_crop
    for frame, step in zip(walk["frames"], walk["gait"]["samples"], strict=True):
        with Image.open(raw_root / frame["file"]) as image:
            _, (_, top, _, bottom) = _tight_alpha_crop(image)
            step["floor"] = round((walk["groundY"] * image.height - top) / (bottom - top), 9)
    (raw_root / "raw_manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

# Process face overlay patches (320 -> 160 Lanczos; eyelid skin masked by MaxFilter(5)(eyewhite) & ~bangs_mask)
fpx = int(r"{FACE_PX}")
for vid, vspec in manifest["face"].items():
    ew_src = stage_dir / "face" / vid / "_eyewhite.png"
    bm_src = stage_dir / "face" / vid / "_bangs_mask.png"
    ew_mask = Image.open(ew_src).convert("RGBA").getchannel("A").filter(ImageFilter.MaxFilter(5)).point(lambda v: 255 if v > 20 else 0)
    non_bangs = Image.open(bm_src).convert("RGBA").getchannel("A").point(lambda v: 255 - v) if bm_src.is_file() else Image.new("L", ew_mask.size, 255)
    eye_rim = None
    if vid == "reading":
        # In three-quarter view the moving far iris passes behind the bangs,
        # the near one behind a side lock. Keep only visible eye whites open.
        iris = Image.open(stage_dir / vspec["iris"]).convert("RGBA").getchannel("A")
        sweep = iris.filter(ImageFilter.MaxFilter(21)).point(lambda v: 255 if v > 2 else 0)
        opening = Image.open(ew_src).convert("RGBA").getchannel("A")
        eye_rim = Image.open(stage_dir / "face" / vid / "_occlusion.png").convert("RGBA")
        eye_rim.putalpha(ImageChops.subtract(sweep, opening))
    for grp in ("brows", "eyes", "mouths"):
        for k, rel in vspec[grp].items():
            dst = raw_root / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            im = Image.open(stage_dir / rel).convert("RGBA")
            if grp == "eyes" and k in ("half", "closed", "joy", "fun", "angry", "sorrow"):
                skin_p = stage_dir / "face" / vid / f"_skin_{k}.png"
                if skin_p.is_file():
                    sk = Image.open(skin_p).convert("RGBA")
                    sk.putalpha(ImageChops.darker(ImageChops.darker(sk.getchannel("A"), ew_mask), non_bangs))
                    im = Image.alpha_composite(sk, im)
            if grp == "eyes" and eye_rim is not None:
                im = Image.alpha_composite(eye_rim, im)
            im.resize((fpx, fpx), Image.Resampling.LANCZOS).save(dst)
    if vspec.get("iris"):
        dst = raw_root / vspec["iris"]
        dst.parent.mkdir(parents=True, exist_ok=True)
        Image.open(stage_dir / vspec["iris"]).convert("RGBA").resize((fpx, fpx), Image.Resampling.LANCZOS).save(dst)

checks = {}
for vid in manifest["face"]:
    dir_p = stage_dir / "face" / vid / "_direct_check.png"
    base_p = stage_dir / "face" / vid / "_base_check.png"
    if not (dir_p.is_file() and base_p.is_file()):
        continue
    b_im = add_graded_contour(Image.open(base_p)).resize((512, 512), Image.Resampling.LANCZOS)
    d_im_c = add_graded_contour(Image.open(dir_p)).resize((512, 512), Image.Resampling.LANCZOS)
    vspec = manifest["face"][vid]
    clip_ref = "read" if vid == "reading" else "idle"
    if clip_ref not in manifest["clips"]:
        continue
    hd = manifest["clips"][clip_ref]["frames"][0]["head"]
    comp = comp_patch(b_im, hd, vspec)
    dp, cp = d_im_c.load(), comp.load()
    errs = [(abs(dp[x, y][0] - cp[x, y][0]) + abs(dp[x, y][1] - cp[x, y][1]) + abs(dp[x, y][2] - cp[x, y][2])) / 3.0
            for y in range(60, 290) for x in range(130, 382) if dp[x, y][3] > 80]
    mae = sum(errs) / max(1, len(errs))
    checks[vid] = round(mae, 4)
    comp.save(raw_root.parent / f"face_composite_{vid}.png")

if gate1_mode:
    out_q = raw_root.parent
    gdir = stage_dir / "gate1"
    vkeys = ("front", "three_quarter", "side", "back", "face")
    g0_row = [(f"Gate 0 {k}", Image.open(out_q / "views512" / f"after_{k}.png").convert("RGBA"))
              if (out_q / "views512" / f"after_{k}.png").is_file()
              else (f"Gate 0 {k} (missing)", Image.new("RGBA", (512, 512), (246, 249, 255, 255))) for k in vkeys]
    g1_row = [(f"Gate 1 {k}", add_graded_contour(Image.open(gdir / f"cmp_{k}.png")).resize((512, 512), Image.Resampling.LANCZOS)) for k in vkeys]
    make_grid(g0_row + g1_row, 5, out_q / "gate1_compare.png")

    vs = manifest["face"]["front"]
    def g1_tile(cid, fi, label, **kw):
        fr = [f for f in manifest["clips"][cid]["frames"] if f["file"].endswith(f"_{fi:03d}.png")][0]
        im = Image.open(raw_root / fr["file"]).convert("RGBA")
        if "head" in fr:
            im = comp_patch(im, fr["head"], vs, **kw)
        return (label, im)
    idle0_b = Image.open(raw_root / manifest["clips"]["idle"]["frames"][0]["file"]).convert("RGBA")
    idle0_hd = manifest["clips"]["idle"]["frames"][0]["head"]
    d0 = add_graded_contour(Image.open(stage_dir / "face/front/_direct_check.png")).resize((512, 512), Image.Resampling.LANCZOS)
    c0 = comp_patch(idle0_b, idle0_hd, vs)
    diff8 = ImageChops.difference(d0.convert("RGB"), c0.convert("RGB")).point(lambda p: min(255, p * 8)).convert("RGBA")
    tiles = [
        g1_tile("idle", 0, f"idle f0 neutral (MAE={checks.get('front', 0):.3f})"),
        g1_tile("idle", 4, "idle f4 neutral"),
        g1_tile("idle", 8, "idle f8 neutral"),
        g1_tile("thinking", 3, "thinking f3"),
        g1_tile("speaking", 3, "speaking f3 A", mouth="A"),
        g1_tile("sit", 3, "sit f3 smile", brow="joy", eye="joy", mouth="smile"),
        g1_tile("idle", 0, "idle f0 closed blink", eye="closed"),
        g1_tile("idle", 0, "idle f0 joy+smile", brow="joy", eye="joy", mouth="smile"),
        g1_tile("idle", 0, "idle f0 gaze (+3,+2)+A", mouth="A", gaze=(3, 2)),
        g1_tile("idle", 0, "idle f0 gaze (-3,-2)+cat", mouth="cat", gaze=(-3, -2)),
        g1_tile("nap", 2, "nap f2 (direct)"),
        ("idle f0 Diff x8", diff8),
    ]
    make_grid(tiles, 4, out_q / "gate1_face_composites.png")

for prop in ("book-stand", "book-rest"):
    src = stage_dir / "props" / (prop + ".png")
    if src.is_file():
        dst = raw_root.parent / "props" / src.name
        dst.parent.mkdir(parents=True, exist_ok=True)
        with Image.open(src) as im:
            add_graded_contour(im).resize((512, 512), Image.Resampling.LANCZOS).save(dst)
print(f"POST_BATCH_OK frames={total_frames} composite_mae={checks}")
'''


def world_to_norm(pt: Vector, cam) -> tuple[float, float]:
    mat = cam.matrix_world.inverted()
    local = mat @ pt
    half = cam.data.ortho_scale * 0.5
    u = 0.5 + local.x / (2.0 * half)
    v = 0.5 - local.y / (2.0 * half)
    return float(u), float(v)


def walk_sample(arm, cam, t):
    contacts = {}
    for side, phase in walk_phases(t).items():
        if phase > 0.5 + 1e-8:
            continue
        foot = arm.pose.bones["J_Bip_" + side + "_Foot"]
        anchor = arm.matrix_world @ foot.head.lerp(foot.tail, 0.36)
        anchor.z = 0.0
        x, _ = world_to_norm(anchor, cam)
        contacts[side] = [round(0.5 - x, 8), 0]
    return {"travel": round(WALK_DISTANCE * t, 9), "contacts": contacts}


def compute_head_anchor(arm, cam, head_rest_m: Matrix, head_offset_rest: Vector) -> dict[str, float]:
    pb = arm.pose.bones["J_Bip_C_Head"]
    head_cur_m = arm.matrix_world.to_3x3() @ pb.matrix.to_3x3()
    delta_m = head_cur_m @ head_rest_m.transposed()
    pt_world = (arm.matrix_world @ pb.head) + (delta_m @ head_offset_rest)
    u, v = world_to_norm(pt_world, cam)
    # Project head +Z/up axis onto camera (right, up) plane for 2D roll
    cam_m = cam.matrix_world.to_3x3()
    cam_right = cam_m @ Vector((1.0, 0.0, 0.0))
    cam_up = cam_m @ Vector((0.0, 1.0, 0.0))
    head_up = delta_m @ Vector((0.0, 0.0, 1.0))
    rot = math.atan2(head_up.dot(cam_right), head_up.dot(cam_up))
    return {
        "x": round(max(0.0, min(1.0, u)), 5),
        "y": round(max(0.0, min(1.0, v)), 5),
        "scale": 1.0,
        "rot": round(float(rot), 5),
    }


def ensure_shadow_plane() -> bpy.types.Object:
    """Create pose-accurate Cycles AO ground contact shadow plane at z=-0.001 (max alpha <= 0.24)."""
    obj = bpy.data.objects.get("Q_Ground_Shadow")
    if obj is None:
        bpy.ops.mesh.primitive_plane_add(size=1.1, location=(0.0, 0.04, -0.001))
        obj = bpy.context.active_object
        obj.name = "Q_Ground_Shadow"
    m = bpy.data.materials.get("Q_Ground_Shadow_Mat") or bpy.data.materials.new("Q_Ground_Shadow_Mat")
    m.pass_index = 0
    nt = m.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    ao = nt.nodes.new("ShaderNodeAmbientOcclusion")
    ao.samples, ao.only_local, ao.inside = 8, False, False
    ao.inputs["Distance"].default_value = 0.22
    geom = nt.nodes.new("ShaderNodeNewGeometry")
    dist = nt.nodes.new("ShaderNodeVectorMath"); dist.operation = "DISTANCE"
    nt.links.new(geom.outputs["Position"], dist.inputs[0])
    dist.inputs[1].default_value = (0.0, 0.04, -0.001)
    def mr(v, f0, f1, t0, t1):
        r = nt.nodes.new("ShaderNodeMapRange"); r.clamp = True
        r.inputs["From Min"].default_value, r.inputs["From Max"].default_value = f0, f1
        r.inputs["To Min"].default_value, r.inputs["To Max"].default_value = t0, t1
        nt.links.new(v, r.inputs["Value"])
        return r.outputs["Result"]
    m1 = nt.nodes.new("ShaderNodeMath"); m1.operation = "MULTIPLY"
    nt.links.new(mr(ao.outputs["AO"], 0.18, 0.98, 1.0, 0.0), m1.inputs[0])
    nt.links.new(mr(dist.outputs["Value"], 0.24, 0.50, 1.0, 0.0), m1.inputs[1])
    m2 = nt.nodes.new("ShaderNodeMath"); m2.operation = "MULTIPLY"; m2.inputs[1].default_value = 0.24
    nt.links.new(m1.outputs["Value"], m2.inputs[0])
    tr, em, msh = nt.nodes.new("ShaderNodeBsdfTransparent"), nt.nodes.new("ShaderNodeEmission"), nt.nodes.new("ShaderNodeMixShader")
    em.inputs["Color"].default_value = (0.10, 0.14, 0.30, 1.0)
    nt.links.new(m2.outputs["Value"], msh.inputs["Fac"])
    nt.links.new(tr.outputs["BSDF"], msh.inputs[1]); nt.links.new(em.outputs["Emission"], msh.inputs[2])
    nt.links.new(msh.outputs["Shader"], out.inputs["Surface"])
    if not obj.data.materials:
        obj.data.materials.append(m)
    else:
        obj.data.materials[0] = m
    return obj


def set_shadow_visible(shadow_obj: bpy.types.Object, clip_id: str | None, frame_idx: int):
    hide = clip_id is None or clip_id == "drag_dangle"
    if clip_id == "success":
        t = frame_idx / float(max(1, CLIPS_SPEC["success"]["frames"] - 1))
        hop = max(0.0, math.sin(math.pi * max(0.0, min(1.0, (t - 0.15) / 0.70))))
        hide = hop >= 0.08
    shadow_obj.hide_viewport = shadow_obj.hide_render = hide


def setup_inner_lineart_compositor(sc):
    """Subtle graded inner lineart on alpha > 200 (skipping overlay pass_index == 6 and skin Normal edges)."""
    vl = sc.view_layers[0]
    vl.use_pass_normal = True
    vl.use_pass_material_index = True
    ng = bpy.data.node_groups.get("InnerLineartComp") or bpy.data.node_groups.new("InnerLineartComp", "CompositorNodeTree")
    sc.compositing_node_group = ng
    sc.use_nodes = True
    ng.nodes.clear()
    if not any(s.name == "Image" and s.in_out == "OUTPUT" for s in ng.interface.items_tree):
        ng.interface.new_socket("Image", in_out="OUTPUT", socket_type="NodeSocketColor")
    rl, go = ng.nodes.new("CompositorNodeRLayers"), ng.nodes.new("NodeGroupOutput")
    def sobel(sock):
        f = ng.nodes.new("CompositorNodeFilter"); f.inputs["Type"].default_value = "Sobel"
        ng.links.new(sock, f.inputs["Image"])
        vm = ng.nodes.new("ShaderNodeVectorMath"); vm.operation = "LENGTH"
        ng.links.new(f.outputs["Image"], vm.inputs[0])
        return vm.outputs["Value"]
    def mr(v, f0, f1, t0, t1):
        r = ng.nodes.new("ShaderNodeMapRange"); r.clamp = True
        r.inputs["From Min"].default_value, r.inputs["From Max"].default_value = f0, f1
        r.inputs["To Min"].default_value, r.inputs["To Max"].default_value = t0, t1
        ng.links.new(v, r.inputs["Value"])
        return r.outputs["Result"]
    def mm(op, a, b):
        m = ng.nodes.new("ShaderNodeMath"); m.operation = op
        ng.links.new(a, m.inputs[0]) if not isinstance(a, (int, float)) else setattr(m.inputs[0], "default_value", a)
        ng.links.new(b, m.inputs[1]) if not isinstance(b, (int, float)) else setattr(m.inputs[1], "default_value", b)
        return m.outputs["Value"]
    def mixc(fac, c1, c2):
        m = ng.nodes.new("ShaderNodeMix"); m.data_type, m.clamp_result = "RGBA", True
        ng.links.new(fac, m.inputs["Factor"]) if not isinstance(fac, (int, float)) else setattr(m.inputs["Factor"], "default_value", fac)
        ng.links.new(c1, m.inputs[6]) if not isinstance(c1, tuple) else setattr(m.inputs[6], "default_value", c1)
        ng.links.new(c2, m.inputs[7]) if not isinstance(c2, tuple) else setattr(m.inputs[7], "default_value", c2)
        return m.outputs[2]
    not_skin = mm("GREATER_THAN", rl.outputs["Material Index"], 1.5)
    en = mm("MULTIPLY", mr(sobel(rl.outputs["Normal"]), 0.62, 1.35, 0.0, 0.32), not_skin)
    em = mr(sobel(rl.outputs["Material Index"]), 0.8, 2.2, 0.0, 0.45)
    valid = mm("MULTIPLY", mm("GREATER_THAN", rl.outputs["Alpha"], 0.784),
               mm("MULTIPLY", mm("GREATER_THAN", rl.outputs["Material Index"], 0.5), mm("LESS_THAN", rl.outputs["Material Index"], 5.5)))
    efac = mm("MULTIPLY", mm("MAXIMUM", en, em), valid)
    is_skin = mm("LESS_THAN", rl.outputs["Material Index"], 1.5)
    is_white = mm("MULTIPLY", mm("GREATER_THAN", rl.outputs["Material Index"], 2.5), mm("LESS_THAN", rl.outputs["Material Index"], 3.5))
    ink = mixc(is_skin, mixc(is_white, (0.008, 0.015, 0.060, 1.0), (0.14, 0.18, 0.42, 1.0)), (0.18, 0.065, 0.042, 1.0))
    sa = ng.nodes.new("CompositorNodeSetAlpha")
    ng.links.new(mixc(efac, rl.outputs["Image"], ink), sa.inputs["Image"])
    ng.links.new(rl.outputs["Alpha"], sa.inputs["Alpha"])
    ng.links.new(sa.outputs["Image"], go.inputs["Image"])


def make_mat_caches(mzk):
    orig_slots = [s.material for s in mzk.material_slots]
    other_objs = [o for o in bpy.data.objects if o.type == "MESH" and o not in (mzk,) and o.name != "Q_Ground_Shadow"]
    orig_other = {o.name: [s.material for s in o.material_slots] for o in other_objs}

    def flat(name, ntype):
        m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
        m.node_tree.nodes.clear()
        m.node_tree.links.new(
            m.node_tree.nodes.new(ntype).outputs[0],
            m.node_tree.nodes.new("ShaderNodeOutputMaterial").inputs["Surface"],
        )
        return m

    tr_mat, ho_mat = flat("Bake_Transparent", "ShaderNodeBsdfTransparent"), flat("Bake_Holdout", "ShaderNodeHoldout")
    hold_cache = {}
    all_mats = set(orig_slots) | {m for mats in orig_other.values() for m in mats}
    for m in all_mats:
        if not m:
            continue
        out_m = next((n for n in m.node_tree.nodes if n.type == "OUTPUT_MATERIAL"), None) if m.node_tree else None
        if not out_m or not out_m.inputs["Surface"].is_linked or out_m.inputs["Surface"].links[0].from_node.type == "BSDF_TRANSPARENT":
            hold_cache[m.name] = tr_mat
            continue
        hm = bpy.data.materials.new(f"BakeHold_{m.name}")
        nt = hm.node_tree
        nt.nodes.clear()
        out, ho = nt.nodes.new("ShaderNodeOutputMaterial"), nt.nodes.new("ShaderNodeHoldout")
        tex = next((n for n in m.node_tree.nodes if n.type == "TEX_IMAGE"), None)
        if tex and out_m.inputs["Surface"].links[0].from_node.type == "MIX_SHADER":
            ntex, tr, msh = nt.nodes.new("ShaderNodeTexImage"), nt.nodes.new("ShaderNodeBsdfTransparent"), nt.nodes.new("ShaderNodeMixShader")
            ntex.image = tex.image
            nt.links.new(ntex.outputs["Alpha"], msh.inputs["Fac"])
            nt.links.new(tr.outputs["BSDF"], msh.inputs[1])
            nt.links.new(ho.outputs["Holdout"], msh.inputs[2])
            nt.links.new(msh.outputs["Shader"], out.inputs["Surface"])
        else:
            nt.links.new(ho.outputs["Holdout"], out.inputs["Surface"])
        hold_cache[m.name] = hm
    return orig_slots, other_objs, orig_other, tr_mat, ho_mat, hold_cache


def set_visibility_mode(mzk, caches, visible_mats: set[str] | None, hold_mats: set[str] | None, show_others: bool, gn_filter=None):
    orig_slots, other_objs, orig_other, tr_mat, ho_mat, hold_cache = caches
    keep_indices = set()
    for i, m in enumerate(orig_slots):
        if not m:
            continue
        if visible_mats is None:
            mzk.material_slots[i].material = m
            keep_indices.add(i)
        elif m.name in visible_mats:
            mzk.material_slots[i].material = m
            keep_indices.add(i)
        elif hold_mats and m.name in hold_mats:
            mzk.material_slots[i].material = hold_cache[m.name]
            keep_indices.add(i)
        else:
            mzk.material_slots[i].material = tr_mat
    if gn_filter is not None:
        gn_filter["enabled"](visible_mats is not None, keep_indices)
    for o in other_objs:
        for i, m in enumerate(orig_other[o.name]):
            o.material_slots[i].material = m if show_others else (hold_cache.get(m.name, ho_mat) if (hold_mats and m) else tr_mat)


def make_face_gn_filter(mzk):
    """Temporary Geometry Nodes filter that deletes non-target faces so Cycles never hits transparent ray stack limits."""
    ng = bpy.data.node_groups.new("BakeFaceFilter", "GeometryNodeTree")
    ng.interface.new_socket("Geometry", in_out="INPUT", socket_type="NodeSocketGeometry")
    ng.interface.new_socket("Geometry", in_out="OUTPUT", socket_type="NodeSocketGeometry")
    ni, no = ng.nodes.new("NodeGroupInput"), ng.nodes.new("NodeGroupOutput")
    ndel = ng.nodes.new("GeometryNodeDeleteGeometry")
    ndel.domain = "FACE"
    ng.links.new(ni.outputs["Geometry"], ndel.inputs["Geometry"])
    ng.links.new(ndel.outputs["Geometry"], no.inputs["Geometry"])
    mod = mzk.modifiers.new("BakeFaceFilter", "NODES")
    mod.node_group = ng
    mod.show_render = mod.show_viewport = False

    def configure(active: bool, keep_indices: set[int]):
        mod.show_render = mod.show_viewport = active
        if not active:
            return
        for n in list(ng.nodes):
            if n not in (ni, no, ndel):
                ng.nodes.remove(n)
        keep_sel = None
        for idx in sorted(keep_indices):
            mat = mzk.material_slots[idx].material if idx < len(mzk.material_slots) else None
            if mat is None:
                continue
            ms = ng.nodes.new("GeometryNodeMaterialSelection")
            ms.inputs["Material"].default_value = mat
            if keep_sel is None:
                keep_sel = ms.outputs["Selection"]
            else:
                bm = ng.nodes.new("FunctionNodeBooleanMath")
                bm.operation = "OR"
                ng.links.new(keep_sel, bm.inputs[0])
                ng.links.new(ms.outputs["Selection"], bm.inputs[1])
                keep_sel = bm.outputs["Boolean"]
        inv = ng.nodes.new("FunctionNodeBooleanMath")
        inv.operation = "NOT"
        if keep_sel is not None:
            ng.links.new(keep_sel, inv.inputs[0])
        else:
            inv.inputs[0].default_value = False
        ng.links.new(inv.outputs["Boolean"], ndel.inputs["Selection"])

    return {"mod": mod, "enabled": configure}


def render_file(sc, out_path: Path):
    out_path.parent.mkdir(parents=True, exist_ok=True)
    sc.render.filepath = str(out_path)
    bpy.ops.render.render(write_still=True)


def run_benchmark(sc, out_dir: Path, shadow_obj):
    bench_dir = out_dir / "_bench"
    bench_dir.mkdir(parents=True, exist_ok=True)
    set_shadow_visible(shadow_obj, "idle", 0)
    sc.render.engine = "CYCLES"
    sc.cycles.device = "CPU"
    sc.cycles.samples = 24
    sc.cycles.use_denoising = True
    sc.cycles.max_bounces = 4
    sc.render.resolution_x = sc.render.resolution_y = 1024
    t0 = time.perf_counter()
    render_file(sc, bench_dir / "ref24.png")
    t_ref = time.perf_counter() - t0

    configure_fast_cycles(sc)
    setup_inner_lineart_compositor(sc)
    results = {"ref24_s": round(t_ref, 3)}
    for samp in (8, 12):
        sc.cycles.samples = samp
        t1 = time.perf_counter()
        render_file(sc, bench_dir / f"cuda{samp}.png")
        results[f"cuda{samp}_s"] = round(time.perf_counter() - t1, 3)

    # Compute MAE via uv run python
    mae_py = f'''
from PIL import Image, ImageChops
ref = Image.open(r"{bench_dir / 'ref24.png'}").convert("RGB")
for s in (8, 12):
    im = Image.open(rf"{bench_dir}\\cuda{{s}}.png").convert("RGB")
    px = list(ImageChops.difference(ref, im).get_flattened_data())
    mae = sum(r + g + b for r, g, b in px) / (len(px) * 3.0)
    print(f"BENCH_MAE cuda{{s}}={{mae:.4f}}/255")
'''
    out = subprocess.check_output(
        ["uv", "run", "--project", str(REPO_ROOT / "tools" / "art-pipeline"), "--locked", "--offline", "python", "-"],
        input=mae_py, text=True,
    )
    print("BENCHMARK:", results, out.strip())


def bake_face_views(sc, arm, mzk, props, ctx, caches, shadow_obj, stage_dir: Path, head_rest_m: Matrix, head_off_rest: Vector) -> dict:
    face_meta = {}
    brows_map = {"neutral": {}, "joy": {"Fcl_BRW_Joy": 1.0}, "angry": {"Fcl_BRW_Angry": 1.0},
                 "sorrow": {"Fcl_BRW_Sorrow": 1.0}, "surprised": {"Fcl_BRW_Surprised": 1.0}}
    eyes_map = {"neutral": {}, "half": {"eyeBlinkLeft": 0.55, "eyeBlinkRight": 0.55},
                "closed": {"Fcl_EYE_Close": 1.0}, "joy": {"Fcl_EYE_Joy": 1.0},
                "fun": {"Fcl_EYE_Fun": 1.0}, "angry": {"Fcl_EYE_Angry": 1.0},
                "sorrow": {"Fcl_EYE_Sorrow": 1.0}, "surprised": {"Fcl_EYE_Surprised": 1.0}}
    mouths_map = {"closed": {}, "A": {"Fcl_MTH_A": 1.0}, "I": {"Fcl_MTH_I": 1.0},
                  "U": {"Fcl_MTH_U": 1.0}, "E": {"Fcl_MTH_E": 1.0}, "O": {"Fcl_MTH_O": 1.0},
                  "smile": {"Fcl_MTH_Joy": 1.0}, "frown": {"Fcl_MTH_Sorrow": 1.0},
                  "surprised": {"Fcl_MTH_Surprised": 1.0}, "cat": {"_mouthPress+CatMouth": 1.0}}

    non_overlay = {ms.material.name for ms in mzk.material_slots if ms.material and ms.material.name not in OVERLAY_MATS}
    face_hold = SKIN_MATS | EYEWHITE_MATS | BANG_MATS
    mouth_hold = SKIN_MATS | BANG_MATS
    gn_filter = make_face_gn_filter(mzk)

    def clear_face_keys():
        if mzk.data.shape_keys:
            for kb in mzk.data.shape_keys.key_blocks:
                kb.value = 0.0

    used_views = {c["faceView"] for c in CLIPS_SPEC.values() if c.get("faceView")}
    for vid, clip_ref in [(v, r) for v, r in (("front", "idle"), ("reading", "read")) if v in used_views]:
        vdir = stage_dir / "face" / vid
        vdir.mkdir(parents=True, exist_ok=True)
        set_visibility_mode(mzk, caches, None, None, True, gn_filter)
        apply_clip_frame(ctx, props, clip_ref, 0)
        set_prop_visible(props, None)
        if vid == "reading":
            for side in ("L", "R"):
                ctx.rot_world(f"J_Adj_{side}_FaceEye")
            clear_face_keys()
        bpy.context.view_layer.update()
        pb = arm.pose.bones["J_Bip_C_Head"]
        head_cur_m = arm.matrix_world.to_3x3() @ pb.matrix.to_3x3()
        pt_head = (arm.matrix_world @ pb.head) + ((head_cur_m @ head_rest_m.transposed()) @ head_off_rest)
        ang = clip_angle(CLIPS_SPEC[clip_ref])

        # 1. Direct & base check at full body camera (with shadow + inner lineart compositor)
        sc.render.resolution_x = sc.render.resolution_y = 1024
        sc.use_nodes = True
        set_shadow_visible(shadow_obj, clip_ref, 0)
        point_camera(sc.camera, ang, tuple(CAM_TARGET), ORTHO_SCALE)
        set_visibility_mode(mzk, caches, None, None, True, gn_filter)
        render_file(sc, vdir / "_direct_check.png")
        set_visibility_mode(mzk, caches, non_overlay, None, True, gn_filter)
        render_file(sc, vdir / "_base_check.png")
        if vid == "reading":
            set_shadow_visible(shadow_obj, None, 0)
            sc.render.resolution_x = sc.render.resolution_y = FACE_PATCH_PX * 2
            point_camera(sc.camera, ang, tuple(pt_head), FACE_ORTHO_SCALE)
            render_file(sc, vdir / "_occlusion.png")

        # 2. Face patches at 320x320 (2x of 160x160) centered at pt_head (no compositor lineart on patches)
        sc.use_nodes = False
        set_shadow_visible(shadow_obj, None, 0)
        sc.render.resolution_x = sc.render.resolution_y = FACE_PATCH_PX * 2
        point_camera(sc.camera, ang, tuple(pt_head), FACE_ORTHO_SCALE)

        # EyeWhite & build-only bangs masks
        set_visibility_mode(mzk, caches, EYEWHITE_MATS, BANG_MATS | SKIN_MATS, False, gn_filter)
        render_file(sc, vdir / "_eyewhite.png")
        set_visibility_mode(mzk, caches, BANG_MATS, None, False, gn_filter)
        render_file(sc, vdir / "_bangs_mask.png")

        # Iris (clean circular iris behind bangs & lashes)
        clear_face_keys()
        set_visibility_mode(mzk, caches, IRIS_MATS, None, False, gn_filter)
        render_file(sc, vdir / "iris.png")

        # Brows (hold out skin/eyewhite/bangs)
        brow_rel = {}
        for bk, bkeys in brows_map.items():
            clear_face_keys()
            ctx.set_face(bkeys)
            set_visibility_mode(mzk, caches, BROW_MATS, face_hold, False, gn_filter)
            rel = f"face/{vid}/brows/{bk}.png"
            render_file(sc, stage_dir / rel)
            brow_rel[bk] = rel

        # Eyes + eyelid skin patch (both holding out bangs)
        eye_rel = {}
        for ek, ekeys in eyes_map.items():
            clear_face_keys()
            ctx.set_face(ekeys)
            set_visibility_mode(mzk, caches, EYE_LASH_MATS, face_hold, False, gn_filter)
            rel = f"face/{vid}/eyes/{ek}.png"
            render_file(sc, stage_dir / rel)
            if ek in ("half", "closed", "joy", "fun", "angry", "sorrow"):
                set_visibility_mode(mzk, caches, SKIN_MATS, BANG_MATS, False, gn_filter)
                render_file(sc, vdir / f"_skin_{ek}.png")
            eye_rel[ek] = rel

        # Mouths (hold out skin + bangs)
        mouth_rel = {}
        for mk, mkeys in mouths_map.items():
            clear_face_keys()
            ctx.set_face(mkeys)
            set_visibility_mode(mzk, caches, MOUTH_MATS, mouth_hold, False, gn_filter)
            rel = f"face/{vid}/mouths/{mk}.png"
            render_file(sc, stage_dir / rel)
            mouth_rel[mk] = rel

        face_meta[vid] = {
            "baseSize": [FACE_PATCH_PX, FACE_PATCH_PX],
            "anchor": [0.5, 0.5],
            "irisRange": [3, 4] if vid == "reading" else [3, 2],
            "brows": brow_rel,
            "eyes": eye_rel,
            "iris": f"face/{vid}/iris.png",
            "mouths": mouth_rel,
            "bangs": None,
        }

    sc.use_nodes = True
    set_visibility_mode(mzk, caches, None, None, True, gn_filter)
    sc.render.resolution_x = sc.render.resolution_y = 1024
    return face_meta


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--benchmark", action="store_true")
    parser.add_argument("--only-face", action="store_true")
    parser.add_argument("--illustration", action="store_true", help="Render approved 03 to its separate sprite-build-03 tree.")
    parser.add_argument("--bodies-only", action="store_true", help="Stage raw clips now, finish later with --only-face.")
    parser.add_argument("--stage-face", action="store_true", help="Stage facial views independently of the body batch.")
    parser.add_argument("--reuse-face", action="store_true", help="Reuse the staged facial views when postprocessing.")
    parser.add_argument("--stage-stand", action="store_true", help="Render standalone desk and book on the same design canvas.")
    parser.add_argument("--gate1", action="store_true")
    parser.add_argument("--clips", nargs="*", help="Optional subset of clip ids to re-render into existing raw_manifest")
    args, _ = parser.parse_known_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])

    if not bpy.app.background:
        parser.error("Run in a separate Blender background process.")
    master = REPO_ROOT / ".local" / "sprite-build" / "q" / "aqua_q_master.blend"
    out_dir = master.parent if not args.illustration else REPO_ROOT / ".local" / "sprite-build-03" / "q"
    raw_root = out_dir / "raw_frames"
    stage_dir = out_dir / "_bake_1024"
    raw_root.mkdir(parents=True, exist_ok=True)
    stage_dir.mkdir(parents=True, exist_ok=True)

    bpy.ops.wm.open_mainfile(filepath=str(master))
    sc = bpy.context.scene
    shadow_obj = ensure_shadow_plane()
    if args.benchmark:
        run_benchmark(sc, out_dir, shadow_obj)
        return

    configure_fast_cycles(sc)
    setup_inner_lineart_compositor(sc)
    arm = bpy.data.objects["Prefab rig | 171 ordered original bind matrices"]
    mzk = bpy.data.objects["Mzkagami | Original full body, with native vertex IDs"]
    arm.animation_data_clear()
    ctx, props = PoseCtx(arm, mzk), ensure_props(arm)
    if args.stage_stand:
        from q_reading import make_stand
        stands = make_stand()
    if args.illustration:
        from q_illustration import illustrate, walk_sampling
        illustrate(sc, mzk, production=True)
        sc.render.use_persistent_data = True
    if args.stage_stand:
        apply_clip_frame(ctx, props, "put_book", CLIPS_SPEC["put_book"]["frames"] - 1)
        point_camera(sc.camera, FACING_ANGLES["three_quarter"], tuple(CAM_TARGET), ORTHO_SCALE)
        for obj in bpy.data.objects:
            if obj.type == "MESH":
                obj.hide_render = obj not in stands and obj != shadow_obj and obj != props["book"]
        for name in ("book-stand", "book-rest"):
            props["book"].hide_render = name == "book-stand"
            render_file(sc, stage_dir / "props" / (name + ".png"))
        sc.render.use_persistent_data = False
        return
    caches = make_mat_caches(mzk)
    non_overlay = {ms.material.name for ms in mzk.material_slots if ms.material and ms.material.name not in OVERLAY_MATS}

    head_bone = arm.data.bones["J_Bip_C_Head"]
    head_rest_m = head_bone.matrix_local.to_3x3()
    head_off_rest = HEAD_REST_WORLD - (arm.matrix_world @ head_bone.head_local)
    point_camera(sc.camera, 0.0, tuple(CAM_TARGET), ORTHO_SCALE)
    _, pivot_y = world_to_norm(Vector((0.0, 0.0, 0.0)), sc.camera)
    pivot = [0.5, round(pivot_y, 4)]

    manifest_path = raw_root / "raw_manifest.json"
    if args.stage_face:
        face = bake_face_views(sc, arm, mzk, props, ctx, caches, shadow_obj, stage_dir, head_rest_m, head_off_rest)
        (stage_dir / "face.json").write_text(json.dumps(face), encoding="utf-8")
        sc.render.use_persistent_data = False
        return
    if args.gate1:
        gate_specs = {"idle": (0, 4, 8), "thinking": (3,), "speaking": (3,), "sit": (3,), "nap": (2,)}
        apply_clip_frame(ctx, props, "idle", 0)
        set_shadow_visible(shadow_obj, "idle", 0)
        set_visibility_mode(mzk, caches, None, None, True)
        for vn, ang, tgt, scale in (
            ("front", 0.0, (0.0, 0.0, 0.67), 1.48), ("three_quarter", 40.0, (0.0, 0.0, 0.67), 1.48),
            ("side", 90.0, (0.0, 0.08, 0.67), 1.48), ("back", 180.0, (0.0, 0.0, 0.67), 1.48),
            ("face", 0.0, (0.0, -0.02, 0.86), 0.56),
        ):
            point_camera(sc.camera, ang, tgt, scale)
            render_file(sc, stage_dir / "gate1" / f"cmp_{vn}.png")
        clips_meta = {}
        for cid, fidxs in gate_specs.items():
            spec = CLIPS_SPEC[cid]
            ang = clip_angle(spec)
            hide_face = spec["faceOverlay"] != "none"
            frames_meta = []
            for fi in fidxs:
                apply_clip_frame(ctx, props, cid, fi)
                set_shadow_visible(shadow_obj, cid, fi)
                point_camera(sc.camera, ang, tuple(CAM_TARGET), ORTHO_SCALE)
                set_visibility_mode(mzk, caches, non_overlay if hide_face else None, None, True)
                rel = f"clips/{cid}/{cid}_{fi:03d}.png"
                render_file(sc, stage_dir / rel)
                entry = {"file": rel}
                if hide_face:
                    entry["head"] = compute_head_anchor(arm, sc.camera, head_rest_m, head_off_rest)
                frames_meta.append(entry)
            c_obj = {"fps": spec["fps"], "loop": spec["loop"], "facing": spec["facing"],
                     "mirrorable": spec["mirrorable"], "faceOverlay": spec["faceOverlay"], "pivot": pivot, "frames": frames_meta}
            if spec["faceView"]:
                c_obj["faceView"] = spec["faceView"]
            clips_meta[cid] = c_obj
        raw_manifest = {"form": "q", "designWidth": DESIGN_SIZE, "designHeight": DESIGN_SIZE, "pivot": pivot,
                        "hitZones": {"head": [0.32, 0.06, 0.68, 0.48], "body": [0.30, 0.48, 0.70, 0.92], "tail": [0.24, 0.74, 0.76, 0.95]},
                        "clips": clips_meta}
    elif args.only_face and manifest_path.is_file():
        raw_manifest = json.loads(manifest_path.read_text(encoding="utf-8"))
    else:
        existing_clips = json.loads(manifest_path.read_text(encoding="utf-8")).get("clips", {}) if (args.clips and manifest_path.is_file()) else {}
        clips_meta = dict(existing_clips)
        target_clips = args.clips if args.clips else CLIP_ORDER
        t_start = time.perf_counter()
        for cid in CLIP_ORDER:
            if cid not in target_clips:
                continue
            spec = CLIPS_SPEC[cid]
            ang = clip_angle(spec)
            hide_face = spec["faceOverlay"] != "none"
            frames_meta = []
            samples = []
            with walk_sampling(sc) if args.illustration and cid == "walk" else nullcontext():
                for fi in range(spec["frames"]):
                    apply_clip_frame(ctx, props, cid, fi)
                    set_shadow_visible(shadow_obj, cid, fi)
                    point_camera(sc.camera, ang, tuple(CAM_TARGET), ORTHO_SCALE)
                    set_visibility_mode(mzk, caches, non_overlay if hide_face else None, None, True)
                    rel = f"clips/{cid}/{cid}_{fi:03d}.png"
                    render_file(sc, stage_dir / rel)
                    entry = {"file": rel}
                    if hide_face:
                        entry["head"] = compute_head_anchor(arm, sc.camera, head_rest_m, head_off_rest)
                    if cid == "walk":
                        samples.append(walk_sample(arm, sc.camera, fi / spec["frames"]))
                    frames_meta.append(entry)
            c_obj = {"fps": spec["fps"], "loop": spec["loop"], "facing": spec["facing"],
                     "mirrorable": spec["mirrorable"], "faceOverlay": spec["faceOverlay"], "pivot": pivot, "frames": frames_meta}
            if samples:
                c_obj["groundY"] = world_to_norm(Vector((0, 0, 0)), sc.camera)[1]
                c_obj["gait"] = {"kind": "ground", "direction": -1, "distance": WALK_DISTANCE, "samples": samples}
            if spec["faceView"]:
                c_obj["faceView"] = spec["faceView"]
            clips_meta[cid] = c_obj
            if spec.get("faceView") == "reading":
                # This close-up was rendered through the posed camera, with
                # the reference roll already present in every facial tile.
                reference = frames_meta[0]["head"]["rot"]
                for frame in frames_meta:
                    frame["head"]["rot"] = round(frame["head"]["rot"] - reference, 5)
            print(f"BAKED_CLIP {cid} ({spec['frames']}f) elapsed={time.perf_counter() - t_start:.1f}s", flush=True)
        raw_manifest = {"form": "q", "designWidth": DESIGN_SIZE, "designHeight": DESIGN_SIZE, "pivot": pivot,
                        "hitZones": {"head": [0.32, 0.06, 0.68, 0.48], "body": [0.30, 0.48, 0.70, 0.92], "tail": [0.24, 0.74, 0.76, 0.95]},
                        "clips": clips_meta}

    if args.bodies_only:
        manifest_path.write_text(json.dumps(raw_manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        sc.render.use_persistent_data = False
        return
    raw_manifest["face"] = (json.loads((stage_dir / "face.json").read_text(encoding="utf-8"))
                            if args.reuse_face else
                            bake_face_views(sc, arm, mzk, props, ctx, caches, shadow_obj, stage_dir, head_rest_m, head_off_rest))
    sc.render.use_persistent_data = False
    manifest_path.write_text(json.dumps(raw_manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    py_src = (POST_BATCH_PY.replace("{BLENDER_DIR}", str(BLENDER_DIR))
              .replace("{RAW_ROOT}", str(raw_root)).replace("{STAGE_DIR}", str(stage_dir))
              .replace("{FACE_PX}", str(FACE_PATCH_PX)).replace("{GATE1}", "1" if args.gate1 else "0"))
    subprocess.run(
        ["uv", "run", "--project", str(REPO_ROOT / "tools" / "art-pipeline"), "--locked", "--offline", "python", "-"],
        input=py_src, text=True, check=True,
    )


if __name__ == "__main__":
    main()
