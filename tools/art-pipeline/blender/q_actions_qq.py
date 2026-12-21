"""Interactive (4) and autonomous (6) clip builders for Aqua Q."""

from __future__ import annotations

import math
from typing import Callable

import bpy
from mathutils import Vector

from q_actions_core import (
    PoseCtx,
    apply_base_pose,
    apply_secondary_motion,
    apply_skirt_drape,
    place_feet,
    pose_idle,
)


def pose_pet_head(ctx: PoseCtx, t: float):
    ph = 2.0 * math.pi * t
    sw = math.sin(ph)
    apply_base_pose(ctx, arm_down=56.0, arm_fwd=14.0, elbow_bend=28.0)
    ctx.rot_world("J_Bip_C_Chest", 3.0, 2.5 * sw, 0.0)
    ctx.rot_world("J_Bip_C_Head", 6.0 + 3.0 * math.cos(ph), 5.0 * sw, 3.0 * sw)
    # Hands tucked gently inward near chest/collar
    ctx.rot_world("J_Bip_L_UpperArm", -16.0, -48.0, 28.0)
    ctx.rot_world("J_Bip_R_UpperArm", -16.0, 48.0, -28.0)
    ctx.rot_world("J_Bip_L_LowerArm", -22.0, -12.0, 56.0)
    ctx.rot_world("J_Bip_R_LowerArm", -22.0, 12.0, -56.0)
    # Happy fast tail wag on floor
    ctx.rot_world("J_Opt_C_FoxTail2_01", 0.0, 6.0 * sw, 10.0 * sw)
    ctx.rot_world("J_Opt_C_FoxTail4_01", 0.0, 8.0 * math.sin(ph - 0.6), 14.0 * math.sin(ph - 0.6))
    apply_skirt_drape(ctx, t, 0.0, 0.0, side_flare=6.0, sway=2.0)
    apply_secondary_motion(ctx, t, hair_amp=2.6, ear_amp=6.5, ribbon_amp=4.0)
    ctx.set_face({"Fcl_EYE_Joy": 1.0, "_mouthPress+CatMouth": 1.0})
    ctx.clamp_floor(0.0, include_tail=True)


def pose_poke_body(ctx: PoseCtx, t: float):
    # One-shot startled flinch & recover
    pulse = math.sin(math.pi * min(1.0, t / 0.85))
    apply_base_pose(ctx, arm_down=50.0, arm_fwd=12.0, elbow_bend=26.0)
    ctx.set_hips_world(0.0, 0.015 * pulse, -0.02 * pulse)
    ctx.rot_world("J_Bip_C_Chest", -7.0 * pulse, 0.0, 0.0)
    ctx.rot_world("J_Bip_C_Head", -5.0 * pulse, 3.0 * pulse, 4.0 * pulse)
    # Hands raised defensively at chest/shoulder height (bent elbows, not T-pose)
    ctx.rot_world("J_Bip_L_UpperArm", -16.0 * pulse, -48.0 + 26.0 * pulse, 28.0 * pulse)
    ctx.rot_world("J_Bip_R_UpperArm", -16.0 * pulse, 48.0 - 26.0 * pulse, -28.0 * pulse)
    ctx.rot_world("J_Bip_L_LowerArm", -20.0 * pulse, -8.0, 52.0 * pulse + 22.0)
    ctx.rot_world("J_Bip_R_LowerArm", -20.0 * pulse, 8.0, -52.0 * pulse - 22.0)
    knee = 16.0 * pulse
    ctx.rot_world("J_Bip_L_UpperLeg", -knee, -5.0, 4.0)
    ctx.rot_world("J_Bip_R_UpperLeg", -knee, 5.0, -4.0)
    ctx.rot_world("J_Bip_L_LowerLeg", knee * 1.4, 0.0, 0.0)
    ctx.rot_world("J_Bip_R_LowerLeg", knee * 1.4, 0.0, 0.0)
    ctx.rot_world("J_Opt_C_FoxTail3_01", 8.0 * pulse, 0.0, 0.0)
    apply_skirt_drape(ctx, t, -knee, -knee, front_extra=4.0, side_flare=8.0 + 4.0 * pulse, sway=2.5)
    apply_secondary_motion(ctx, t, hair_amp=4.0 * pulse + 1.2, ear_amp=5.0, ribbon_amp=4.5)
    ctx.set_face({"Fcl_ALL_Surprised": 1.0})
    ctx.clamp_floor(0.0, include_tail=True)


