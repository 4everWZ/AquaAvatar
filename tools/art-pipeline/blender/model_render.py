"""Blender lighting, projection and material helpers for model studies."""

from __future__ import annotations
import math
import sys
from pathlib import Path

import bpy
from mathutils import Vector

BLENDER_DIR = Path(__file__).resolve().parent
REPO_ROOT = BLENDER_DIR.parents[2]
if str(BLENDER_DIR) not in sys.path:
    sys.path.insert(0, str(BLENDER_DIR))

from q_actions import (  # noqa: E402
    CLIPS_SPEC,
    apply_clip_frame,
    clip_angle,
    configure_fast_cycles,
    point_camera,
)
from q_actions_core import PoseCtx, ensure_props  # noqa: E402
from q_actions_qq import ORTHO_SCALE, WALK_DISTANCE, walk_phases  # noqa: E402

DESIGN_SIZE = 512
CAM_TARGET = Vector((0.0, 0.05, 0.67))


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


def render_file(sc, out_path: Path):
    out_path.parent.mkdir(parents=True, exist_ok=True)
    sc.render.filepath = str(out_path)
    bpy.ops.render.render(write_still=True)
