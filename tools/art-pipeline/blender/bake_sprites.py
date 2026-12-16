"""Step 2B: Fast 2x supersampled batch bake of all 16 Q clips & face overlay patches."""

from __future__ import annotations

import argparse
import json
import math
import subprocess
import sys
import time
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
    configure_fast_cycles,
    point_camera,
)
from q_actions_core import PoseCtx, ensure_props, set_prop_visible  # noqa: E402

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
ORTHO_SCALE = 1.56
CAM_TARGET = Vector((0.0, 0.05, 0.67))
FACE_PATCH_PX = 160
FACE_ORTHO_SCALE = ORTHO_SCALE * (FACE_PATCH_PX / DESIGN_SIZE)
HEAD_REST_WORLD = Vector((0.0, -0.095, 0.812))

POST_BATCH_PY = r'''
import json
from pathlib import Path
from PIL import Image, ImageChops, ImageFilter

raw_root = Path(r"{RAW_ROOT}")
stage_dir = Path(r"{STAGE_DIR}")

def add_graded_contour(im: Image.Image) -> Image.Image:
    im = im.convert("RGBA")
    mask64 = im.getchannel("A").point(lambda a: 255 if a > 64 else 0)
    rgb = Image.composite(im.convert("RGB"), Image.new("RGB", im.size, (0, 0, 0)), mask64)
    mr, mg, mb = (c.filter(ImageFilter.MaxFilter(5)) for c in rgb.split())
    a = im.getchannel("A")
    ring = ImageChops.subtract(a.filter(ImageFilter.MaxFilter(5)), a)
    skin_m = ImageChops.darker(
        Image.eval(ImageChops.subtract(mr, mb), lambda v: 255 if v > 22 else 0),
        Image.eval(mr, lambda v: 255 if v > 190 else 0),
    )
    spread = ImageChops.subtract(
        ImageChops.lighter(ImageChops.lighter(mr, mg), mb),
        ImageChops.darker(ImageChops.darker(mr, mg), mb),
    )
    white_m = ImageChops.darker(
        Image.eval(ImageChops.darker(ImageChops.darker(mr, mg), mb), lambda v: 255 if v > 155 else 0),
        Image.eval(spread, lambda v: 255 if v < 68 else 0),
    )
    ink = Image.new("RGB", im.size, (18, 26, 64))
    ink = Image.composite(Image.new("RGB", im.size, (104, 118, 174)), ink, white_m)
    ink = Image.composite(Image.new("RGB", im.size, (118, 72, 58)), ink, skin_m)
    outline = Image.merge("RGBA", (*ink.split(), ring.point(lambda v: min(230, v))))
    return Image.alpha_composite(outline, im)

manifest = json.loads((raw_root / "raw_manifest.json").read_text(encoding="utf-8"))
total_frames = 0
for cid, cspec in manifest["clips"].items():
    for fr in cspec["frames"]:
        src = stage_dir / fr["file"]
        dst = raw_root / fr["file"]
        dst.parent.mkdir(parents=True, exist_ok=True)
        with Image.open(src) as im:
            add_graded_contour(im).resize((512, 512), Image.Resampling.LANCZOS).save(dst)
        total_frames += 1

# Process face overlay patches (320 -> 160 Lanczos; eyelid skin mask for closed/squint eye states)
fpx = int(r"{FACE_PX}")
for vid, vspec in manifest["face"].items():
    ew_src = stage_dir / "face" / vid / "_eyewhite.png"
    ew_mask = Image.open(ew_src).convert("RGBA").getchannel("A").filter(ImageFilter.MaxFilter(7))
    ew_mask = ew_mask.point(lambda v: 255 if v > 20 else 0)
    for grp in ("brows", "eyes", "mouths"):
        for k, rel in vspec[grp].items():
            dst = raw_root / rel
            dst.parent.mkdir(parents=True, exist_ok=True)
            im = Image.open(stage_dir / rel).convert("RGBA")
            if grp == "eyes" and k in ("half", "closed", "joy", "fun", "angry", "sorrow"):
                skin_p = stage_dir / "face" / vid / f"_skin_{k}.png"
                if skin_p.is_file():
                    sk = Image.open(skin_p).convert("RGBA")
                    sk.putalpha(ImageChops.darker(sk.getchannel("A"), ew_mask))
                    im = Image.alpha_composite(sk, im)
            im.resize((fpx, fpx), Image.Resampling.LANCZOS).save(dst)
    for single in ("iris", "bangs"):
        if vspec.get(single):
            dst = raw_root / vspec[single]
            dst.parent.mkdir(parents=True, exist_ok=True)
            Image.open(stage_dir / vspec[single]).convert("RGBA").resize((fpx, fpx), Image.Resampling.LANCZOS).save(dst)

# Composite check per view against direct face frame
checks = {}
for vid in manifest["face"]:
    dir_p = stage_dir / "face" / vid / "_direct_check.png"
    base_p = stage_dir / "face" / vid / "_base_check.png"
    if not (dir_p.is_file() and base_p.is_file()):
        continue
    d_im = Image.open(dir_p).convert("RGBA").resize((512, 512), Image.Resampling.LANCZOS)
    b_im = add_graded_contour(Image.open(base_p)).resize((512, 512), Image.Resampling.LANCZOS)
    vspec = manifest["face"][vid]
    clip_id = "idle" if vid == "front" else "walk"
    hd = manifest["clips"][clip_id]["frames"][0]["head"]
    comp = b_im.copy()
    hx_f, hy_f = hd["x"] * 512 - fpx * 0.5, hd["y"] * 512 - fpx * 0.5
    hx, hy = int(hx_f), int(hy_f)
    fx, fy = hx_f - hx, hy_f - hy
    for rel in (vspec["iris"], vspec["eyes"]["neutral"], vspec["brows"]["neutral"], vspec["mouths"]["closed"], vspec["bangs"]):
        if rel:
            patch = Image.open(raw_root / rel).convert("RGBA")
            if fx > 1e-3 or fy > 1e-3:
                patch = patch.transform((fpx + 2, fpx + 2), Image.Transform.AFFINE, (1, 0, -fx, 0, 1, -fy), Image.Resampling.BILINEAR)
            comp.alpha_composite(patch, (hx, hy))
    d_im_c = add_graded_contour(Image.open(dir_p)).resize((512, 512), Image.Resampling.LANCZOS)
    dp, cp = d_im_c.load(), comp.load()
    errs = [(abs(dp[x, y][0] - cp[x, y][0]) + abs(dp[x, y][1] - cp[x, y][1]) + abs(dp[x, y][2] - cp[x, y][2])) / 3.0
            for y in range(60, 290) for x in range(130, 382) if dp[x, y][3] > 16]
    mae = sum(errs) / max(1, len(errs))
    checks[vid] = round(mae, 4)
    comp.save(raw_root.parent / f"face_composite_{vid}.png")

print(f"POST_BATCH_OK frames={total_frames} composite_mae={checks}")
'''


