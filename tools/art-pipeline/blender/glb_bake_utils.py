"""Self-contained Blender 5.x glTF/GLB material normalizer, fast seam-free EMIT baker & export cleaner.

Shared by `export_v1_glb.py` (Chibi) and `upgrade_mature_v1.py` (Mature) with zero external
sibling-repository dependencies. Eliminates:
  - Premultiplied-black UV island border fringes during Cycles EMIT baking
  - Opaque JPEG clobbering of alpha-cutout textures (lace, eyelashes, eye highlights, hair cards)
  - Geometry-Nodes-deleted ghost meshes (`Accessory_FoxTail_01_CLOTH`, hidden VRoid skirt/hair)
  - Double-sided `NPR Outline Hull` inverted shells turning into solid black boxes
  - Stray internal sculpt/mask `COLOR_0` vertex color layers turning hair green / hands red
  - Unbaked active structural shape keys (`Q05 *`) drifting rest geometry in glTF viewers
  - Redundant 260k-triangle CPU AO baking of already-textured VRoid materials
"""

from __future__ import annotations

import os
import tempfile
from pathlib import Path

import bmesh
import bpy
import numpy as np


def _find_output_node(nt):
    for node in nt.nodes:
        if node.type == "OUTPUT_MATERIAL" and node.is_active_output:
            return node
    for node in nt.nodes:
        if node.type == "OUTPUT_MATERIAL":
            return node
    return None


def _resize_alpha_bilinear(src_img, dst_w: int, dst_h: int) -> np.ndarray:
    sw, sh = src_img.size[0], src_img.size[1]
    raw = np.empty(sw * sh * 4, dtype=np.float32)
    src_img.pixels.foreach_get(raw)
    alpha = raw.reshape((sh, sw, 4))[:, :, 3]
    if (sw, sh) == (dst_w, dst_h):
        return alpha.copy()
    ys = np.linspace(0, sh - 1, dst_h)
    xs = np.linspace(0, sw - 1, dst_w)
    y0 = np.floor(ys).astype(np.int32)
    x0 = np.floor(xs).astype(np.int32)
    y1 = np.minimum(sh - 1, y0 + 1)
    x1 = np.minimum(sw - 1, x0 + 1)
    wy = (ys - y0)[:, None]
    wx = (xs - x0)[None, :]
    top = alpha[y0[:, None], x0[None, :]] * (1.0 - wx) + alpha[y0[:, None], x1[None, :]] * wx
    bot = alpha[y1[:, None], x0[None, :]] * (1.0 - wx) + alpha[y1[:, None], x1[None, :]] * wx
    return (top * (1.0 - wy) + bot * wy).astype(np.float32)


def _image_has_meaningful_alpha(img) -> bool:
    w, h = img.size[0], img.size[1]
    if w <= 0 or h <= 0:
        return False
    raw = np.empty(w * h * 4, dtype=np.float32)
    img.pixels.foreach_get(raw)
    return bool(np.any(raw[3::4] < 0.92))


def _find_alpha_source_image(nt):
    """Find a TEX_IMAGE whose Alpha actually drives a MixShader(BSDF_TRANSPARENT, ...), ignoring decals & LightPath."""
    transparent_mixes = []
    for n in nt.nodes:
        if n.type == "MIX_SHADER":
            if any(
                inp.is_linked and inp.links[0].from_node.type == "BSDF_TRANSPARENT"
                for inp in (n.inputs[1], n.inputs[2])
            ):
                transparent_mixes.append(n)
    if not transparent_mixes:
        return None
    visited = set()
    stack = [m.inputs[0].links[0] for m in transparent_mixes if m.inputs[0].is_linked]
    while stack:
        link = stack.pop()
        fn = link.from_node
        if fn.type == "TEX_IMAGE" and link.from_socket.name == "Alpha" and fn.image is not None:
            if _image_has_meaningful_alpha(fn.image):
                return fn.image
            continue
        if fn in visited or fn.type == "LIGHT_PATH":
            continue
        visited.add(fn)
        for inp in fn.inputs:
            for l in inp.links:
                stack.append(l)
    return None


