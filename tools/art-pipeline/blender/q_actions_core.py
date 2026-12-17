"""Core pose helpers, skirt/tail/secondary-motion solvers, props, and 6 core clips."""

from __future__ import annotations

import math
from typing import Callable

import bpy
from mathutils import Euler, Matrix, Vector


def _m3_bone(arm, name: str) -> Matrix:
    return arm.data.bones[name].matrix_local.to_3x3()


class PoseCtx:
    """Top-down world-space-axis bone rotation helper for the Aqua Q rig."""

    def __init__(self, arm, mzk):
        self.arm = arm
        self.mzk = mzk
        self.cleanup_index = None
        self.bones = arm.data.bones
        self.p_bones = arm.pose.bones
        self.r_rest = {b.name: b.matrix_local.to_3x3() for b in self.bones}
        self.r_cur: dict[str, Matrix] = {}
        self.hips_loc_world = Vector((0.0, 0.0, 0.0))
        self.legs_pitch_deg = {"L": 0.0, "R": 0.0}
        self._shoe_mat_names = {"N00_008_01_Shoes_01_CLOTH_01"}

    def reset(self):
        self.r_cur.clear()
        self.hips_loc_world = Vector((0.0, 0.0, 0.0))
        self.legs_pitch_deg = {"L": 0.0, "R": 0.0}
        for pb in self.p_bones:
            pb.location = (0.0, 0.0, 0.0)
            pb.rotation_mode = "QUATERNION"
            pb.rotation_quaternion = (1.0, 0.0, 0.0, 0.0)
            pb.scale = (1.0, 1.0, 1.0)
        if self.mzk.data.shape_keys:
            for kb in self.mzk.data.shape_keys.key_blocks:
                kb.value = 0.0

    def _pre_rot(self, name: str) -> Matrix:
        bone = self.bones[name]
        if bone.parent is None:
            return self.r_rest[name]
        pname = bone.parent.name
        p_cur = self.r_cur.get(pname, self.r_rest[pname])
        return p_cur @ self.r_rest[pname].transposed() @ self.r_rest[name]

    def rot_world(self, name: str, rx: float = 0.0, ry: float = 0.0, rz: float = 0.0):
        """Apply world-space XYZ Euler rotation (degrees) relative to parent-posed rest."""
        if name not in self.p_bones:
            return
        r_pre = self._pre_rot(name)
        r_w = Euler((math.radians(rx), math.radians(ry), math.radians(rz)), "XYZ").to_matrix()
        r_basis = r_pre.transposed() @ r_w @ r_pre
        pb = self.p_bones[name]
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = r_basis.to_quaternion()
        self.r_cur[name] = r_w @ r_pre

    def add_world(self, name: str, rx: float = 0.0, ry: float = 0.0, rz: float = 0.0):
        """Compose an incremental world-space rotation onto an already posed bone."""
        if name not in self.p_bones:
            return
        r_pre = self._pre_rot(name)
        r_cur = self.r_cur.get(name, r_pre)
        r_add = Euler((math.radians(rx), math.radians(ry), math.radians(rz)), "XYZ").to_matrix()
        r_target = r_add @ r_cur
        pb = self.p_bones[name]
        pb.rotation_mode = "QUATERNION"
        pb.rotation_quaternion = (r_pre.transposed() @ r_target).to_quaternion()
        self.r_cur[name] = r_target

    def set_hips_world(self, dx: float = 0.0, dy: float = 0.0, dz: float = 0.0):
        delta = Vector((dx, dy, dz))
        self.hips_loc_world = delta
        self.p_bones["J_Bip_C_Hips"].location = self.r_rest["J_Bip_C_Hips"].transposed() @ delta

    def shift_hips_world_z(self, dz: float):
        self.hips_loc_world.z += dz
        self.p_bones["J_Bip_C_Hips"].location = self.r_rest["J_Bip_C_Hips"].transposed() @ self.hips_loc_world

    def set_face(self, keys: dict[str, float]):
        if not self.mzk.data.shape_keys:
            return
        kbs = self.mzk.data.shape_keys.key_blocks
        for k, v in keys.items():
            if k in kbs:
                kbs[k].value = v

    def clamp_floor(self, target_z: float = 0.0, include_tail: bool = True, include_body: bool = False):
        bpy.context.view_layer.update()
        deps = bpy.context.evaluated_depsgraph_get()
        min_z = 1e9
        ev_m = self.mzk.evaluated_get(deps)
        me_m = ev_m.to_mesh()
        mw = ev_m.matrix_world
        floor_mats = {
            i for i, ms in enumerate(ev_m.material_slots)
            if ms.material and (ms.material.name in self._shoe_mat_names or (
                include_body and any(k in ms.material.name for k in ("Onepiece", "Tops_01", "Body_00_SKIN", "Shoes_01"))
            ))
        }
        cand_vis = set()
        for p in me_m.polygons:
            if p.material_index in floor_mats:
                cand_vis.update(p.vertices)
        for vi in cand_vis:
            z = (mw @ me_m.vertices[vi].co).z
            if z < min_z:
                min_z = z
        ev_m.to_mesh_clear()

        if include_tail:
            tail = bpy.data.objects.get("Aqua Q reference caudal skin")
            if tail:
                ev_t = tail.evaluated_get(deps)
                me_t = ev_t.to_mesh()
                mwt = ev_t.matrix_world
                for vi in range(0, len(me_t.vertices), 8):
                    z = (mwt @ me_t.vertices[vi].co).z
                    if z < min_z:
                        min_z = z
                ev_t.to_mesh_clear()

        if min_z < 1e8:
            self.shift_hips_world_z(target_z - min_z)
            bpy.context.view_layer.update()