def pose_tap_tail(ctx: PoseCtx, t: float):
    # One-shot startled turn glancing back over right shoulder (+Z toward 3/4 camera)
    pulse = math.sin(math.pi * min(1.0, t / 0.88))
    apply_base_pose(ctx, arm_down=50.0, arm_fwd=14.0, elbow_bend=28.0)
    ctx.rot_world("J_Bip_C_Hips", 0.0, 0.0, 12.0 * pulse)
    ctx.rot_world("J_Bip_C_Chest", 3.0 * pulse, -4.0 * pulse, 16.0 * pulse)
    ctx.rot_world("J_Bip_C_Head", -2.0 * pulse, -5.0 * pulse, 24.0 * pulse)
    ctx.rot_world("J_Bip_L_UpperArm", -14.0 * pulse, -46.0 + 20.0 * pulse, 24.0 * pulse)
    ctx.rot_world("J_Bip_R_UpperArm", -14.0 * pulse, 46.0 - 20.0 * pulse, -24.0 * pulse)
    ctx.rot_world("J_Bip_L_LowerArm", -14.0, -10.0, 38.0 + 18.0 * pulse)
    ctx.rot_world("J_Bip_R_LowerArm", -14.0, 10.0, -38.0 - 18.0 * pulse)
    # Tail curls up defensively away from tap
    ctx.rot_world("J_Opt_C_FoxTail2_01", 14.0 * pulse, 10.0 * pulse, 12.0 * pulse)
    ctx.rot_world("J_Opt_C_FoxTail4_01", 18.0 * pulse, 12.0 * pulse, 16.0 * pulse)
    ctx.rot_world("Q fluke.L", 12.0 * pulse, 8.0 * pulse, 0.0)
    ctx.rot_world("Q fluke.R", 12.0 * pulse, -8.0 * pulse, 0.0)
    apply_skirt_drape(ctx, t, 0.0, 0.0, side_flare=7.0, sway=2.5)
    apply_secondary_motion(ctx, t, hair_amp=3.5 * pulse + 1.2, ear_amp=6.0, ribbon_amp=5.0)
    ctx.set_face({"Fcl_EYE_Surprised": 1.0, "Fcl_BRW_Sorrow": 1.0, "Fcl_MTH_O": 0.65})
    ctx.clamp_floor(0.0, include_tail=False)


def pose_drag_dangle(ctx: PoseCtx, t: float):
    ph = 2.0 * math.pi * t
    flail, kick = math.sin(ph), math.cos(ph)
    apply_base_pose(ctx, arm_down=44.0, arm_fwd=12.0, elbow_bend=28.0)
    ctx.set_hips_world(0.0, 0.0, 0.21 + 0.012 * flail)
    ctx.rot_world("J_Bip_C_Hips", 6.0, 3.0 * flail, 0.0)
    ctx.rot_world("J_Bip_C_Chest", 5.0, -3.0 * flail, 0.0)
    ctx.rot_world("J_Bip_C_Head", 8.0, 4.0 * kick, 3.0 * flail)
    # Cute bent-elbow paddling arms (never stiff horizontal T-pose)
    ctx.rot_world("J_Bip_L_UpperArm", -14.0, -34.0 + 12.0 * flail, 18.0 * kick)
    ctx.rot_world("J_Bip_R_UpperArm", -14.0, 34.0 + 12.0 * flail, -18.0 * kick)
    ctx.rot_world("J_Bip_L_LowerArm", -22.0, 0.0, 48.0 + 14.0 * kick)
    ctx.rot_world("J_Bip_R_LowerArm", -22.0, 0.0, -48.0 + 14.0 * kick)
    # Kicking legs (modest range so skirt covers thighs)
    lp, rp = -16.0 + 10.0 * flail, -16.0 - 10.0 * flail
    ctx.rot_world("J_Bip_L_UpperLeg", lp, -5.0, 4.0)
    ctx.rot_world("J_Bip_R_UpperLeg", rp, 5.0, -4.0)
    ctx.rot_world("J_Bip_L_LowerLeg", 26.0 + 14.0 * kick, 0.0, 0.0)
    ctx.rot_world("J_Bip_R_LowerLeg", 26.0 - 14.0 * kick, 0.0, 0.0)
    # Heavy drooping whale tail with pendulum sway
    ctx.rot_world("J_Opt_C_FoxTail1_01", -12.0, 4.0 * flail, 0.0)
    ctx.rot_world("J_Opt_C_FoxTail3_01", -14.0, 6.0 * math.sin(ph - 0.5), 0.0)
    ctx.rot_world("J_Opt_C_FoxTail5_01", -10.0, 8.0 * math.sin(ph - 1.0), 0.0)
    apply_skirt_drape(ctx, t, lp, rp, front_extra=8.0, side_flare=9.0, sway=3.0)
    apply_secondary_motion(ctx, t, hair_amp=4.0, ear_amp=5.0, ribbon_amp=5.0)
    ctx.set_face({"Fcl_EYE_Surprised": 0.85, "Fcl_MTH_O": 0.55, "Fcl_BRW_Sorrow": 0.6})
    bpy.context.view_layer.update()