def fill_bake_seams_clean(image, alpha_override: np.ndarray | None = None) -> None:
    """Dilate RGB strictly from opaque interior texels (alpha >= 0.98) to eliminate black borders."""
    w, h = image.size[0], image.size[1]
    if w <= 0 or h <= 0:
        return
    arr = np.empty(w * h * 4, dtype=np.float32)
    image.pixels.foreach_get(arr)
    rgba = arr.reshape((h, w, 4))
    alpha = rgba[:, :, 3]

    valid = alpha >= 0.98
    if not np.any(valid):
        valid = alpha >= 0.50
    if not np.any(valid):
        valid = alpha > 0.05
    if not np.any(valid):
        return

    rgb = rgba[:, :, :3].copy()
    partial = valid & (alpha < 0.995) & (alpha > 0.05)
    if np.any(partial):
        rgb[partial] = np.clip(rgb[partial] / alpha[partial, None], 0.0, 1.0)

    median_rgb = np.median(rgb[valid], axis=0)
    filled = valid.copy()
    for _ in range(16):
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

    if np.any(~filled):
        rgb[~filled] = median_rgb
    rgba[:, :, :3] = np.clip(rgb, 0.0, 1.0)
    if alpha_override is not None and alpha_override.shape == (h, w):
        rgba[:, :, 3] = np.clip(alpha_override, 0.0, 1.0)
    else:
        rgba[:, :, 3] = 1.0
    image.pixels.foreach_set(rgba.ravel())
    image.update()


def _pack_image(image, *, as_png: bool) -> None:
    suffix = ".png" if as_png else ".jpg"
    fd, tmp_name = tempfile.mkstemp(suffix=suffix)
    os.close(fd)
    try:
        image.filepath_raw = tmp_name
        image.file_format = "PNG" if as_png else "JPEG"
        image.save()
        image.pack()
    finally:
        try:
            os.unlink(tmp_name)
        except OSError:
            pass


def _ensure_uv_on_mesh(obj) -> None:
    if obj.type != "MESH" or not obj.data or len(obj.data.uv_layers) > 0:
        return
    bpy.ops.object.select_all(action="DESELECT")
    obj.select_set(True)
    bpy.context.view_layer.objects.active = obj
    obj.data.uv_layers.new(name="UVMap")
    bpy.ops.object.mode_set(mode="EDIT")
    bpy.ops.mesh.select_all(action="SELECT")
    bpy.ops.uv.smart_project(angle_limit=1.15192, island_margin=0.03)
    bpy.ops.object.mode_set(mode="OBJECT")


def _rebuild_principled(
    mat,
    *,
    base_color=(1.0, 1.0, 1.0, 1.0),
    image=None,
    roughness: float = 0.72,
    metallic: float = 0.0,
    emission_strength: float = 0.24,
    use_image_alpha: bool = False,
    blend_method: str = "OPAQUE",
    double_sided: bool = True,
) -> None:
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
        if use_image_alpha:
            if blend_method == "CLIP":
                gt = nt.nodes.new("ShaderNodeMath")
                gt.operation = "GREATER_THAN"
                gt.inputs[1].default_value = 0.45
                nt.links.new(tex.outputs["Alpha"], gt.inputs[0])
                nt.links.new(gt.outputs["Value"], bsdf.inputs["Alpha"])
            else:
                nt.links.new(tex.outputs["Alpha"], bsdf.inputs["Alpha"])
    else:
        bsdf.inputs["Base Color"].default_value = base_color
        if "Emission Color" in bsdf.inputs and emission_strength > 0:
            bsdf.inputs["Emission Color"].default_value = base_color

    if hasattr(mat, "blend_method"):
        mat.blend_method = blend_method
    if blend_method == "CLIP" and hasattr(mat, "alpha_threshold"):
        mat.alpha_threshold = 0.35
    if hasattr(mat, "use_backface_culling"):
        mat.use_backface_culling = not double_sided


