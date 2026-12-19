"""Verify Q support, loop closure and collisions on Blender's evaluated rig."""

import math
import sys
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
from model_render import (  # noqa: E402
    CAM_TARGET, DESIGN_SIZE, ORTHO_SCALE, CLIPS_SPEC, REPO_ROOT, PoseCtx,
    apply_clip_frame, clip_angle, ensure_props, point_camera, walk_sample, world_to_norm,
)
from check_q_reading import SKIRTS, Surface, check_separation  # noqa: E402


def verify_frame(ctx, camera, sample, i, previous):
    deps = bpy.context.evaluated_depsgraph_get()
    body = Surface(ctx.mzk, deps)
    tail = Surface(bpy.data.objects["Aqua Q reference caudal skin"], deps)
    skin, shoes = body.faces("Body_00_SKIN"), body.faces("Shoes_01_CLOTH")
    tail_tree = tail.physical_tree()
    check_separation(tail_tree, body.tree(skin), "tail/skin")
    check_separation(tail_tree, body.tree(shoes), "tail/shoes")
    parts = ("LowerArm", "Hand", "Index", "Middle", "Ring", "Little", "Thumb")
    names = [group.name for group in body.obj.vertex_groups
             if group.name.startswith(("J_Bip_L_", "J_Bip_R_")) and any(k in group.name for k in parts)]
    arm_mask = body.weighted_to(*names)
    arms = body.tree(body.triangles[arm_mask[body.triangles].all(axis=1)])
    for name in SKIRTS:
        cloth = Surface(bpy.data.objects[name], deps).physical_tree()
        check_separation(tail_tree, cloth, "tail/" + name)
        check_separation(arms, cloth, "arm and cuff/" + name)
    limbs, anchors, heights = [], {}, []
    for side in ("L", "R"):
        bones = ("UpperLeg", "LowerLeg", "Foot", "ToeBase")
        limb = body.weighted_to(*(f"J_Bip_{side}_{bone}" for bone in bones))
        leg = skin[limb[skin].all(axis=1)]
        shoe = shoes[limb[shoes].all(axis=1)]
        limbs.append(body.tree(np.vstack([leg, shoe])))
        fluke_z = tail.points[tail.weighted_to("Q fluke." + side), 2].min()
        if abs(fluke_z) > 0.0001:
            raise ValueError(f"{i} {side} fluke above or below floor {fluke_z:.6f}")
        points = body.points[np.unique(shoe)]
        z = points[:, 2].min()
        planted = side in sample["contacts"]
        if z < -0.0001 or planted != (abs(z) <= 0.0001):
            raise ValueError(f"{i} {side} shoe height {z:.6f} inconsistent with contact")
        if not planted:
            continue
        # Measure the loaded sole on the visible mesh, independently of
        # the ankle marker. Test its screen position during both stances.
        bottom = points[points[:, 2] < z + 0.004]
        center = Vector((bottom.min(axis=0) + bottom.max(axis=0)) / 2)
        x, _ = world_to_norm(center, camera)
        sole_x = (0.5 - x) * DESIGN_SIZE
        if abs(sole_x - sample["contacts"][side][0] * DESIGN_SIZE) > 2:
            raise ValueError(f"{i} {side} marker outside sole center {sole_x:.4f}")
        anchors[side] = previous.get(side, []) + [sample["travel"] * DESIGN_SIZE + sole_x]
        heights.append(max(abs(z), abs(fluke_z)) * 1000)
    check_separation(*limbs, "left/right legs and shoes")
    if not anchors or (previous and not previous.keys() & anchors.keys()):
        raise ValueError(f"{i} failed support handoff")
    return anchors, max(heights), len(body.faces("Onepiece_00_CLOTH_01"))


def carriage(ctx, camera):
    def yaw(name):
        key = "J_Bip_C_" + name
        axis = ctx.p_bones[key].matrix.to_3x3() @ ctx.r_rest[key].transposed() @ Vector((1, 0, 0))
        return math.degrees(math.atan2(axis.y, axis.x))

    def x(name):
        return world_to_norm(ctx.p_bones[name].head, camera)[0] * DESIGN_SIZE

    hip = x("J_Bip_C_Hips")
    return yaw("Hips"), yaw("Chest"), yaw("Head"), hip, x("J_Bip_L_Hand") - hip, x("J_Bip_R_Hand") - hip