def pose_nap(ctx: PoseCtx, t: float):
    """Relaxed floor nap matching Q.png: lying forward on crossed forearms, face up, tail curled at side."""
    ph = 2.0 * math.pi * t
    br = math.sin(ph)
    apply_base_pose(ctx, arm_down=50.0, arm_fwd=38.0, elbow_bend=55.0)
    ctx.set_hips_world(0.0, 0.06, -0.34)
    ctx.rot_world("J_Bip_C_Hips", 48.0, 0.0, 0.0)
    ctx.rot_world("J_Bip_C_Spine", 16.0, 0.0, 0.0)
    ctx.rot_world("J_Bip_C_Chest", 14.0 + 1.5 * br, 0.0, 0.0)
    # Pitch head UP (-62 deg) so face rests upright on folded arms looking toward viewer
    ctx.rot_world("J_Bip_C_Head", -62.0 - 1.5 * br, 5.0, -8.0)
    # Crossed forearms resting flat in front on floor
    ctx.rot_world("J_Bip_L_UpperArm", -58.0, -34.0, 24.0)
    ctx.rot_world("J_Bip_R_UpperArm", -58.0, 34.0, -24.0)
    ctx.rot_world("J_Bip_L_LowerArm", -8.0, -10.0, 74.0)
    ctx.rot_world("J_Bip_R_LowerArm", -8.0, 10.0, -74.0)
    # Legs stretched gently backward on floor with soft knee bend
    lp = 16.0
    ctx.rot_world("J_Bip_L_UpperLeg", lp, -6.0, 4.0)
    ctx.rot_world("J_Bip_R_UpperLeg", lp, 6.0, -4.0)
    ctx.rot_world("J_Bip_L_LowerLeg", 14.0, 0.0, 0.0)
    ctx.rot_world("J_Bip_R_LowerLeg", 14.0, 0.0, 0.0)
    ctx.rot_world("J_Bip_L_Foot", 18.0, 0.0, 0.0)
    ctx.rot_world("J_Bip_R_Foot", 18.0, 0.0, 0.0)
    # Whale tail curled gently around to her side at z=0
    ctx.rot_world("J_Opt_C_FoxTail1_01", -18.0, 14.0, 22.0)
    ctx.rot_world("J_Opt_C_FoxTail3_01", -10.0, 18.0, 32.0 + 2.0 * br)
    ctx.rot_world("J_Opt_C_FoxTail5_01", -6.0, 10.0, 26.0 + 3.0 * br)
    ctx.rot_world("Q fluke.L", -8.0, -6.0, 0.0)
    ctx.rot_world("Q fluke.R", -8.0, 6.0, 0.0)
    apply_skirt_drape(ctx, t, lp, lp, front_extra=6.0, side_flare=10.0, back_extra=-8.0, sway=0.8)
    apply_secondary_motion(ctx, t, hair_amp=0.8, ear_amp=1.5, ribbon_amp=1.5, gravity_drape=8.0)
    # Let long back hair drape downward toward the floor instead of sticking straight back
    for chain in ("11", "12", "13", "14", "15", "16", "17", "18"):
        ctx.rot_world(f"J_Sec_Hair1_{chain}", -42.0, 0.0, 0.0)
        ctx.rot_world(f"J_Sec_Hair2_{chain}", -18.0, 0.0, 0.0)
    ctx.set_face({"Fcl_EYE_Close": 1.0, "Fcl_MTH_Small": 0.8})
    ctx.clamp_floor(0.0, include_tail=True, include_body=True)