def _make_material_only_bake_copy(src: bpy.types.Object, mat: bpy.types.Material) -> bpy.types.Object | None:
    """Create a lightweight temporary mesh containing ONLY the faces using `mat` (avoids 260k-tri overhead)."""
    slot_ids = {i for i, s in enumerate(src.material_slots) if s.material == mat}
    if not slot_ids:
        return None
    bm = bmesh.new()
    bm.from_mesh(src.data)
    non_mat_faces = [f for f in bm.faces if f.material_index not in slot_ids]
    if non_mat_faces:
        bmesh.ops.delete(bm, geom=non_mat_faces, context="FACES")
    if len(bm.faces) == 0:
        bm.free()
        return None
    for f in bm.faces:
        f.material_index = 0
    me = bpy.data.meshes.new("__v2_bake_slice__")
    bm.to_mesh(me)
    bm.free()
    me.materials.append(mat)
    # Preserve exact active/render color attribute & UV layer indices so empty-named VERTEX_COLOR
    # and multi-UV decals (e.g. Mature bodice embroidery) evaluate identically to the source mesh!
    if src.data.color_attributes and me.color_attributes:
        src_active = src.data.color_attributes.active_color
        if src_active is not None and src_active.name in me.color_attributes:
            me.color_attributes.active_color = me.color_attributes[src_active.name]
        src_ren_idx = getattr(src.data.color_attributes, "render_color_index", -1)
        if 0 <= src_ren_idx < len(src.data.color_attributes):
            rname = src.data.color_attributes[src_ren_idx].name
            if rname in me.color_attributes:
                me.color_attributes.render_color_index = me.color_attributes.find(rname)
    if src.data.uv_layers and me.uv_layers:
        src_uv = src.data.uv_layers.active
        if src_uv is not None and src_uv.name in me.uv_layers:
            me.uv_layers.active = me.uv_layers[src_uv.name]
    dup = bpy.data.objects.new("__v2_bake_obj__", me)
    dup.matrix_world = src.matrix_world.copy()
    bpy.context.scene.collection.objects.link(dup)
    return dup


def _bake_material_emit(mat, users: list, tex_size: int, alpha_src_img=None) -> None:
    """Fast seam-free Cycles EMIT bake of strictly the faces assigned to `mat`."""
    for obj in users:
        _ensure_uv_on_mesh(obj)

    temps = []
    for src in users:
        sliced = _make_material_only_bake_copy(src, mat)
        if sliced is not None:
            temps.append(sliced)
    if not temps:
        return

    nt = mat.node_tree
    out_node = _find_output_node(nt)
    # Bypass Ambient Occlusion raytracing during flat albedo/toon bake (prevents 16-ray CPU stall & dark crease noise)
    for n in nt.nodes:
        if n.type == "AMBIENT_OCCLUSION":
            n.samples = 1
    em_node = next((n for n in nt.nodes if n.type == "EMISSION"), None)
    if em_node is None:
        bsdf = next((n for n in nt.nodes if n.type == "BSDF_PRINCIPLED"), None)
        if bsdf is not None:
            em_node = nt.nodes.new("ShaderNodeEmission")
            em_node.inputs["Strength"].default_value = 1.0
            if bsdf.inputs["Base Color"].is_linked:
                nt.links.new(bsdf.inputs["Base Color"].links[0].from_socket, em_node.inputs["Color"])
            else:
                em_node.inputs["Color"].default_value = tuple(bsdf.inputs["Base Color"].default_value)
    if em_node is not None:
        if em_node.inputs["Strength"].is_linked:
            for link in list(em_node.inputs["Strength"].links):
                nt.links.remove(link)
        em_node.inputs["Strength"].default_value = 1.0
        if out_node is not None:
            for link in list(out_node.inputs["Surface"].links):
                nt.links.remove(link)
            nt.links.new(em_node.outputs["Emission"], out_node.inputs["Surface"])

    safe = "".join(c if c.isalnum() or c in "_-" else "_" for c in mat.name)[:36]
    img = bpy.data.images.new(name=f"v2_bake_{safe}", width=tex_size, height=tex_size, alpha=True)
    bake_tex = nt.nodes.new("ShaderNodeTexImage")
    bake_tex.image = img
    for n in nt.nodes:
        n.select = False
    bake_tex.select = True
    nt.nodes.active = bake_tex

    scene = bpy.context.scene
    prev_engine, prev_samples, prev_dev = scene.render.engine, scene.cycles.samples, scene.cycles.device
    prev_bounces = scene.cycles.max_bounces
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = 1
    scene.cycles.max_bounces = 0
    scene.cycles.use_denoising = False
    if hasattr(scene.render.bake, "margin_type"):
        scene.render.bake.margin_type = "EXTEND"
    scene.render.bake.margin = 16

    bpy.ops.object.select_all(action="DESELECT")
    for dup in temps:
        dup.select_set(True)
    bpy.context.view_layer.objects.active = temps[0]
    if len(temps) > 1:
        bpy.ops.object.join()
    joined = bpy.context.view_layer.objects.active
    bpy.ops.object.bake(type="EMIT", margin=16, use_clear=True)

    alpha_mask = _resize_alpha_bilinear(alpha_src_img, tex_size, tex_size) if alpha_src_img is not None else None
    fill_bake_seams_clean(img, alpha_override=alpha_mask)
    has_alpha = alpha_mask is not None
    _pack_image(img, as_png=has_alpha)

    joined_mesh = joined.data
    bpy.data.objects.remove(joined, do_unlink=True)
    if joined_mesh.users == 0:
        bpy.data.meshes.remove(joined_mesh)
    scene.render.engine, scene.cycles.samples, scene.cycles.device = prev_engine, prev_samples, prev_dev
    scene.cycles.max_bounces = prev_bounces

    lower = mat.name.lower()
    is_shoe = "patent shoes" in lower or "shoes" in lower
    is_highlight = "eyehighlight" in lower or "eye_highlight" in lower
    blend_method = ("BLEND" if is_highlight else "CLIP") if has_alpha else "OPAQUE"
    _rebuild_principled(
        mat,
        image=img,
        roughness=0.14 if is_shoe else 0.76,
        metallic=0.12 if is_shoe else 0.0,
        emission_strength=0.18 if is_shoe else 0.25,
        use_image_alpha=has_alpha,
        blend_method=blend_method,
        double_sided=True,
    )