def apply_base_pose(
    ctx: PoseCtx,
    arm_down: float = 54.0,
    arm_fwd: float = 10.0,
    elbow_bend: float = 20.0,
    leg_spread: float = 4.0,
    tail_lift: float = 0.0,
):
    """Apply a relaxed, grounded chibi neutral stance (never T-pose)."""
    ctx.reset()
    # Gentle toe-out stance
    ctx.rot_world("J_Bip_L_UpperLeg", 0.0, -leg_spread, 5.0)
    ctx.rot_world("J_Bip_R_UpperLeg", 0.0, leg_spread, -5.0)

    # Relaxed sloped shoulders & lowered arms (-X is L, +X is R)
    ctx.rot_world("J_Bip_L_Shoulder", 0.0, -4.0, 2.0)
    ctx.rot_world("J_Bip_R_Shoulder", 0.0, 4.0, -2.0)
    ctx.rot_world("J_Bip_L_UpperArm", 0.0, -arm_down, arm_fwd)
    ctx.rot_world("J_Bip_R_UpperArm", 0.0, arm_down, -arm_fwd)
    ctx.rot_world("J_Bip_L_LowerArm", 0.0, -4.0, elbow_bend)
    ctx.rot_world("J_Bip_R_LowerArm", 0.0, 4.0, -elbow_bend)
    ctx.rot_world("J_Bip_L_Hand", 6.0, 6.0, 4.0)
    ctx.rot_world("J_Bip_R_Hand", 6.0, -6.0, -4.0)

    # Gentle natural finger curl
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        for fn in ("Index", "Middle", "Ring", "Little"):
            ctx.rot_world(f"J_Bip_{side}_{fn}1", 0.0, sgn * 18.0, 0.0)
            ctx.rot_world(f"J_Bip_{side}_{fn}2", 0.0, sgn * 24.0, 0.0)
        ctx.rot_world(f"J_Bip_{side}_Thumb1", 10.0, sgn * 12.0, sgn * 10.0)

    # Smooth whale tail resting comfortably at z=0
    if abs(tail_lift) > 0.01:
        ctx.rot_world("J_Opt_C_FoxTail1_01", tail_lift * 0.4, 0.0, 0.0)
        ctx.rot_world("J_Opt_C_FoxTail3_01", tail_lift * 0.6, 0.0, 0.0)