# Two footfalls per second. Convert the original on-screen stride into the
# local -Y path, accounting for foreshortening in the orthographic camera.
WALK_FPS = 30
WALK_ANGLE = 52.0
WALK_DISTANCE = 114 / 512
ORTHO_SCALE = 1.56
WALK_METRES = WALK_DISTANCE * ORTHO_SCALE / math.sin(math.radians(WALK_ANGLE))


def walk_phases(t):
    first = (t - 7 / WALK_FPS) % 1.0
    return {"L": first, "R": (first + 0.5) % 1.0}


def walk_offset(phase):
    # During stance the sole travels exactly opposite to the window. Swing
    # returns it one full stride, with zero change of velocity at handoff.
    swing = max(0, 2 * phase - 1)
    step = phase - 0.25 - swing * swing * (3 - 2 * swing)
    return WALK_METRES * step, 0.024 * math.sin(math.pi * swing) ** 2


def pose_walk(ctx: PoseCtx, t: float, *, rounded_flukes=False):
    phases = walk_phases(t)
    ph = math.tau * phases["L"]
    stride = math.cos(ph)
    pose_idle(ctx, 0)
    bpy.context.view_layer.update()
    soles = {s: ctx.p_bones["J_Bip_" + s + "_Foot"].matrix.copy() for s in phases}
    # The hips sink just after contact and pass over the supporting foot.
    # Let the chest turn opposite to the pelvis and the eyes lead the path.
    loaded = math.sin(ph - 0.18)
    compression = math.cos(2 * ph - 0.42)
    drop = 0.021 + 0.003 * compression
    ctx.set_hips_world(-0.017 * loaded, 0, ctx.hips_loc_world.z - drop)
    ctx.rot_world("J_Bip_C_Hips", 0, 0, 5.5 * stride)
    ctx.rot_world("J_Bip_C_Spine", 1.5, 1.2 * loaded, -5.5 * stride)
    shoulders = -6.5 * math.cos(ph - 0.22)
    ctx.rot_world("J_Bip_C_Chest", 2.8 + 0.85 * compression, 0.8 * loaded, shoulders)
    ctx.rot_world("J_Bip_C_Head", -3.2 - 0.64 * math.cos(2 * ph - 0.64),
                  -1.15 * loaded, 5.0 - shoulders + 1.2 * math.sin(ph))
    # Rotate each hanging arm as a pendulum *after* lowering it. Combining
    # pitch and abduction in one Euler rotation cancelled most of the swing.
    for side, sign in (("L", -1), ("R", 1)):
        prefix = "J_Bip_" + side + "_"
        swing = sign * math.cos(ph - 0.24)
        follow = sign * math.cos(ph - 0.52)
        ctx.rot_world(prefix + "Shoulder", 0, sign * (4.0 - 2.1 * swing), -sign * 2.0)
        # Leave room for the bell-shaped cuff at the skirt's widest pleat.
        ctx.rot_world(prefix + "UpperArm", 0, sign * 41.0, -sign * 11.0)
        ctx.add_world(prefix + "UpperArm", -12.5 * swing)
        ctx.rot_world(prefix + "LowerArm", -5.0 - 4.0 * follow, sign * 4.0, -sign * (20 + 4.0 * follow))
        ctx.rot_world(prefix + "Hand", 4.0 + 6.0 * sign * math.sin(ph - 0.45), -sign * 6, -sign * 5)
    apply_secondary_motion(ctx, (ph - 0.28) / math.tau,
                           hair_amp=2.6, ear_amp=3.0, ribbon_amp=4.5, gravity_drape=2.0)
    apply_skirt_drape(ctx, t, 0, 0, front_extra=5.0 + 1.2 * compression, side_flare=6, sway=1.2)
    # Distribute the hip dip along the tail. Raising only the root would
    # intersect the back of the skirt, while the flukes must skim the floor.
    for j, fraction in ((1, 0.24), (2, 0.28), (3, 0.48)):
        tail = f"J_Opt_C_FoxTail{j}_01"
        ctx.p_bones[tail].location = ctx.r_rest[tail].transposed() @ Vector((0, 0, drop * fraction))
    # The rounded ventral arch hugs the heels at rest. Move it back during
    # stance, peaking one frame after each toe-off. Leave the pelvis and the
    # foot trajectory untouched, distributing the reach along the stem.
    if rounded_flukes:
        reach = 0.064 + 0.027 * math.cos(2 * (ph - math.tau / WALK_FPS))
        for j, share in ((2, 0.43), (3, 0.40), (4, 0.17)):
            tail = f"J_Opt_C_FoxTail{j}_01"
            ctx.p_bones[tail].location += ctx.r_rest[tail].transposed() @ Vector((0, reach * share, 0))
    # The earlier blades need an upward pitch, the rounded pads already
    # clear the floor through the full stride.
    pitch = 0.0 if rounded_flukes else 1.2
    ctx.rot_world("J_Opt_C_FoxTail4_01", pitch, 0, -4.8 * math.cos(ph - 0.74))
    bpy.context.view_layer.update()
    for side, phase in phases.items():
        y, z = walk_offset(phase)
        soles[side][1][3] += y - 0.014
        soles[side][2][3] += z
    place_feet(ctx, soles)