def strip_outline_hull_modifiers() -> int:
    """Remove inverted-hull Solidify outline modifiers before GLB export (WebGL2 draws outlines cleanly)."""
    removed = 0
    for obj in bpy.data.objects:
        if obj.type != "MESH" or not obj.data:
            continue
        for mod in list(obj.modifiers):
            if mod.type == "SOLIDIFY" and (mod.use_flip_normals or "outline" in mod.name.lower()):
                obj.modifiers.remove(mod)
                removed += 1
    return removed


def bake_active_structural_shape_keys(prefix: str = "Q05 ") -> list[str]:
    """Fold active rest structural shape keys (e.g. `Q05 *` == 1.0) into Basis cleanly before GLB export."""
    baked: list[str] = []
    for obj in bpy.data.objects:
        if obj.type != "MESH" or not obj.data or not obj.data.shape_keys:
            continue
        kbs = obj.data.shape_keys.key_blocks
        basis = kbs.get("Basis")
        if basis is None:
            continue
        active_struct = [kb for kb in kbs if kb.name != "Basis" and kb.name.startswith(prefix) and abs(kb.value) > 1e-4]
        if not active_struct:
            continue
        n = len(basis.data)
        base_co = np.empty(n * 3, dtype=np.float32)
        basis.data.foreach_get("co", base_co)
        total_delta = np.zeros(n * 3, dtype=np.float32)
        for kb in active_struct:
            arr = np.empty(n * 3, dtype=np.float32)
            kb.data.foreach_get("co", arr)
            total_delta += (arr - base_co) * float(kb.value)
        for kb in kbs:
            if kb in active_struct:
                continue
            arr = np.empty(n * 3, dtype=np.float32)
            kb.data.foreach_get("co", arr)
            kb.data.foreach_set("co", arr + total_delta)
        obj.data.vertices.foreach_set("co", base_co + total_delta)
        for kb in active_struct:
            baked.append(kb.name)
            obj.shape_key_remove(kb)
        obj.active_shape_key_index = 0
        obj.data.update()
    return baked


