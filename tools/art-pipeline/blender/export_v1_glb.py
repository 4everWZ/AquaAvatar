"""Render 11 turnaround/QA views from upgraded sculpted Aqua Chibi `.blend` and export `.glb`.

Inherits battle-tested texture bake, 8-pass RGB dilation, alpha cutout (`CLIP`/`BLEND`),
credit billboard pruning, and shape-key preservation from `Tuber_Studio/tools/export_aqua_3d_glb.py`.
"""

from __future__ import annotations

import argparse
import importlib.util
import json
import math
import sys
from pathlib import Path

import bmesh
import bpy
import numpy as np
from mathutils import Vector

REPO_ROOT = Path(__file__).resolve().parents[3]
DEFAULT_GLB_OUT = REPO_ROOT / ".local" / "models" / "chibi_v1" / "aqua_chibi_v1.glb"
DEFAULT_REVIEW_DIR = REPO_ROOT / ".local" / "reviews" / "tail-10" / "chibi"
TUBER_EXPORTER = REPO_ROOT.parent / "Tuber_Studio" / "tools" / "export_aqua_3d_glb.py"
BODY_NAME = "Mzkagami | Original full body, with native vertex IDs"


def _load_tuber_exporter():
    spec = importlib.util.spec_from_file_location("tuber_export_aqua_3d_glb", str(TUBER_EXPORTER))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


def _ensure_studio_light_and_floor() -> tuple[bpy.types.Object, list[bpy.types.Object]]:
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    if hasattr(scene.eevee, "taa_render_samples"):
        scene.eevee.taa_render_samples = 20
    scene.view_settings.view_transform = "Standard"
    scene.view_settings.look = "None"
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGB"
    scene.render.film_transparent = False
    scene.use_nodes = False
    world = scene.world or bpy.data.worlds.new("QA_World")
    scene.world = world
    world.use_nodes = True
    nt = world.node_tree
    nt.nodes.clear()
    w_out = nt.nodes.new("ShaderNodeOutputWorld")
    w_bg = nt.nodes.new("ShaderNodeBackground")
    w_bg.inputs["Color"].default_value = (0.87, 0.91, 0.97, 1.0)
    w_bg.inputs["Strength"].default_value = 0.85
    nt.links.new(w_bg.outputs["Background"], w_out.inputs["Surface"])

    created_lights = []
    if not any(o.type == "LIGHT" for o in bpy.data.objects):
        sun_d = bpy.data.lights.new("QA_KeySun", type="SUN")
        sun_d.energy = 2.4
        sun_d.color = (1.0, 0.99, 0.97)
        sun_o = bpy.data.objects.new("QA_KeySun", sun_d)
        sun_o.rotation_euler = (math.radians(52), math.radians(10), math.radians(-24))
        scene.collection.objects.link(sun_o)
        created_lights.append(sun_o)

    bm = bmesh.new()
    bmesh.ops.create_circle(bm, cap_ends=True, cap_tris=False, segments=48, radius=1.3)
    mesh = bpy.data.meshes.new("QA_Floor")
    bm.to_mesh(mesh)
    bm.free()
    floor = bpy.data.objects.new("QA_Floor", mesh)
    floor.location = Vector((0.0, 0.08, -0.001))
    scene.collection.objects.link(floor)
    fmat = bpy.data.materials.new("QA_Floor_Mat")
    fmat.use_nodes = True
    bsdf = fmat.node_tree.nodes.get("Principled BSDF")
    if bsdf:
        bsdf.inputs["Base Color"].default_value = (0.92, 0.95, 1.0, 1.0)
        bsdf.inputs["Roughness"].default_value = 0.92
    floor.data.materials.append(fmat)
    return floor, created_lights


def _set_camera(cam: bpy.types.Object, target: Vector, az_deg: float, el_deg: float,
                ortho_scale: float, dist: float = 3.5) -> None:
    az, el = math.radians(az_deg), math.radians(el_deg)
    axis = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
    cam.location = target + axis * dist
    cam.rotation_euler = (-axis).to_track_quat("-Z", "Y").to_euler()
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = ortho_scale
    cam.data.clip_start = 0.05
    cam.data.clip_end = 25.0


def _reset_shape_keys() -> None:
    body = bpy.data.objects.get(BODY_NAME)
    if body and body.data.shape_keys:
        for kb in body.data.shape_keys.key_blocks:
            if kb.name != "Basis":
                kb.value = 0.0