def pose_sit(ctx: PoseCtx, t: float):
    """Standard floor sit matching Q.png: thighs forward, modest closed skirt drape, tail flat behind at z=0."""
    ph = 2.0 * math.pi * t
    br = math.sin(ph)
    apply_base_pose(ctx, arm_down=54.0, arm_fwd=16.0, elbow_bend=28.0, leg_spread=0.0)
    ctx.set_hips_world(0.0, 0.02, -0.18)
    ctx.rot_world("J_Bip_C_Hips", -6.0, 0.0, 0.0)
    ctx.rot_world("J_Bip_C_Chest", 5.0 + 1.5 * br, 0.0, 0.0)
    ctx.rot_world("J_Bip_C_Head", -1.0 - 0.5 * br, 2.0 * math.sin(ph), 0.0)
    # Knees together & modestly tucked forward, shins down to shoes at z=0
    lp = -30.0
    ctx.rot_world("J_Bip_L_UpperLeg", lp, 3.0, -2.0)
    ctx.rot_world("J_Bip_R_UpperLeg", lp, -3.0, 2.0)
    ctx.rot_world("J_Bip_L_LowerLeg", 30.0, 0.0, 0.0)
    ctx.rot_world("J_Bip_R_LowerLeg", 30.0, 0.0, 0.0)
    ctx.rot_world("J_Bip_L_Foot", 4.0, 0.0, 0.0)
    ctx.rot_world("J_Bip_R_Foot", 4.0, 0.0, 0.0)
    # Hands resting softly on lap / knees
    ctx.rot_world("J_Bip_L_UpperArm", -18.0, -48.0, 22.0)
    ctx.rot_world("J_Bip_R_UpperArm", -18.0, 48.0, -22.0)
    ctx.rot_world("J_Bip_L_LowerArm", -16.0, -10.0, 38.0)
    ctx.rot_world("J_Bip_R_LowerArm", -16.0, 10.0, -38.0)
    # Whale tail curved gracefully to side on z=0 without clipping rear bow
    ctx.rot_world("J_Opt_C_FoxTail1_01", 12.0, 0.0, 0.0)
    ctx.rot_world("J_Opt_C_FoxTail2_01", 10.0, 2.5 * br, 10.0 + 4.0 * br)
    ctx.rot_world("J_Opt_C_FoxTail3_01", 6.0, 0.0, 16.0)
    ctx.rot_world("J_Opt_C_FoxTail4_01", -8.0, 3.0 * math.sin(ph - 0.6), 20.0 + 5.0 * math.sin(ph - 0.6))
    ctx.rot_world("J_Opt_C_FoxTail5_01", -10.0, 0.0, 12.0)
    ctx.rot_world("Q fluke.L", -10.0, 2.0 * br, 0.0)
    ctx.rot_world("Q fluke.R", -10.0, -2.0 * br, 0.0)
    # Explicit closed skirt drape covering thighs & knee gap completely
    apply_skirt_drape(ctx, t, lp, lp, front_extra=10.0, front_lower_extra=10.0, side_flare=5.0, back_extra=8.0, sway=1.0, front_inward=12.0)
    apply_secondary_motion(ctx, t, hair_amp=1.2, ear_amp=2.0, ribbon_amp=2.0, gravity_drape=4.0)
    ctx.clamp_floor(0.0, include_tail=True)