def strip_invisible_and_gn_removed_faces() -> dict:
    """Physically delete Geometry-Nodes-deleted, pure-Transparent, Outline, and credit-billboard faces."""
    deps = bpy.context.evaluated_depsgraph_get()
    removed_mats: set[str] = set()
    for mat in bpy.data.materials:
        if not mat.node_tree:
            continue
        out = _find_output_node(mat.node_tree)
        if out and out.inputs["Surface"].is_linked and out.inputs["Surface"].links[0].from_node.type == "BSDF_TRANSPARENT":
            removed_mats.add(mat.name)
        if mat.name.startswith("VEE_Atlas") or mat.name.lower().startswith("outline |"):
            removed_mats.add(mat.name)
        if mat.name == "N00_000_Hair_00_HAIR_13" and any(
            "_58" in getattr(n.image, "name", "") for n in mat.node_tree.nodes if n.type == "TEX_IMAGE" and n.image
        ):
            removed_mats.add(mat.name)

    per_obj_drop_mats: dict[str, set[str]] = {}
    for obj in bpy.data.objects:
        if obj.type != "MESH" or not obj.data or obj.hide_render:
            continue
        if any(m.type == "NODES" and m.show_render for m in obj.modifiers):
            orig = {
                obj.material_slots[p.material_index].material.name
                for p in obj.data.polygons
                if p.material_index < len(obj.material_slots) and obj.material_slots[p.material_index].material
            }
            ev = obj.evaluated_get(deps)
            ev_me = ev.to_mesh()
            try:
                kept = {
                    obj.material_slots[p.material_index].material.name
                    for p in ev_me.polygons
                    if p.material_index < len(obj.material_slots) and obj.material_slots[p.material_index].material
                }
            finally:
                ev.to_mesh_clear()
            dropped = orig - kept
            if dropped:
                per_obj_drop_mats[obj.name] = dropped

    deleted_faces = 0
    for obj in list(bpy.data.objects):
        if obj.type != "MESH" or not obj.data or obj.hide_render:
            continue
        drop_names = removed_mats | per_obj_drop_mats.get(obj.name, set())
        drop_slots = {
            i for i, slot in enumerate(obj.material_slots)
            if slot.material and slot.material.name in drop_names
        }
        if not drop_slots:
            continue
        matching = [p.index for p in obj.data.polygons if p.material_index in drop_slots]
        if not matching:
            continue
        if len(matching) == len(obj.data.polygons):
            deleted_faces += len(matching)
            bpy.data.objects.remove(obj, do_unlink=True)
            continue

        bpy.ops.object.select_all(action="DESELECT")
        obj.select_set(True)
        bpy.context.view_layer.objects.active = obj
        prev_hide = obj.hide_viewport
        obj.hide_viewport = False
        bpy.ops.object.mode_set(mode="EDIT")
        bm = bmesh.from_edit_mesh(obj.data)
        bm.faces.ensure_lookup_table()
        to_del = [f for f in bm.faces if f.material_index in drop_slots]
        deleted_faces += len(to_del)
        if to_del:
            bmesh.ops.delete(bm, geom=to_del, context="FACES")
            bmesh.update_edit_mesh(obj.data)
        bpy.ops.object.mode_set(mode="OBJECT")
        obj.hide_viewport = prev_hide
        obj.data.update()

    return {"deletedFaces": deleted_faces, "droppedMaterials": sorted(removed_mats | {m for s in per_obj_drop_mats.values() for m in s})}


