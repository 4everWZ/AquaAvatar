"""Render Cycles illustration QA views from upgraded Aqua Chibi `.blend` and export `.glb`.

Uses Cycles GPU + existing illustration inner-lineart compositor + transparent RGBA PNGs
for renders and self-contained `glb_bake_utils.py` seam-free texture baking, alpha-cutout
preservation (`CLIP`/`BLEND`), outline-hull stripping, and shape-key preservation.
"""

from __future__ import annotations

import argparse
import json
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

HERE = Path(__file__).resolve().parent
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from glb_bake_utils import export_clean_glb  # noqa: E402

REPO_ROOT = HERE.parents[2]
DEFAULT_GLB_OUT = REPO_ROOT / ".local" / "models" / "chibi_v1" / "aqua_chibi_v1.glb"
DEFAULT_REVIEW_DIR = REPO_ROOT / ".local" / "reviews" / "tail-11" / "chibi"
BODY_NAME = "Mzkagami | Original full body, with native vertex IDs"


def _configure_cycles_rgba(samples: int = 20, gpu: bool = True) -> None:
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.samples = samples
    scene.cycles.use_adaptive_sampling = False
    scene.cycles.use_denoising = False
    scene.cycles.seed = 0
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.image_settings.color_depth = "8"
    scene.render.film_transparent = True
    scene.render.use_persistent_data = True
    if gpu:
        try:
            from q_actions import configure_fast_cycles

            configure_fast_cycles(scene)
            scene.cycles.samples = samples
        except Exception:
            scene.cycles.device = "CPU"
    else:
        scene.cycles.device = "CPU"


def _set_camera(cam: bpy.types.Object, target: Vector, az_deg: float, el_deg: float,
                ortho_scale: float, dist: float = 4.2) -> None:
    az, el = math.radians(az_deg), math.radians(el_deg)
    axis = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
    cam.location = target + axis * dist
    cam.rotation_euler = (-axis).to_track_quat("-Z", "Y").to_euler()
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = ortho_scale
    cam.data.clip_start = 0.05
    cam.data.clip_end = 25.0
    bpy.context.view_layer.update()


def _reset_expression_shape_keys() -> None:
    body = bpy.data.objects.get(BODY_NAME)
    if body and body.data.shape_keys:
        for kb in body.data.shape_keys.key_blocks:
            if kb.name == "Basis":
                continue
            if kb.name.startswith("Q05 "):
                kb.value = 1.0
            else:
                kb.value = 0.0