def pose_eat(ctx: PoseCtx, t: float):
    ph = 2.0 * math.pi * t
    bite = 0.5 + 0.5 * math.sin(ph)
    chew = 0.5 + 0.5 * math.sin(3.0 * ph)
    apply_base_pose(ctx, arm_down=54.0, arm_fwd=12.0, elbow_bend=24.0)
    ctx.rot_world("J_Bip_C_Chest", 2.0, 0.0, 0.0)
    ctx.rot_world("J_Bip_C_Head", 3.0 * bite, 3.0, 2.0)
    # Right hand bringing whale cookie toward mouth
    ctx.rot_world("J_Bip_R_Shoulder", 0.0, 10.0, -8.0)
    ctx.rot_world("J_Bip_R_UpperArm", -30.0 - 10.0 * bite, 22.0, -38.0)
    ctx.rot_world("J_Bip_R_LowerArm", -40.0 - 12.0 * bite, 14.0, -76.0)
    ctx.rot_world("J_Opt_C_FoxTail3_01", 0.0, 4.0 * math.sin(ph), 7.0 * math.sin(ph))
    apply_skirt_drape(ctx, t, 0.0, 0.0, side_flare=5.5, sway=1.5)
    apply_secondary_motion(ctx, t, hair_amp=2.0, ear_amp=4.0, ribbon_amp=3.0)
    ctx.set_face({"Fcl_EYE_Fun": 1.0, "Fcl_MTH_A": 0.45 * chew, "Fcl_MTH_Joy": 0.4})
    ctx.clamp_floor(0.0, include_tail=True)


def pose_read(ctx: PoseCtx, t: float, lift: float = 1.0):
    from q_reading import ground_reading, hold_book

    nod = math.sin(2.0 * math.pi * t)
    apply_base_pose(ctx, leg_spread=0.0)
    ctx.rot_world("J_Bip_C_Chest", 5.0 * lift, 0.0, 0.0)
    ctx.rot_world("J_Bip_C_Head", 4.0 + 2.0 * lift + 0.6 * nod, 0.0, 2.0)
    ctx.rot_world("J_Adj_L_FaceEye", 10.0, 0.0, 0.0)
    ctx.rot_world("J_Adj_R_FaceEye", 10.0, 0.0, 0.0)
    apply_skirt_drape(ctx, t, 0.0, 0.0, side_flare=5.5, sway=1.2)
    apply_secondary_motion(ctx, t, hair_amp=1.2, ear_amp=2.0, ribbon_amp=1.8, gravity_drape=5.0)
    ground_reading(ctx, t)
    hold_book(ctx, nod, lift)


def pose_sulk(ctx: PoseCtx, t: float):
    ph = 2.0 * math.pi * t
    flick = math.sin(ph)
    apply_base_pose(ctx, arm_down=50.0, arm_fwd=18.0, elbow_bend=46.0)
    ctx.rot_world("J_Bip_C_Hips", 0.0, 0.0, 6.0)
    ctx.rot_world("J_Bip_C_Chest", 2.0, 0.0, 8.0)
    ctx.rot_world("J_Bip_C_Head", 6.0, -5.0, 12.0 + 2.0 * flick)
    # Arms folded across chest/apron
    ctx.rot_world("J_Bip_L_UpperArm", -22.0, -46.0, 32.0)
    ctx.rot_world("J_Bip_R_UpperArm", -26.0, 44.0, -32.0)
    ctx.rot_world("J_Bip_L_LowerArm", -28.0, -16.0, 82.0)
    ctx.rot_world("J_Bip_R_LowerArm", -32.0, 16.0, -82.0)
    # Slow grumpy tail flick
    ctx.rot_world("J_Opt_C_FoxTail2_01", 0.0, 5.0 * flick, 8.0 * flick)
    ctx.rot_world("J_Opt_C_FoxTail4_01", 0.0, 7.0 * math.sin(ph - 0.7), 12.0 * math.sin(ph - 0.7))
    apply_skirt_drape(ctx, t, 0.0, 0.0, side_flare=5.0, sway=1.0)
    apply_secondary_motion(ctx, t, hair_amp=1.5, ear_amp=2.0, ribbon_amp=2.0)
    ctx.set_face({"Fcl_ALL_Angry": 1.0})
    ctx.clamp_floor(0.0, include_tail=True)


QQ_BUILDERS: dict[str, Callable[[PoseCtx, float], None]] = {
    "pet_head": pose_pet_head,
    "poke_body": pose_poke_body,
    "tap_tail": pose_tap_tail,
    "drag_dangle": pose_drag_dangle,
    "nap": pose_nap,
    "walk": pose_walk,
    "sit": pose_sit,
    "eat": pose_eat,
    "read": pose_read,
    "sulk": pose_sulk,
}