def apply_skirt_drape(
    ctx: PoseCtx,
    t: float = 0.0,
    left_thigh_pitch: float = 0.0,
    right_thigh_pitch: float = 0.0,
    front_extra: float = 0.0,
    front_lower_extra: float = 0.0,
    side_flare: float = 6.0,
    back_extra: float = 0.0,
    sway: float = 1.5,
    front_inward: float = 0.0,
):
    """Counter-compensate thigh pitch so skirt covers thighs modestly without flaring up."""
    phase = 2.0 * math.pi * t
    for side, sgn, thigh_p in (("L", -1.0, left_thigh_pitch), ("R", 1.0, right_thigh_pitch)):
        # Compensate child SkirtFront1/SkirtBack1 relative to UpperLeg, and drape SkirtFront2 downward over knees
        comp_f = -thigh_p * 0.78 + front_extra + sway * math.sin(phase + (0.4 if side == "R" else 0.0))
        comp_b = -thigh_p * 0.55 + back_extra - sway * math.sin(phase)
        for idx in ("01", "02", "04"):
            ctx.rot_world(f"J_Sec_{side}_SkirtFront1_{idx}", comp_f, sgn * 2.5, -sgn * front_inward)
            ctx.rot_world(f"J_Sec_{side}_SkirtFront2_{idx}", comp_f * 0.30 + 3.0 + front_lower_extra, 0.0, 0.0)
        for idx in ("01", "02", "03", "04"):
            ctx.rot_world(f"J_Sec_{side}_SkirtBack1_{idx}", comp_b, sgn * 4.0, 0.0)
            ctx.rot_world(f"J_Sec_{side}_SkirtBack2_{idx}", comp_b * 0.25, 0.0, 0.0)
            fl = side_flare + sway * math.cos(phase + int(idx) * 0.5)
            ctx.rot_world(f"J_Sec_{side}_SkirtSide1_{idx}", 0.0, sgn * fl, 0.0)
            ctx.rot_world(f"J_Sec_{side}_SkirtSide2_{idx}", 0.0, sgn * fl * 0.4, 0.0)


def place_feet(ctx: PoseCtx, soles: dict[str, Matrix], heading: float = 0):
    """Solve each knee from its target shoe transform without dragging the pleats."""
    # The rig parents the pleats to the thighs. Preserve their hanging pose
    # in pelvis space or a raised knee will close the rear opening on the tail.
    drape = {bone.name: bone.matrix.copy() for bone in ctx.p_bones
             if "Skirt" in bone.name and bone.parent and "UpperLeg" in bone.parent.name}
    for side, sole in soles.items():
        prefix = "J_Bip_" + side + "_"
        upper, lower, foot = [prefix + key for key in ("UpperLeg", "LowerLeg", "Foot")]
        start = ctx.p_bones[upper].head.copy()
        axis = sole.translation - start
        a, b, d = ctx.bones[upper].length, ctx.bones[lower].length, axis.length
        if d > a + b + 1e-5 or d <= abs(a-b):
            raise ValueError(f"Unreachable step {side} {d} outside ({abs(a-b)}, {a+b}]")
        axis.normalize()
        pole = Vector((math.sin(heading), -math.cos(heading), 0))
        pole = (pole - axis * pole.dot(axis)).normalized()
        along = (a*a - b*b + d*d) / (2*d)
        knee = start + along * axis + math.sqrt(max(0, a*a - along*along)) * pole
        for name, direction in ((upper, knee - start), (lower, sole.translation - knee), (foot, None)):
            basis = ctx._pre_rot(name)
            target = (basis.col[1].rotation_difference(direction).to_matrix() @ basis
                      if direction is not None else sole.to_3x3())
            ctx.p_bones[name].rotation_quaternion = (basis.transposed() @ target).to_quaternion()
            ctx.r_cur[name] = target
    bpy.context.view_layer.update()
    for name, frame in drape.items():
        ctx.p_bones[name].matrix = frame