def _render_views(review_dir: Path) -> list[str]:
    review_dir.mkdir(parents=True, exist_ok=True)
    _reset_shape_keys()
    floor, lights = _ensure_studio_light_and_floor()

    cam_d = bpy.data.cameras.new("QA_Cam")
    cam_o = bpy.data.objects.new("QA_Cam", cam_d)
    bpy.context.scene.collection.objects.link(cam_o)
    bpy.context.scene.camera = cam_o

    # Hide existing baked ground shadow meshes only if they conflict with our QA floor
    full_tgt = Vector((0.0, 0.08, 0.62))
    root_tgt = Vector((0.0, 0.22, 0.30))
    face_tgt = Vector((0.0, -0.02, 0.94))

    views = [
        ("front.png", full_tgt, 0, 1, 1.48, 960),
        ("angle.png", full_tgt, 40, 3, 1.48, 960),
        ("side.png", full_tgt, 90, 2, 1.48, 960),
        ("back-angle.png", full_tgt, 138, 5, 1.48, 960),
        ("rear.png", full_tgt, 180, 3, 1.48, 960),
        ("hero.png", Vector((0.0, 0.06, 0.61)), 28, 8, 1.44, 960),
        ("root-side.png", root_tgt, 90, 3, 0.72, 960),
        ("root-angle.png", root_tgt, 135, 10, 0.72, 960),
        ("root-rear.png", root_tgt, 180, 14, 0.72, 960),
        ("desktop-320.png", full_tgt, 24, 5, 1.46, 320),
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

    # Render AI Care expression contact strip directly from real sculpted body shape keys!
    presets = [
        ("basis", {}),
        ("gulp", {"Mouth_Gulp_Open": 1.0}),
        ("chew", {"Cheek_Puff_Chew": 1.0}),
        ("happy", {"Eye_Happy_Arc": 1.0}),
    ]
    body = bpy.data.objects.get(BODY_NAME)
    tiles = []
    for ename, weights in presets:
        _reset_shape_keys()
        if body and body.data.shape_keys:
            for k, val in weights.items():
                kb = body.data.shape_keys.key_blocks.get(k)
                if kb is not None:
                    kb.value = float(val)
        _set_camera(cam_o, face_tgt, 0, 2, 0.64)
        scene.render.resolution_x = 480
        scene.render.resolution_y = 480
        tmp = review_dir / f"_expr_{ename}.png"
        scene.render.filepath = str(tmp.resolve())
        bpy.ops.render.render(write_still=True)
        img = bpy.data.images.load(str(tmp.resolve()), check_existing=False)
        arr = np.empty(480 * 480 * 4, dtype=np.float32)
        img.pixels.foreach_get(arr)
        tiles.append(arr.reshape((480, 480, 4)))
        bpy.data.images.remove(img)
        tmp.unlink(missing_ok=True)
    _reset_shape_keys()

    strip = np.concatenate(tiles, axis=1)
    strip_img = bpy.data.images.new("_ExprStrip", width=480 * len(tiles), height=480, alpha=False)
    strip_img.pixels.foreach_set(strip.ravel())
    strip_p = review_dir / "expressions.png"
    strip_img.filepath_raw = str(strip_p.resolve())
    strip_img.file_format = "PNG"
    strip_img.save()
    bpy.data.images.remove(strip_img)
    rendered.append(str(strip_p))

    bpy.data.objects.remove(floor, do_unlink=True)
    for lo in lights:
        bpy.data.objects.remove(lo, do_unlink=True)
    bpy.data.objects.remove(cam_o, do_unlink=True)
    bpy.data.cameras.remove(cam_d, do_unlink=True)
    return rendered


def _export_glb(out_glb: Path, max_tex_size: int) -> dict:
    out_glb.parent.mkdir(parents=True, exist_ok=True)
    _reset_shape_keys()
    # Skip stray reading-prop meshes if present in the base scene
    for obj in list(bpy.data.objects):
        if obj.type == "MESH" and ("reading |" in obj.name.lower() or obj.name == "Plane"):
            bpy.data.objects.remove(obj, do_unlink=True)
    # Reuse battle-tested Tuber_Studio glTF exporter normalization directly!
    if TUBER_EXPORTER.is_file():
        tuber = _load_tuber_exporter()
        tuber._export_inside_blender(out_glb, max_tex_size=max_tex_size)
    else:
        bpy.ops.export_scene.gltf(
            filepath=str(out_glb.resolve()),
            export_format="GLB",
            export_yup=True,
            export_skins=True,
            export_morph=True,
            export_morph_normal=False,
            export_morph_tangent=False,
            export_materials="EXPORT",
            export_cameras=False,
            export_lights=False,
        )
    sz = out_glb.stat().st_size if out_glb.is_file() else 0
    return {"glbPath": str(out_glb.resolve()), "glbBytes": sz, "glbMB": round(sz / (1024 * 1024), 3)}


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[1:]
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    p = argparse.ArgumentParser()
    p.add_argument("--out-glb", type=Path, default=DEFAULT_GLB_OUT)
    p.add_argument("--review-dir", type=Path, default=DEFAULT_REVIEW_DIR)
    p.add_argument("--max-tex-size", type=int, default=1024)
    p.add_argument("--skip-render", action="store_true")
    p.add_argument("--skip-glb", action="store_true")
    return p.parse_args(argv)


def main() -> None:
    args = _parse_args()
    res = {}
    if not args.skip_render:
        res["rendered"] = _render_views(args.review_dir)
    if not args.skip_glb:
        res["export"] = _export_glb(args.out_glb, args.max_tex_size)
    print("EXPORT_V1_RESULT:", json.dumps(res, ensure_ascii=False))


if __name__ == "__main__":
    main()
