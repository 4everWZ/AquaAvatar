"""Check Q reading contacts in Blender's background process, without saving the master.

From the repository root run:
blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P tools/art-pipeline/blender/check_q_reading.py
"""

from __future__ import annotations

import sys
from functools import cached_property
from pathlib import Path

import bpy
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).resolve().parent))
from q_actions import CLIPS_SPEC, REPO_ROOT, PoseCtx, apply_clip_frame, ensure_props  # noqa: E402
from q_reading import _leaf, make_stand, REST_BOOK, STAND  # noqa: E402

# Local regression tolerances for the evaluated Q model, in millimetres.
FLOOR_TOLERANCE = 0.1
MAX_GRIP_GAP = 2.0
SKIRTS = (
    "Pleated navy overskirt • rear caudal opening",
    "Ruffled gathered petticoat tier 1",
    "Ruffled gathered petticoat tier 2",
)


class Surface:
    """Use the same evaluated world coordinates for skinned meshes and beveled props."""

    def __init__(self, obj, deps):
        self.obj = obj.evaluated_get(deps)
        mesh = self.obj.data
        if self.obj.hide_render or not mesh.loop_triangles:
            raise ValueError(f"Missing visible geometry for {obj.name}")
        points = np.empty((len(mesh.vertices), 3), dtype=np.float32)
        mesh.vertices.foreach_get("co", points.ravel())
        world = np.asarray(self.obj.matrix_world)
        self.points = points @ world[:3, :3].T + world[:3, 3]
        self.triangles = np.empty((len(mesh.loop_triangles), 3), dtype=np.int32)
        mesh.loop_triangles.foreach_get("vertices", self.triangles.ravel())
        self.slots = np.empty(len(mesh.loop_triangles), dtype=np.int32)
        mesh.loop_triangles.foreach_get("material_index", self.slots)

    def faces(self, material):
        slots = [i for i, slot in enumerate(self.obj.material_slots) if material in slot.name]
        return self.triangles[np.isin(self.slots, slots)]

    @cached_property
    def groups(self):
        # Separate the two limbs by skin weights, even if a shoe crosses the centreline.
        def primary(v):
            return max(v.groups, key=lambda g: g.weight).group if v.groups else -1
        return np.fromiter((primary(v) for v in self.obj.data.vertices), dtype=np.int32)

    def weighted_to(self, *bones):
        return np.isin(self.groups, [self.obj.vertex_groups[name].index for name in bones])

    def tree(self, faces=None):
        if faces is None:
            faces = self.triangles
        if not len(faces):
            raise ValueError(f"Missing collision surface in {self.obj.name}")
        ids, indices = np.unique(faces.ravel(), return_inverse=True)
        return BVHTree.FromPolygons(self.points[ids].tolist(), indices.reshape(-1, 3).tolist(), all_triangles=True)

    def physical_tree(self):
        # The inverted hull draws an outline, not an extra collision surface.
        return self.tree(self.triangles[self.slots == 0])


def check_separation(a, b, label):
    hits = a.overlap(b)
    if hits:
        raise ValueError(f"{label}: {len(hits)} intersecting triangle pairs")


def check_grip(body, book, book_tree, side):
    sign = -1 if side == "L" else 1
    local = (book.obj.matrix_world @ _leaf(sign)).inverted()
    # The 104 x 134 mm cover straddles the Z=0 plane of its own leaf.
    # Ignore the hinge. Only vertices projected onto the corresponding leaf count.
    for part, direction in (("Thumb3", 1), ("Hand", -1)):
        points = body.points[body.weighted_to(f"J_Bip_{side}_{part}")]
        projected = [(point, local @ Vector(point)) for point in points]
        inside = [(p, q.z) for p, q in projected if 0.005 < sign * q.x < 0.104 and abs(q.y) < 0.067]
        if not inside or any(z * direction <= 0 for _, z in inside):
            raise ValueError(f"{side} {part} is off its side of the book")
        if part == "Hand":
            gap = 1000 * min(book_tree.find_nearest(Vector(p))[3] for p, _ in inside)
            if gap > MAX_GRIP_GAP:
                raise ValueError(f"{side} palm is {gap:.3f} mm from the cover")
    return gap