def apply_secondary_motion(
    ctx: PoseCtx,
    t: float,
    hair_amp: float = 2.2,
    ear_amp: float = 3.0,
    ribbon_amp: float = 3.5,
    gravity_drape: float = 0.0,
):
    """Apply deterministic phase-lagged periodic motion to hair, ear-fins, and rear bow tails."""
    ph = 2.0 * math.pi * t
    # Ahoge & front bangs (roots stay anchored)
    ctx.rot_world("J_Sec_Hair1_10", hair_amp * math.sin(ph), hair_amp * 0.8 * math.cos(ph), 0.0)
    ctx.rot_world("J_Sec_Hair2_10", hair_amp * 1.2 * math.sin(ph - 0.5), 0.0, 0.0)
    for b_idx, p_off in (("01", 0.2), ("02", 0.5), ("03", 0.7), ("04", 0.9), ("05", 1.1), ("06", 1.3), ("07", 0.4)):
        s = hair_amp * 0.45 * math.sin(ph - p_off)
        ctx.rot_world(f"J_Sec_Hair1_{b_idx}", s * 0.5, s, 0.0)
    # Long back hair locks (4-segment attenuated weights so scalp roots stay anchored)
    seg_weights = (0.25, 0.55, 0.85, 1.05)
    for chain, p_off in (("11", 0.3), ("12", 0.7), ("13", 1.0), ("14", 0.4), ("15", 0.8), ("16", 1.1), ("17", 0.5), ("18", 0.9)):
        for seg in range(1, 5):
            bn = f"J_Sec_Hair{seg}_{chain}"
            if bn in ctx.p_bones:
                sw_seg = seg_weights[seg - 1]
                ctx.rot_world(
                    bn,
                    -gravity_drape * sw_seg + hair_amp * sw_seg * 0.65 * math.sin(ph - p_off - seg * 0.45),
                    hair_amp * sw_seg * 0.45 * math.cos(ph - p_off - seg * 0.35),
                    0.0,
                )
    # Whale ear-fins
    for bn, sgn, p_off in (("J_Opt_L_CatEar1_02", -1.0, 0.3), ("J_Opt_L_CatEar1_04", -1.0, 0.4),
                           ("J_Opt_R_CatEar1_01", 1.0, 0.35), ("J_Opt_R_CatEar1_03", 1.0, 0.45)):
        ctx.rot_world(bn, 0.0, sgn * ear_amp * math.sin(ph - p_off), 0.0)
    # Rear bow swallowtails
    for side, sgn in (("L", -1.0), ("R", 1.0)):
        ctx.rot_world(f"Q ribbon swing.{side}", ribbon_amp * math.sin(ph - 0.4), sgn * ribbon_amp * 0.5 * math.cos(ph), 0.0)
        ctx.rot_world(f"Q ribbon tip.{side}", ribbon_amp * 1.2 * math.sin(ph - 0.9), 0.0, 0.0)


def _cel_mat(name: str, rgba: tuple[float, float, float, float]):
    m = bpy.data.materials.get(name) or bpy.data.materials.new(name)
    nt = m.node_tree
    nt.nodes.clear()
    out, em = nt.nodes.new("ShaderNodeOutputMaterial"), nt.nodes.new("ShaderNodeEmission")
    em.inputs["Color"].default_value = rgba
    nt.links.new(em.outputs["Emission"], out.inputs["Surface"])
    return m