def prepare_scene_for_glb(max_tex_size: int = 1024, *, bake_q05_keys: bool = False) -> dict:
    """Normalize scene geometry, modifiers, shape keys, UVs, and materials cleanly for WebGL2 GLB export."""
    for obj in list(bpy.data.objects):
        if obj.type in {"CAMERA", "LIGHT"}:
            bpy.data.objects.remove(obj, do_unlink=True)
        elif obj.type == "MESH" and (
            obj.hide_render or "reading |" in obj.name.lower() or obj.name in {"Plane", "Q_Ground_Shadow"}
        ):
            bpy.data.objects.remove(obj, do_unlink=True)

    outlines_removed = strip_outline_hull_modifiers()
    strip_info = strip_invisible_and_gn_removed_faces()
    baked_keys = bake_active_structural_shape_keys("Q05 ") if bake_q05_keys else []

    for obj in list(bpy.data.objects):
        if obj.type == "MESH" and obj.data and not obj.data.shape_keys:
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
            used_slots = {p.material_index for p in obj.data.polygons}
            for idx in used_slots:
                if idx < len(obj.material_slots) and obj.material_slots[idx].material:
                    mat = obj.material_slots[idx].material
                    if obj not in users_map.setdefault(mat, []):
                        users_map[mat].append(obj)

    for mat, users in list(users_map.items()):
        if not mat.use_nodes or not mat.node_tree:
            continue
        nt = mat.node_tree
        types = {n.type for n in nt.nodes}
        lower = mat.name.lower()
        alpha_img = _find_alpha_source_image(nt)
        tex_nodes = [n for n in nt.nodes if n.type == "TEX_IMAGE" and n.image is not None]

        # 1. Pure solid Mix_RGB without texture/vertex-color/attribute -> direct baseColorFactor
        if "MIX_RGB" in types and not (types & {"TEX_IMAGE", "ATTRIBUTE", "VERTEX_COLOR", "NEW_GEOMETRY"}):
            mn = next(n for n in nt.nodes if n.type == "MIX_RGB")
            if not mn.inputs["Factor"].is_linked and mn.inputs["Factor"].default_value >= 0.999:
                c2 = tuple(mn.inputs["Color2"].default_value)
                _rebuild_principled(mat, base_color=c2, roughness=0.58, emission_strength=0.22)
                continue

        # 2. Pure Principled without vertex color/procedural nodes -> direct glTF-native export
        if "BSDF_PRINCIPLED" in types and not (types & {"EMISSION", "MIX_SHADER", "VERTEX_COLOR", "ATTRIBUTE", "NEW_GEOMETRY", "HUE_SAT"}):
            bsdf = next(n for n in nt.nodes if n.type == "BSDF_PRINCIPLED")
            if "Emission Strength" in bsdf.inputs and not bsdf.inputs["Emission Strength"].is_linked:
                bsdf.inputs["Emission Strength"].default_value = min(0.24, float(bsdf.inputs["Emission Strength"].default_value))
            continue

        # 3. Single-image painted VRoid/anime textures without vertex-color/HSV/patent-shoe overlays:
        #    reuse original crisp RGBA texture directly (preserves exact PNG alpha cutouts, avoids double cel-baking
        #    and avoids 40x slow CPU AO bakes on 260k-tri meshes!).
        needs_color_bake = bool(
            (types & {"VERTEX_COLOR", "HUE_SAT"})
            or "patent shoes" in lower
            or "whale tail" in lower
            or "sapphire silk" in lower
            or "waist bow" in lower
            or "snowy satin bow" in lower
        )
        if len(tex_nodes) == 1 and not needs_color_bake:
            src_img = tex_nodes[0].image
            is_highlight = "eyehighlight" in lower or "eye_highlight" in lower
            has_alpha = alpha_img is not None
            _rebuild_principled(
                mat,
                image=src_img,
                roughness=0.76,
                emission_strength=0.25,
                use_image_alpha=has_alpha,
                blend_method=("BLEND" if is_highlight else "CLIP") if has_alpha else "OPAQUE",
            )
            continue

        # 4. Procedural / vertex-colored / HSV-shifted / patent-shoe shaders -> fast sliced seam-free EMIT bake!
        is_tail_or_bow = any(k in lower for k in ("whale tail", "sapphire silk", "waist bow", "snowy satin bow", "patent shoes"))
        is_tiny = any(k in lower for k in ("gilt", "cerulean", "fold shadow", "cut-edge", "mouth_inner", "pleated rear", "rear waist wrap", "piping", "lilac", "ivory", "binding", "gold", "gem", "enamel", "indigo", "navy"))
        tex_sz = 512 if is_tail_or_bow else (256 if is_tiny else min(768, max_tex_size))
        _bake_material_emit(mat, users, tex_size=tex_sz, alpha_src_img=alpha_img)

    # Strip ALL vertex color attributes after baking -> ZERO stray green hair / red hand `COLOR_0` tinting!
    for obj in bpy.data.objects:
        if obj.type != "MESH" or not obj.data or obj.hide_render:
            continue
        for attr in list(obj.data.color_attributes):
            obj.data.color_attributes.remove(attr)
        if len(obj.data.uv_layers) == 0:
            uv_layer = obj.data.uv_layers.new(name="UVMap")
            for poly in obj.data.polygons:
                for li in poly.loop_indices:
                    co = obj.data.vertices[obj.data.loops[li].vertex_index].co
                    uv_layer.data[li].uv = (0.5 + co.x * 0.5, 0.5 + co.z * 0.5)

    return {
        "outlinesRemoved": outlines_removed,
        "bakedStructuralShapeKeys": baked_keys,
        **strip_info,
    }


def export_clean_glb(output_glb: Path, *, max_tex_size: int = 1024, bake_q05_keys: bool = False) -> dict:
    """Prepare scene cleanly and export posed standing WebGL2-ready GLB 2.0 binary."""
    output_glb.parent.mkdir(parents=True, exist_ok=True)
    prep = prepare_scene_for_glb(max_tex_size=max_tex_size, bake_q05_keys=bake_q05_keys)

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
        export_vertex_color="NONE",
        export_all_vertex_colors=False,
        export_cameras=False,
        export_lights=False,
        use_renderable=True,
        export_yup=True,
        export_animations=False,
        export_rest_position_armature=False,
        export_skins=True,
        export_morph=True,
        export_morph_normal=False,
        export_morph_tangent=False,
        export_try_sparse_sk=True,
        export_try_omit_sparse_sk=True,
        export_def_bones=False,
    )
    sz = output_glb.stat().st_size if output_glb.is_file() else 0
    return {"glbPath": str(output_glb.resolve()), "glbBytes": sz, "glbMB": round(sz / (1024 * 1024), 3), **prep}