def check_frame(ctx, props, clip, index, stand_trees):
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    body = Surface(ctx.mzk, deps)
    book = Surface(props["book"], deps) if clip != "idle" else None
    tail = Surface(bpy.data.objects["Aqua Q reference caudal skin"], deps)
    book_tree, tail_tree = book.tree() if book else None, tail.physical_tree()
    body_tree = body.tree()
    if book:
        check_separation(body_tree, book_tree, "body/book")
        for stand in stand_trees:
            check_separation(body_tree, stand, "body/lectern")
            check_separation(book_tree, stand, "book/lectern")
    skin, shoes = body.faces("Body_00_SKIN"), body.faces("Shoes_01_CLOTH")
    check_separation(tail_tree, body.tree(skin), "tail/skin")
    check_separation(tail_tree, body.tree(shoes), "tail/shoes")
    for name in SKIRTS:
        cloth = Surface(bpy.data.objects[name], deps).physical_tree()
        check_separation(tail_tree, cloth, "tail/" + name)
        if book:
            check_separation(book_tree, cloth, "book/" + name)

    legs, feet, gaps, floor = [], [], [], []
    for side in ("L", "R"):
        if clip in ("read_in", "read"):
            gaps.append(check_grip(body, book, book_tree, side))
        elif book:
            hand = body.points[body.weighted_to(f"J_Bip_{side}_Hand")]
            distance = 1000 * min(book_tree.find_nearest(Vector(p))[3] for p in hand)
            if side == "L" and (clip == "read_out" or index <= 10):
                if distance > MAX_GRIP_GAP:
                    raise ValueError(f"Lost cover contact before deposit at {distance:.3f} mm")
                gaps.append(distance)
            elif clip == "put_book" and index >= 12 and distance < 10:
                raise ValueError(f"{side} palm did not withdraw from the deposited book")
        bones = ("UpperLeg", "LowerLeg", "Foot", "ToeBase")
        limb = body.weighted_to(*(f"J_Bip_{side}_{bone}" for bone in bones))
        leg = skin[limb[skin].all(axis=1)]
        shoe = shoes[limb[shoes].all(axis=1)]
        legs.append(body.tree(leg))
        feet.append(body.tree(shoe))
        # The outer ink contributes to the lowest visible point of each fluke.
        for name, z in (("shoe", body.points[shoe, 2]), ("fluke", tail.points[tail.weighted_to("Q fluke." + side), 2])):
            height = float(1000 * z.min())
            if name == "shoe" and clip == "put_book":
                start = 15 if side == "R" else 21
                if start < index < start + 6:
                    height -= 24 * np.sin(np.pi * (index - start) / 6) ** 2
            if abs(height) > FLOOR_TOLERANCE:
                raise ValueError(f"{side} {name} is at {height:.3f} mm relative to the floor")
            floor.append(abs(height))
    check_separation(*feet, "left/right shoes")
    check_separation(*legs, "left/right legs")
    check_separation(legs[0], feet[1], "left leg/right shoe")
    check_separation(legs[1], feet[0], "right leg/left shoe")
    if clip == "put_book" and index >= 10:
        if not np.allclose(book.obj.matrix_world, REST_BOOK, atol=1e-6):
            raise ValueError("Book moved after reaching the tray")
        # The bottom edge lands on the tray at local Y=0.00003 m.
        local = np.asarray(STAND.inverted())
        points = book.points @ local[:3, :3].T + local[:3, 3]
        gap = (0.00003 - points[:, 1].max()) * 1000
        if abs(gap) > FLOOR_TOLERANCE or abs(points[:, 0].mean()) > 0.01:
            raise ValueError(f"Book missed its support. Tray gap {gap:.3f} mm")
    return gaps, floor


def main():
    if not bpy.app.background:
        raise RuntimeError("Run this check in a separate background Blender process.")
    master = REPO_ROOT / ".local" / "sprite-build" / "q" / "aqua_q_master.blend"
    bpy.ops.wm.open_mainfile(filepath=str(master))
    arm = bpy.data.objects["Prefab rig | 171 ordered original bind matrices"]
    mesh = bpy.data.objects["Mzkagami | Original full body, with native vertex IDs"]
    arm.animation_data_clear()
    ctx, props = PoseCtx(arm, mesh), ensure_props(arm)
    stand_parts = make_stand()
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    stands = [Surface(part, deps).tree() for part in stand_parts]
    for clip in ("idle", "read_in", "read", "read_out", "put_book"):
        count = CLIPS_SPEC[clip]["frames"]
        gaps, floor = [], []
        planted = {}
        for index in range(count):
            try:
                apply_clip_frame(ctx, props, clip, index)
                distances, heights = check_frame(ctx, props, clip, index, stands)
                if clip == "put_book" and index >= 15:
                    for side in ("L", "R"):
                        if (side == "L" and index <= 21) or (side == "R" and index >= 21):
                            shoe = np.asarray(ctx.p_bones[f"J_Bip_{side}_Foot"].matrix)
                            if not np.allclose(shoe, planted.setdefault(side, shoe.copy()), atol=1e-5):
                                raise ValueError(f"Support foot {side} slid during the pivot")
            except Exception as error:
                raise RuntimeError(f"{clip}[{index}]: {error}") from error
            gaps.extend(distances)
            floor.extend(heights)
        grip = f"palm gap {min(gaps):.3f}–{max(gaps):.3f} mm, " if gaps else ""
        print(f"{clip}: {count} frames, zero intersections, {grip}maximum floor error {max(floor):.3f} mm",
              flush=True)


if __name__ == "__main__":
    main()