def ensure_props(arm) -> dict[str, bpy.types.Object]:
    """Create tiny procedural whale-cookie (eat) and open mini-book (read) props."""
    props: dict[str, bpy.types.Object] = {}
    if "Q_Prop_Cookie" not in bpy.data.objects:
        bpy.ops.mesh.primitive_cylinder_add(vertices=20, radius=0.044, depth=0.013, location=(0, 0, 0))
        cookie = bpy.context.active_object
        cookie.name = "Q_Prop_Cookie"
        cookie.data.materials.append(_cel_mat("Prop | Whale Cookie", (0.86, 0.64, 0.34, 1.0)))
        bpy.ops.mesh.primitive_ico_sphere_add(subdivisions=1, radius=0.016, location=(-0.038, 0.012, 0.002))
        tail = bpy.context.active_object
        tail.scale = (1.1, 1.4, 0.45)
        tail.data.materials.append(_cel_mat("Prop | Cookie Icing", (0.14, 0.36, 0.82, 1.0)))
        bpy.ops.object.select_all(action="DESELECT")
        bpy.context.view_layer.objects.active = cookie
        cookie.select_set(True)
        tail.select_set(True)
        bpy.ops.object.join()
        cookie.parent = arm
        cookie.parent_type = "BONE"
        cookie.parent_bone = "J_Bip_R_Hand"
        cookie.location = (-0.015, -0.025, 0.022)
        cookie.rotation_euler = (math.radians(75.0), 0.0, math.radians(-20.0))
        props["cookie"] = cookie
    else:
        props["cookie"] = bpy.data.objects["Q_Prop_Cookie"]

    from q_reading import create_book

    props["book"] = bpy.data.objects.get("Q_Prop_Book") or create_book(_cel_mat)

    set_prop_visible(props, None)
    return props


def set_prop_visible(props: dict[str, bpy.types.Object], active: str | None):
    for key, obj in props.items():
        hide = (key != active)
        obj.hide_viewport = hide
        obj.hide_render = hide


# ---- 6 CORE CLIPS ----

def pose_idle(ctx: PoseCtx, t: float):
    ph = 2.0 * math.pi * t
    br = math.sin(ph)
    apply_base_pose(ctx, arm_down=55.5 + 0.6 * br, arm_fwd=10.0, elbow_bend=20.0 + 0.8 * br)
    ctx.set_hips_world(0.0, 0.0, 0.0)
    ctx.rot_world("J_Bip_C_Hips", 0.0, 0.0, 0.0)
    ctx.rot_world("J_Bip_C_Chest", 0.9 * br, 0.0, 0.0)
    ctx.rot_world("J_Bip_C_Head", -0.4 * br, 0.0, 0.0)
    apply_skirt_drape(ctx, t, 0.0, 0.0, side_flare=5.0, sway=0.5)
    apply_secondary_motion(ctx, t, hair_amp=0.65, ear_amp=1.2, ribbon_amp=1.2)
    from q_reading import ground_reading
    ground_reading(ctx, t)


def pose_thinking(ctx: PoseCtx, t: float):
    ph = 2.0 * math.pi * t
    br = math.sin(ph)
    apply_base_pose(ctx, arm_down=56.0, arm_fwd=10.0, elbow_bend=22.0)
    ctx.rot_world("J_Bip_C_Chest", 2.0, -2.5, 2.0)
    # Keep abs(rx)<=1.5 deg and rz=0 so faceOverlay stays pixel-locked
    ctx.rot_world("J_Bip_C_Head", -1.2 + 0.3 * br, -4.0, 0.0)
    # Right hand raised thoughtfully near chin
    ctx.rot_world("J_Bip_R_Shoulder", 0.0, 12.0, -10.0)
    ctx.rot_world("J_Bip_R_UpperArm", -36.0, 14.0, -48.0)
    ctx.rot_world("J_Bip_R_LowerArm", -52.0 + 3.0 * br, 18.0, -92.0)
    ctx.rot_world("J_Bip_R_Hand", 10.0, 0.0, -15.0)
    # Left arm softly across waist
    ctx.rot_world("J_Bip_L_UpperArm", -8.0, -48.0, 22.0)
    ctx.rot_world("J_Bip_L_LowerArm", -12.0, -10.0, 44.0)
    # Tail slow thoughtful sway on floor
    ctx.rot_world("J_Opt_C_FoxTail3_01", 0.0, 3.0 * math.sin(ph), 6.0 * math.sin(ph))
    ctx.rot_world("J_Opt_C_FoxTail5_01", 0.0, 4.0 * math.sin(ph - 0.7), 8.0 * math.sin(ph - 0.7))
    apply_skirt_drape(ctx, t, 0.0, 0.0, side_flare=5.0, sway=1.0)
    apply_secondary_motion(ctx, t, hair_amp=1.4, ear_amp=2.2, ribbon_amp=2.0)
    ctx.clamp_floor(0.0, include_tail=False)