def _render_views(review_dir: Path, samples: int, gpu: bool) -> list[str]:
    review_dir.mkdir(parents=True, exist_ok=True)
    _reset_expression_shape_keys()
    _configure_cycles_rgba(samples=samples, gpu=gpu)

    cam_d = bpy.data.cameras.new("QA_Cam")
    cam_o = bpy.data.objects.new("QA_Cam", cam_d)
    bpy.context.scene.collection.objects.link(cam_o)
    bpy.context.scene.camera = cam_o

    full_tgt = Vector((0.0, 0.06, 0.65))
    root_tgt = Vector((0.0, 0.14, 0.36))
    face_tgt = Vector((0.0, -0.02, 0.90))

    views = [
        ("front.png", full_tgt, 0, 1, 1.48, 960),
        ("angle.png", full_tgt, 42, 2, 1.48, 960),
        ("side.png", full_tgt, 90, 1, 1.48, 960),
        ("back-angle.png", full_tgt, 135, 3, 1.48, 960),
        ("rear.png", full_tgt, 180, 1, 1.48, 960),
        ("hero.png", full_tgt, 120, 10, 1.48, 960),
        ("root-side.png", root_tgt, 90, 2, 0.68, 960),
        ("root-angle.png", root_tgt, 135, 6, 0.68, 960),
        ("root-rear.png", root_tgt, 180, 4, 0.68, 960),
        ("desktop-320.png", full_tgt, 26, 4, 1.48, 320),
    ]

    scene = bpy.context.scene
    rendered = []
    for fname, tgt, az, el, sc, res in views:
        _set_camera(cam_o, tgt, az, el, sc)
        scene.render.resolution_x = res
        scene.render.resolution_y = res
        out_p = review_dir / fname
        scene.render.filepath = str(out_p.resolve())
        bpy.ops.render.render(write_still=True)
        rendered.append(str(out_p))

    # Render AI Care 2x2 expression sheet cleanly from real sculpted body shape keys
    presets = (
        ("Mouth_Gulp_Open", {"Mouth_Gulp_Open": 1.0}),
        ("Cheek_Puff_Chew", {"Cheek_Puff_Chew": 1.0}),
        ("Eye_Peek_Curious", {"Eye_Peek_Curious": 1.0}),
        ("Eye_Happy_Arc", {"Eye_Happy_Arc": 1.0}),
    )
    body = bpy.data.objects.get(BODY_NAME)
    tiles = []
    for ename, weights in presets:
        _reset_expression_shape_keys()
        if body and body.data.shape_keys:
            for k, val in weights.items():
                kb = body.data.shape_keys.key_blocks.get(k)
                if kb is not None:
                    kb.value = float(val)
        _set_camera(cam_o, face_tgt, 6, 1.5, 0.58)
        scene.render.resolution_x = 448
        scene.render.resolution_y = 448
        tmp = review_dir / f"_expr_{ename}.png"
        scene.render.filepath = str(tmp.resolve())
        bpy.ops.render.render(write_still=True)
        img = bpy.data.images.load(str(tmp.resolve()), check_existing=False)
        arr = np.empty(448 * 448 * 4, dtype=np.float32)
        img.pixels.foreach_get(arr)
        tiles.append(arr.reshape((448, 448, 4)))
        bpy.data.images.remove(img)
        tmp.unlink(missing_ok=True)
    _reset_expression_shape_keys()

    canvas = np.zeros((448 * 2, 448 * 2, 4), dtype=np.float32)
    for tile, (ox, oy) in zip(tiles, ((0, 448), (448, 448), (0, 0), (448, 0))):
        canvas[oy : oy + 448, ox : ox + 448, :] = tile
    sheet = bpy.data.images.new("_Expr2x2", width=448 * 2, height=448 * 2, alpha=True)
    sheet.pixels.foreach_set(canvas.ravel())
    sheet_p = review_dir / "expressions.png"
    sheet.filepath_raw = str(sheet_p.resolve())
    sheet.file_format = "PNG"
    sheet.save()
    bpy.data.images.remove(sheet)
    rendered.append(str(sheet_p))

    bpy.data.objects.remove(cam_o, do_unlink=True)
    bpy.data.cameras.remove(cam_d, do_unlink=True)
    return rendered


def _export_glb(out_glb: Path, max_tex_size: int) -> dict:
    _reset_expression_shape_keys()
    return export_clean_glb(out_glb, max_tex_size=max_tex_size, bake_q05_keys=True)


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[1:]
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    p = argparse.ArgumentParser()
    p.add_argument("--out-glb", type=Path, default=DEFAULT_GLB_OUT)
    p.add_argument("--review-dir", type=Path, default=DEFAULT_REVIEW_DIR)
    p.add_argument("--max-tex-size", type=int, default=1024)
    p.add_argument("--samples", type=int, default=20)
    p.add_argument("--gpu", action="store_true")
    p.add_argument("--skip-render", action="store_true")
    p.add_argument("--skip-glb", action="store_true")
    return p.parse_args(argv)


def main() -> None:
    args = _parse_args()
    res = {}
    if not args.skip_render:
        res["rendered"] = _render_views(args.review_dir, samples=args.samples, gpu=args.gpu)
    if not args.skip_glb:
        res["export"] = _export_glb(args.out_glb, args.max_tex_size)
    print("EXPORT_V1_RESULT:", json.dumps(res, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