def main():
    if not bpy.app.background:
        raise RuntimeError("Run in an isolated Blender background process")
    master = REPO_ROOT / ".local" / "sprite-build" / "q" / "aqua_q_master.blend"
    bpy.ops.wm.open_mainfile(filepath=str(master))
    arm = bpy.data.objects["Prefab rig | 171 ordered original bind matrices"]
    mesh = bpy.data.objects["Mzkagami | Original full body, with native vertex IDs"]
    arm.animation_data_clear()
    ctx, props = PoseCtx(arm, mesh), ensure_props(arm)
    camera = bpy.context.scene.camera
    spec = CLIPS_SPEC["walk"]
    count = spec["frames"]
    if count != spec["fps"] or count < 24:
        raise ValueError("Expected a one-second high-sample walk")
    point_camera(camera, clip_angle(spec), tuple(CAM_TARGET), ORTHO_SCALE)
    previous = {}
    first_stance = []
    original_modifiers = tuple(mod.name for mod in mesh.modifiers)
    stocking_faces = set()
    upper_body = []
    floor_error, slip, head, path, poses = [], [], [], [], []
    for i in range(count + 1):
        apply_clip_frame(ctx, props, "walk", i)
        bpy.context.view_layer.update()
        sample = walk_sample(arm, camera, i / count)
        previous, error, stocking = verify_frame(ctx, camera, sample, i, previous)
        upper_body.append(carriage(ctx, camera))
        if i == 0:
            initial_side = next(iter(previous))
        if initial_side in previous and len(previous[initial_side]) == i + 1:
            first_stance = previous[initial_side]
        stocking_faces.add(stocking)
        if len(stocking_faces) > 1 or not stocking:
            raise ValueError(f"{i} dress mask cut into the moving stockings")
        floor_error.append(error)
        slip.extend(np.ptp(track) for track in previous.values())
        head.append(ctx.p_bones["J_Bip_C_Head"].head.z * DESIGN_SIZE / ORTHO_SCALE)
        path.append(sample["travel"] * DESIGN_SIZE)
        poses.append(np.array([np.asarray(bone.matrix) for bone in ctx.p_bones]))
        print(f"frame {i:02d}   support {','.join(previous)}   travel {path[-1]:.2f} px", flush=True)
    slip.append(np.ptp(previous[initial_side] + [x + path[-1] for x in first_stance]))
    apply_clip_frame(ctx, props, "idle", 0)
    if tuple(mod.name for mod in mesh.modifiers) != original_modifiers:
        raise ValueError("The walk pose changed the modifier stack for subsequent clips")
    if not np.allclose(poses[0], poses[-1], atol=1e-5):
        raise ValueError("Loop poses do not match")
    if any(np.allclose(a, b, atol=1e-5) for a, b in zip(poses, poses[1:])):
        raise ValueError("Repeated pose")
    if not math.isclose(path[-1], 114) or not np.allclose(np.diff(path), 114 / count):
        raise ValueError("Changed speed or stride length")
    if max(slip) > 0.5 or np.ptp(head) > 2.1:
        raise ValueError(f"Excessive drift or bob: {max(slip):.3f} / {np.ptp(head):.3f} px")
    hip, chest, gaze, shift, left, right = np.array(upper_body[:-1]).T
    if np.ptp(shift) < 4 or min(np.ptp(left), np.ptp(right)) < 25:
        raise ValueError("Pelvis shift or wrist swing disappeared")
    if np.ptp(gaze) > 4 or np.ptp(hip) < 5 or np.ptp(chest) < 5 or np.corrcoef(hip, chest)[0, 1] > -0.8:
        raise ValueError("Expected counter-rotating shoulders and a steady head")
    print(f"Hip and chest yaw {np.ptp(hip):.2f}/{np.ptp(chest):.2f} degrees, "
          f"relative wrist travel {np.ptp(left):.2f}/{np.ptp(right):.2f} px")
    print(f"PASS: {count} frames plus seam, peak floor error {max(floor_error):.3f} mm, "
          f"loaded sole drift {max(slip):.3f} px, vertical head motion {np.ptp(head):.3f} px")


if __name__ == "__main__":
    main()