def pose_listening(ctx: PoseCtx, t: float):
    ph = 2.0 * math.pi * t
    nod = math.sin(ph)
    apply_base_pose(ctx, arm_down=54.0, arm_fwd=16.0, elbow_bend=34.0)
    ctx.rot_world("J_Bip_C_Chest", 4.0 + 1.5 * nod, 0.0, 0.0)
    ctx.rot_world("J_Bip_C_Head", 1.5 * nod, 2.5, 0.0)
    # Hands loosely clasped forward at waist
    ctx.rot_world("J_Bip_L_UpperArm", -14.0, -46.0, 26.0)
    ctx.rot_world("J_Bip_R_UpperArm", -14.0, 46.0, -26.0)
    ctx.rot_world("J_Bip_L_LowerArm", -12.0, -12.0, 42.0)
    ctx.rot_world("J_Bip_R_LowerArm", -12.0, 12.0, -42.0)
    ctx.rot_world("J_Opt_C_FoxTail4_01", 0.0, 3.0 * math.sin(ph), 4.0 * math.sin(ph))
    apply_skirt_drape(ctx, t, 0.0, 0.0, side_flare=5.0, sway=1.0)
    apply_secondary_motion(ctx, t, hair_amp=1.5, ear_amp=4.0, ribbon_amp=2.4)
    ctx.clamp_floor(0.0, include_tail=False)


def pose_speaking(ctx: PoseCtx, t: float):
    ph = 2.0 * math.pi * t
    g1, g2 = math.sin(ph), math.cos(ph)
    apply_base_pose(ctx, arm_down=52.0, arm_fwd=14.0, elbow_bend=30.0)
    ctx.rot_world("J_Bip_C_Chest", 2.0 + 1.5 * g1, 1.5 * g2, 2.0 * g1)
    ctx.rot_world("J_Bip_C_Head", 1.2 * g2, -1.5 * g1, 0.0)
    # Expressive alternating hand gestures
    ctx.rot_world("J_Bip_L_UpperArm", -14.0 + 8.0 * g1, -46.0 + 6.0 * g1, 22.0)
    ctx.rot_world("J_Bip_R_UpperArm", -14.0 - 8.0 * g1, 46.0 - 6.0 * g1, -22.0)
    ctx.rot_world("J_Bip_L_LowerArm", -16.0 - 10.0 * g1, -10.0, 46.0 + 10.0 * g2)
    ctx.rot_world("J_Bip_R_LowerArm", -16.0 + 10.0 * g1, 10.0, -46.0 - 10.0 * g2)
    ctx.rot_world("J_Opt_C_FoxTail3_01", 0.0, 3.5 * g1, 5.5 * g1)
    apply_skirt_drape(ctx, t, 0.0, 0.0, side_flare=6.0, sway=1.5)
    apply_secondary_motion(ctx, t, hair_amp=1.8, ear_amp=3.5, ribbon_amp=3.0)
    ctx.clamp_floor(0.0, include_tail=False)


