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
from q_reading import _leaf  # noqa: E402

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


def check_frame(ctx, props):
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    body = Surface(ctx.mzk, deps)
    book = Surface(props["book"], deps)
    tail = Surface(bpy.data.objects["Aqua Q reference caudal skin"], deps)
    book_tree, tail_tree = book.tree(), tail.physical_tree()
    check_separation(body.tree(), book_tree, "body/book")
    skin, shoes = body.faces("Body_00_SKIN"), body.faces("Shoes_01_CLOTH")
    check_separation(tail_tree, body.tree(skin), "tail/skin")
    check_separation(tail_tree, body.tree(shoes), "tail/shoes")
    for name in SKIRTS:
        cloth = Surface(bpy.data.objects[name], deps).physical_tree()
        check_separation(tail_tree, cloth, "tail/" + name)
        check_separation(book_tree, cloth, "book/" + name)

    legs, feet, gaps, floor = [], [], [], []
    for side in ("L", "R"):
        gaps.append(check_grip(body, book, book_tree, side))
        bones = ("UpperLeg", "LowerLeg", "Foot", "ToeBase")
        limb = body.weighted_to(*(f"J_Bip_{side}_{bone}" for bone in bones))
        leg = skin[limb[skin].all(axis=1)]
        shoe = shoes[limb[shoes].all(axis=1)]
        legs.append(body.tree(leg))
        feet.append(body.tree(shoe))
        # The outer ink contributes to the lowest visible point of each fluke.
        for name, z in (("shoe", body.points[shoe, 2]), ("fluke", tail.points[tail.weighted_to("Q fluke." + side), 2])):
            height = float(1000 * z.min())
            if abs(height) > FLOOR_TOLERANCE:
                raise ValueError(f"{side} {name} is at {height:.3f} mm relative to the floor")
            floor.append(abs(height))
    check_separation(*feet, "left/right shoes")
    check_separation(*legs, "left/right legs")
    check_separation(legs[0], feet[1], "left leg/right shoe")
    check_separation(legs[1], feet[0], "right leg/left shoe")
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
    for clip in ("read_in", "read", "read_out"):
        count = CLIPS_SPEC[clip]["frames"]
        gaps, floor = [], []
        for index in range(count):
            try:
                apply_clip_frame(ctx, props, clip, index)
                distances, heights = check_frame(ctx, props)
            except Exception as error:
                raise RuntimeError(f"{clip}[{index}]: {error}") from error
            gaps.extend(distances)
            floor.extend(heights)
        print(f"{clip}: {count} frames, zero intersections, palm gap {min(gaps):.3f}–{max(gaps):.3f} mm, "
              f"maximum floor error {max(floor):.3f} mm")


if __name__ == "__main__":
    main()
