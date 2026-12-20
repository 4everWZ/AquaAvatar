"""Export Aqua Chibi v1 `.blend` to `.glb` and render turnaround / root / desktop QA views.

Inherits glTF bake/dilation/alpha/shape-key safety patterns from Tuber_Studio/tools/export_aqua_3d_glb.py.

Usage:
    blender -b D:/Code/PythonCurriculum/AquaAvatar/.local/models/chibi_v1/aqua_chibi_v1.blend \
        --python-exit-code 1 -P tools/art-pipeline/blender/export_v1_glb.py -- \
        --out-glb D:/Code/PythonCurriculum/AquaAvatar/.local/models/chibi_v1/aqua_chibi_v1.glb \
        --review-dir D:/Code/PythonCurriculum/AquaAvatar/.local/reviews/tail-10/chibi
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
from mathutils import Vector

DEFAULT_GLB_OUT = Path(r"D:\Code\PythonCurriculum\AquaAvatar\.local\models\chibi_v1\aqua_chibi_v1.glb")
DEFAULT_REVIEW_DIR = Path(r"D:\Code\PythonCurriculum\AquaAvatar\.local\reviews\tail-10\chibi")


# ---------------------------------------------------------------------------
# Texture Dilation & glTF Material Conversion (inherited from Tuber_Studio)
# ---------------------------------------------------------------------------

def _fill_transparent_pixels(image: bpy.types.Image) -> None:
    """Dilate valid RGB into any alpha==0 texels and clamp alpha=1 to avoid mipmap dark seams."""
    w, h = image.size[0], image.size[1]
    if w <= 0 or h <= 0:
        return
    arr = np.empty(w * h * 4, dtype=np.float32)
    image.pixels.foreach_get(arr)
    rgba = arr.reshape((h, w, 4))
    alpha = rgba[:, :, 3]
    valid = alpha > 0.05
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
        still_missing = ~filled
        if np.any(still_missing):
            rgb[still_missing] = median_rgb
        rgba[:, :, :3] = rgb
    rgba[:, :, 3] = 1.0
    image.pixels.foreach_set(rgba.ravel())
    image.update()


def _hex_rgba(code: str) -> tuple[float, float, float, float]:
    h = code.lstrip("#")
    vals = []
    for i in (0, 2, 4):
        c = int(h[i : i + 2], 16) / 255.0
        vals.append(c / 12.92 if c <= 0.04045 else ((c + 0.055) / 1.055) ** 2.4)
    return (vals[0], vals[1], vals[2], 1.0)


def _convert_npr_materials_for_gltf() -> int:
    """Convert EEVEE ShaderToRGB materials into clean glTF-exportable Principled BSDF materials."""
    converted = 0
    for mat in list(bpy.data.materials):
        if mat.get("is_outline"):
            continue
        if not mat.use_nodes or not mat.node_tree:
            continue
        nt = mat.node_tree
        base_hex = mat.get("npr_base_hex", "#FFFFFF")
        img_name = mat.get("npr_image")
        image = bpy.data.images.get(img_name) if img_name else None
        metallic = float(mat.get("npr_metallic", 0.0))
        roughness = float(mat.get("npr_roughness", 0.72))
        unlit = bool(mat.get("npr_unlit", False))

        if image is not None:
            _fill_transparent_pixels(image)

        nt.nodes.clear()
        out = nt.nodes.new("ShaderNodeOutputMaterial")
        bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
        bsdf.inputs["Metallic"].default_value = metallic
        bsdf.inputs["Roughness"].default_value = roughness
        bsdf.inputs["Alpha"].default_value = 1.0
        em_str = 0.52 if unlit else 0.26
        if "Emission Strength" in bsdf.inputs:
            bsdf.inputs["Emission Strength"].default_value = em_str
        nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])

        if image is not None:
            tex = nt.nodes.new("ShaderNodeTexImage")
            tex.image = image
            nt.links.new(tex.outputs["Color"], bsdf.inputs["Base Color"])
            if "Emission Color" in bsdf.inputs and em_str > 0.0:
                nt.links.new(tex.outputs["Color"], bsdf.inputs["Emission Color"])
        else:
            col = _hex_rgba(base_hex)
            bsdf.inputs["Base Color"].default_value = col
            if "Emission Color" in bsdf.inputs and em_str > 0.0:
                bsdf.inputs["Emission Color"].default_value = col

        if hasattr(mat, "blend_method"):
            mat.blend_method = "OPAQUE"
        if hasattr(mat, "use_backface_culling"):
            mat.use_backface_culling = False
        converted += 1
    return converted


# ---------------------------------------------------------------------------
# Turnaround & QA Rendering
# ---------------------------------------------------------------------------

def _add_shadow_floor() -> bpy.types.Object:
    bm = bmesh.new()
    bmesh.ops.create_circle(bm, cap_ends=True, cap_tris=False, segments=48, radius=1.25)
    mesh = bpy.data.meshes.new("QA_Floor")
    bm.to_mesh(mesh)
    bm.free()
    obj = bpy.data.objects.new("QA_Floor", mesh)
    obj.location = Vector((0.0, 0.08, -0.001))
    bpy.context.scene.collection.objects.link(obj)

    mat = bpy.data.materials.new("QA_Floor_Mat")
    mat.use_nodes = True
    nt = mat.node_tree
    nt.nodes.clear()
    out = nt.nodes.new("ShaderNodeOutputMaterial")
    bsdf = nt.nodes.new("ShaderNodeBsdfPrincipled")
    bsdf.inputs["Base Color"].default_value = (0.90, 0.93, 0.98, 1.0)
    bsdf.inputs["Roughness"].default_value = 0.92
    if "Specular IOR Level" in bsdf.inputs:
        bsdf.inputs["Specular IOR Level"].default_value = 0.05
    nt.links.new(bsdf.outputs["BSDF"], out.inputs["Surface"])
    obj.data.materials.append(mat)
    return obj


def _set_camera(cam: bpy.types.Object, target: Vector, az_deg: float, el_deg: float,
                ortho_scale: float, dist: float = 3.2) -> None:
    az = math.radians(az_deg)
    el = math.radians(el_deg)
    # 0 deg = front (-Y), 90 deg = character left (+X), 180 deg = rear (+Y)
    axis = Vector((math.sin(az) * math.cos(el), -math.cos(az) * math.cos(el), math.sin(el)))
    cam.location = target + axis * dist
    cam.rotation_euler = (-axis).to_track_quat("-Z", "Y").to_euler()
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = ortho_scale
    cam.data.clip_start = 0.05
    cam.data.clip_end = 20.0


def _render_views(review_dir: Path) -> list[str]:
    review_dir.mkdir(parents=True, exist_ok=True)
    # Guarantee Basis expression before turnaround renders!
    for obj in bpy.data.objects:
        if obj.type == "MESH" and obj.data.shape_keys:
            for kb in obj.data.shape_keys.key_blocks:
                if kb.name != "Basis":
                    kb.value = 0.0
    scene = bpy.context.scene
    scene.render.engine = "BLENDER_EEVEE"
    if hasattr(scene.eevee, "taa_render_samples"):
        scene.eevee.taa_render_samples = 16
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.film_transparent = False
    if scene.world and scene.world.use_nodes:
        bg = scene.world.node_tree.nodes.get("Background")
        if bg:
            bg.inputs["Color"].default_value = (0.93, 0.96, 1.0, 1.0)
            bg.inputs["Strength"].default_value = 0.72

    floor_obj = _add_shadow_floor()

    cam_data = bpy.data.cameras.new("QA_Cam")
    cam_obj = bpy.data.objects.new("QA_Cam", cam_data)
    scene.collection.objects.link(cam_obj)
    scene.camera = cam_obj

    full_target = Vector((0.0, 0.12, 0.49))
    root_target = Vector((0.0, 0.18, 0.21))
    face_target = Vector((0.0, -0.05, 0.68))

    views = [
        # (filename, target, az_deg, el_deg, ortho_scale, res)
        ("front.png", full_target, 0, 2, 1.18, 960),
        ("angle.png", full_target, 38, 4, 1.18, 960),
        ("side.png", full_target, 90, 2, 1.24, 960),
        ("back-angle.png", full_target, 138, 6, 1.22, 960),
        ("rear.png", full_target, 180, 3, 1.18, 960),
        ("hero.png", Vector((0.0, 0.08, 0.48)), 28, 12, 1.14, 960),
        ("root-side.png", root_target, 90, 4, 0.62, 960),
        ("root-angle.png", root_target, 132, 12, 0.62, 960),
        ("root-rear.png", root_target, 180, 10, 0.62, 960),
        ("desktop-320.png", full_target, 24, 6, 1.16, 320),
    ]

    rendered = []
    for fname, tgt, az, el, sc, res in views:
        _set_camera(cam_obj, tgt, az, el, sc)
        scene.render.resolution_x = res
        scene.render.resolution_y = res
        out_path = review_dir / fname
        scene.render.filepath = str(out_path.resolve())
        bpy.ops.render.render(write_still=True)
        rendered.append(str(out_path))

    # Bonus face/expression close-up strip (saved locally in review_dir for visual check)
    expr_presets = [
        ("basis", {}),
        ("gulp", {"Mouth_Gulp_Open": 1.0, "Eye_Peek_Curious": 0.45}),
        ("chew", {"Cheek_Puff_Chew": 1.0, "Eye_Happy_Arc": 0.55}),
        ("happy", {"Eye_Happy_Arc": 1.0}),
    ]
    tiles = []
    for ename, weights in expr_presets:
        for obj in bpy.data.objects:
            if obj.type != "MESH" or not obj.data.shape_keys:
                continue
            for kb in obj.data.shape_keys.key_blocks:
                if kb.name == "Basis":
                    continue
                kb.value = float(weights.get(kb.name, 0.0))
        _set_camera(cam_obj, face_target, 0, 2, 0.52)
        scene.render.resolution_x = 480
        scene.render.resolution_y = 480
        tmp_path = review_dir / f"_expr_{ename}.png"
        scene.render.filepath = str(tmp_path.resolve())
        bpy.ops.render.render(write_still=True)
        img = bpy.data.images.load(str(tmp_path.resolve()), check_existing=False)
        arr = np.empty(480 * 480 * 4, dtype=np.float32)
        img.pixels.foreach_get(arr)
        tiles.append(arr.reshape((480, 480, 4)))
        bpy.data.images.remove(img)
        tmp_path.unlink(missing_ok=True)

    # Reset all shape keys back to Basis!
    for obj in bpy.data.objects:
        if obj.type == "MESH" and obj.data.shape_keys:
            for kb in obj.data.shape_keys.key_blocks:
                if kb.name != "Basis":
                    kb.value = 0.0

    # Concatenate 4 expression tiles horizontally into expressions.png
    strip = np.concatenate(tiles, axis=1)
    strip_img = bpy.data.images.new("_ExprStrip", width=480 * len(tiles), height=480, alpha=True)
    strip_img.pixels.foreach_set(strip.ravel())
    strip_path = review_dir / "expressions.png"
    strip_img.filepath_raw = str(strip_path.resolve())
    strip_img.file_format = "PNG"
    strip_img.save()
    bpy.data.images.remove(strip_img)
    rendered.append(str(strip_path))

    # Remove QA floor & camera so GLB export stays spotless!
    bpy.data.objects.remove(floor_obj, do_unlink=True)
    bpy.data.objects.remove(cam_obj, do_unlink=True)
    bpy.data.cameras.remove(cam_data, do_unlink=True)
    return rendered


# ---------------------------------------------------------------------------
# GLB Export
# ---------------------------------------------------------------------------

def _export_glb(out_glb: Path) -> dict:
    out_glb.parent.mkdir(parents=True, exist_ok=True)

    # Remove cameras/lights/solidify outline modifiers for spotless runtime GLB
    for obj in list(bpy.data.objects):
        if obj.type in {"CAMERA", "LIGHT"}:
            bpy.data.objects.remove(obj, do_unlink=True)
            continue
        if obj.type == "MESH":
            for mod in list(obj.modifiers):
                if mod.name == "NPR_Outline" or mod.type == "SOLIDIFY":
                    obj.modifiers.remove(mod)
            # Remove unused outline material slots so GLB doesn't ship dummy black ink mats
            for idx in range(len(obj.material_slots) - 1, -1, -1):
                slot_mat = obj.material_slots[idx].material
                if slot_mat is not None and slot_mat.get("is_outline"):
                    obj.data.materials.pop(index=idx)

    converted = _convert_npr_materials_for_gltf()

    bpy.ops.export_scene.gltf(
        filepath=str(out_glb.resolve()),
        export_format="GLB",
        export_image_format="AUTO",
        export_image_quality=90,
        export_texcoords=True,
        export_normals=True,
        export_materials="EXPORT",
        export_unused_images=False,
        export_unused_textures=False,
        export_cameras=False,
        export_lights=False,
        export_yup=True,
        export_animations=False,
        export_skins=True,
        export_morph=True,
        export_morph_normal=False,
        export_morph_tangent=False,
        export_def_bones=False,
    )

    size_bytes = out_glb.stat().st_size if out_glb.is_file() else 0
    return {
        "glbPath": str(out_glb.resolve()),
        "glbBytes": size_bytes,
        "glbMB": round(size_bytes / (1024 * 1024), 3),
        "convertedMaterials": converted,
    }


def _parse_args() -> argparse.Namespace:
    argv = sys.argv[1:]
    if "--" in argv:
        argv = argv[argv.index("--") + 1 :]
    parser = argparse.ArgumentParser()
    parser.add_argument("--out-glb", type=Path, default=DEFAULT_GLB_OUT)
    parser.add_argument("--review-dir", type=Path, default=DEFAULT_REVIEW_DIR)
    parser.add_argument("--skip-render", action="store_true")
    parser.add_argument("--skip-glb", action="store_true")
    return parser.parse_args(argv)


def main() -> None:
    args = _parse_args()
    result = {}
    if not args.skip_render:
        result["rendered"] = _render_views(args.review_dir)
    if not args.skip_glb:
        result["export"] = _export_glb(args.out_glb)
    print("EXPORT_V1_RESULT:", json.dumps(result, ensure_ascii=False))


if __name__ == "__main__":
    main()