def pose_working(ctx: PoseCtx, t: float):
    ph = 2.0 * math.pi * t
    w1, w2 = math.sin(2.0 * ph), math.cos(2.0 * ph)
    apply_base_pose(ctx, arm_down=48.0, arm_fwd=22.0, elbow_bend=48.0)
    ctx.rot_world("J_Bip_C_Spine", 4.0, 0.0, 0.0)
    ctx.rot_world("J_Bip_C_Chest", 5.0 + 1.0 * w1, 0.0, 0.0)
    ctx.rot_world("J_Bip_C_Head", 1.0 + 0.5 * math.sin(ph), 0.0, 0.0)
    # Rhythmic alternating typing/working arms in front
    ctx.rot_world("J_Bip_L_UpperArm", -18.0 + 4.0 * w1, -44.0, 28.0)
    ctx.rot_world("J_Bip_R_UpperArm", -18.0 - 4.0 * w1, 44.0, -28.0)
    ctx.rot_world("J_Bip_L_LowerArm", -18.0 - 8.0 * w2, -10.0, 48.0)
    ctx.rot_world("J_Bip_R_LowerArm", -18.0 + 8.0 * w2, 10.0, -48.0)
    ctx.rot_world("J_Opt_C_FoxTail4_01", 0.0, 2.5 * math.sin(ph), 3.5 * math.sin(ph))
    apply_skirt_drape(ctx, t, 0.0, 0.0, side_flare=5.5, sway=1.2)
    apply_secondary_motion(ctx, t, hair_amp=1.4, ear_amp=2.0, ribbon_amp=2.0)
    ctx.clamp_floor(0.0, include_tail=False)


def pose_success(ctx: PoseCtx, t: float):
    # One-shot jump: 0..0.25 anticipation, 0.25..0.75 hop apex, 0.75..1.0 settle
    hop = max(0.0, math.sin(math.pi * max(0.0, min(1.0, (t - 0.15) / 0.70))))
    dip = math.sin(math.pi * min(1.0, t / 0.20)) * 0.025 if t < 0.20 else 0.0
    knee = 28.0 * (dip / 0.025 if t < 0.20 else hop * 0.85)
    apply_base_pose(ctx, arm_down=50.0, arm_fwd=10.0, elbow_bend=24.0)
    ctx.set_hips_world(0.0, 0.0, -dip + 0.085 * hop)
    ctx.rot_world("J_Bip_C_Chest", -4.0 * hop + 3.0 * (dip > 0), 0.0, 0.0)
    ctx.rot_world("J_Bip_C_Head", -5.0 * hop, 0.0, 0.0)
    # Joyful raised arms (bent elbows, cute V cheer)
    raise_deg = hop * 105.0
    ctx.rot_world("J_Bip_L_UpperArm", -10.0 * hop, -50.0 + raise_deg, 18.0 * hop)
    ctx.rot_world("J_Bip_R_UpperArm", -10.0 * hop, 50.0 - raise_deg, -18.0 * hop)
    ctx.rot_world("J_Bip_L_LowerArm", -14.0 * hop, 10.0 * hop, 32.0 + 18.0 * hop)
    ctx.rot_world("J_Bip_R_LowerArm", -14.0 * hop, -10.0 * hop, -32.0 - 18.0 * hop)
    # Tucked knees during hop
    ctx.rot_world("J_Bip_L_UpperLeg", -knee, -5.0, 4.0)
    ctx.rot_world("J_Bip_R_UpperLeg", -knee, 5.0, -4.0)
    ctx.rot_world("J_Bip_L_LowerLeg", knee * 1.6, 0.0, 0.0)
    ctx.rot_world("J_Bip_R_LowerLeg", knee * 1.6, 0.0, 0.0)
    ctx.rot_world("J_Opt_C_FoxTail2_01", 8.0 * hop, 0.0, 0.0)
    ctx.rot_world("J_Opt_C_FoxTail4_01", 10.0 * hop, 0.0, 0.0)
    apply_skirt_drape(ctx, t, -knee, -knee, front_extra=6.0, side_flare=10.0 + 8.0 * hop, sway=3.0)
    apply_secondary_motion(ctx, t, hair_amp=4.5 * hop + 1.5, ear_amp=6.0, ribbon_amp=6.0)
    ctx.set_face({"Fcl_EYE_Joy": 1.0, "Fcl_MTH_Joy": 1.0})
    if hop < 0.05:
        ctx.clamp_floor(0.0, include_tail=True)
    else:
        bpy.context.view_layer.update()


CORE_BUILDERS: dict[str, Callable[[PoseCtx, float], None]] = {
    "idle": pose_idle,
    "thinking": pose_thinking,
    "listening": pose_listening,
    "speaking": pose_speaking,
    "working": pose_working,
    "success": pose_success,
}