def world_to_norm(pt: Vector, cam) -> tuple[float, float]:
    mat = cam.matrix_world.inverted()
    local = mat @ pt
    half = cam.data.ortho_scale * 0.5
    u = 0.5 + local.x / (2.0 * half)
    v = 0.5 - local.y / (2.0 * half)
    return float(u), float(v)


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


def make_mat_caches(mzk):
    orig_slots = [s.material for s in mzk.material_slots]
    other_objs = [o for o in bpy.data.objects if o.type == "MESH" and o != mzk]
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


def run_benchmark(sc, out_dir: Path):
    bench_dir = out_dir / "_bench"
    bench_dir.mkdir(parents=True, exist_ok=True)
    # Reference 24-sample CPU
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


def bake_face_views(sc, arm, mzk, props, ctx, caches, stage_dir: Path, head_rest_m: Matrix, head_off_rest: Vector) -> dict:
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
    bang_hold = non_overlay - BANG_MATS
    face_hold = SKIN_MATS | EYEWHITE_MATS
    gn_filter = make_face_gn_filter(mzk)

    def clear_face_keys():
        if mzk.data.shape_keys:
            for kb in mzk.data.shape_keys.key_blocks:
                kb.value = 0.0

    used_views = {c["faceView"] for c in CLIPS_SPEC.values() if c.get("faceView")}
    for vid, clip_ref in [(v, r) for v, r in (("front", "idle"), ("three_quarter", "walk")) if v in used_views]:
        vdir = stage_dir / "face" / vid
        vdir.mkdir(parents=True, exist_ok=True)
        set_visibility_mode(mzk, caches, None, None, True, gn_filter)
        apply_clip_frame(ctx, props, clip_ref, 0)
        set_prop_visible(props, None)
        pb = arm.pose.bones["J_Bip_C_Head"]
        head_cur_m = arm.matrix_world.to_3x3() @ pb.matrix.to_3x3()
        pt_head = (arm.matrix_world @ pb.head) + ((head_cur_m @ head_rest_m.transposed()) @ head_off_rest)
        ang = FACING_ANGLES[vid]

        # 1. Direct & base check at full body camera (for composite verification)
        sc.render.resolution_x = sc.render.resolution_y = 1024
        point_camera(sc.camera, ang, tuple(CAM_TARGET), ORTHO_SCALE)
        set_visibility_mode(mzk, caches, None, None, True, gn_filter)
        render_file(sc, vdir / "_direct_check.png")
        set_visibility_mode(mzk, caches, non_overlay, None, True, gn_filter)
        render_file(sc, vdir / "_base_check.png")

        # 2. Face patches at 320x320 (2x of 160x160) centered at pt_head
        sc.render.resolution_x = sc.render.resolution_y = FACE_PATCH_PX * 2
        point_camera(sc.camera, ang, tuple(pt_head), FACE_ORTHO_SCALE)

        # EyeWhite alpha mask for closed/squinted eyelids
        set_visibility_mode(mzk, caches, EYEWHITE_MATS, BANG_MATS | SKIN_MATS, False, gn_filter)
        render_file(sc, vdir / "_eyewhite.png")

        # Iris (clean circular iris behind bangs & lashes)
        clear_face_keys()
        set_visibility_mode(mzk, caches, IRIS_MATS, None, False, gn_filter)
        render_file(sc, vdir / "iris.png")

        # Bangs occlusion layer (order 28; hold out headband/bows/collar/skin/back-hair so bangs only cover face)
        set_visibility_mode(mzk, caches, BANG_MATS, bang_hold, False, gn_filter)
        render_file(sc, stage_dir / f"face/{vid}/bangs.png")

        # Brows
        brow_rel = {}
        for bk, bkeys in brows_map.items():
            clear_face_keys()
            ctx.set_face(bkeys)
            set_visibility_mode(mzk, caches, BROW_MATS, face_hold, False, gn_filter)
            rel = f"face/{vid}/brows/{bk}.png"
            render_file(sc, stage_dir / rel)
            brow_rel[bk] = rel

        # Eyes + eyelid skin patch for closed/squint expressions
        eye_rel = {}
        for ek, ekeys in eyes_map.items():
            clear_face_keys()
            ctx.set_face(ekeys)
            set_visibility_mode(mzk, caches, EYE_LASH_MATS, face_hold, False, gn_filter)
            rel = f"face/{vid}/eyes/{ek}.png"
            render_file(sc, stage_dir / rel)
            if ek in ("half", "closed", "joy", "fun", "angry", "sorrow"):
                set_visibility_mode(mzk, caches, SKIN_MATS, None, False, gn_filter)
                render_file(sc, vdir / f"_skin_{ek}.png")
            eye_rel[ek] = rel

        # Mouths (hold out opaque face skin so hidden mouth cavity stays masked when closed)
        mouth_rel = {}
        for mk, mkeys in mouths_map.items():
            clear_face_keys()
            ctx.set_face(mkeys)
            set_visibility_mode(mzk, caches, MOUTH_MATS, SKIN_MATS, False, gn_filter)
            rel = f"face/{vid}/mouths/{mk}.png"
            render_file(sc, stage_dir / rel)
            mouth_rel[mk] = rel

        face_meta[vid] = {
            "baseSize": [FACE_PATCH_PX, FACE_PATCH_PX],
            "anchor": [0.5, 0.5],
            "irisRange": [6, 4],
            "brows": brow_rel,
            "eyes": eye_rel,
            "iris": f"face/{vid}/iris.png",
            "mouths": mouth_rel,
            "bangs": f"face/{vid}/bangs.png",
        }

    set_visibility_mode(mzk, caches, None, None, True, gn_filter)
    sc.render.resolution_x = sc.render.resolution_y = 1024
    return face_meta


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--benchmark", action="store_true")
    parser.add_argument("--only-face", action="store_true")
    parser.add_argument("--clips", nargs="*", help="Optional subset of clip ids to re-render into existing raw_manifest")
    args, _ = parser.parse_known_args(sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else [])

    out_dir = REPO_ROOT / ".local" / "sprite-build" / "q"
    raw_root = out_dir / "raw_frames"
    stage_dir = out_dir / "_bake_1024"
    raw_root.mkdir(parents=True, exist_ok=True)
    stage_dir.mkdir(parents=True, exist_ok=True)

    bpy.ops.wm.open_mainfile(filepath=str(out_dir / "aqua_q_master.blend"))
    sc = bpy.context.scene
    if args.benchmark:
        run_benchmark(sc, out_dir)
        return

    configure_fast_cycles(sc)
    arm = bpy.data.objects["Prefab rig | 171 ordered original bind matrices"]
    mzk = bpy.data.objects["Mzkagami | Original full body, with native vertex IDs"]
    arm.animation_data_clear()
    ctx, props = PoseCtx(arm, mzk), ensure_props(arm)
    caches = make_mat_caches(mzk)
    non_overlay = {ms.material.name for ms in mzk.material_slots if ms.material and ms.material.name not in OVERLAY_MATS}

    # Reference J_Bip_C_Head rotation & offset from bone head to face center
    head_bone = arm.data.bones["J_Bip_C_Head"]
    head_rest_m = head_bone.matrix_local.to_3x3()
    head_off_rest = HEAD_REST_WORLD - (arm.matrix_world @ head_bone.head_local)

    # Exact floor pivot from ortho projection of (0,0,0)
    point_camera(sc.camera, 0.0, tuple(CAM_TARGET), ORTHO_SCALE)
    _, pivot_y = world_to_norm(Vector((0.0, 0.0, 0.0)), sc.camera)
    pivot = [0.5, round(pivot_y, 4)]

    manifest_path = raw_root / "raw_manifest.json"
    if args.only_face and manifest_path.is_file():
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
            ang = FACING_ANGLES[spec["facing"]]
            hide_face = spec["faceOverlay"] != "none"
            frames_meta = []
            for fi in range(spec["frames"]):
                apply_clip_frame(ctx, props, cid, fi)
                point_camera(sc.camera, ang, tuple(CAM_TARGET), ORTHO_SCALE)
                set_visibility_mode(mzk, caches, non_overlay if hide_face else None, None, True)
                rel = f"clips/{cid}/{cid}_{fi:03d}.png"
                render_file(sc, stage_dir / rel)
                entry = {"file": rel}
                if hide_face:
                    entry["head"] = compute_head_anchor(arm, sc.camera, head_rest_m, head_off_rest)
                frames_meta.append(entry)
            c_obj = {
                "fps": spec["fps"], "loop": spec["loop"], "facing": spec["facing"],
                "mirrorable": spec["mirrorable"], "faceOverlay": spec["faceOverlay"],
                "pivot": pivot, "frames": frames_meta,
            }
            if spec["faceView"]:
                c_obj["faceView"] = spec["faceView"]
            clips_meta[cid] = c_obj
            print(f"BAKED_CLIP {cid} ({spec['frames']}f) elapsed={time.perf_counter() - t_start:.1f}s")

        raw_manifest = {
            "form": "q", "designWidth": DESIGN_SIZE, "designHeight": DESIGN_SIZE, "pivot": pivot,
            "hitZones": {"head": [0.32, 0.06, 0.68, 0.48], "body": [0.30, 0.48, 0.70, 0.92], "tail": [0.24, 0.74, 0.76, 0.95]},
            "clips": clips_meta,
        }

    raw_manifest["face"] = bake_face_views(sc, arm, mzk, props, ctx, caches, stage_dir, head_rest_m, head_off_rest)
    manifest_path.write_text(json.dumps(raw_manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    py_src = POST_BATCH_PY.replace("{RAW_ROOT}", str(raw_root)).replace("{STAGE_DIR}", str(stage_dir)).replace("{FACE_PX}", str(FACE_PATCH_PX))
    subprocess.run(
        ["uv", "run", "--project", str(REPO_ROOT / "tools" / "art-pipeline"), "--locked", "--offline", "python", "-"],
        input=py_src, text=True, check=True,
    )


if __name__ == "__main__":
    main()
