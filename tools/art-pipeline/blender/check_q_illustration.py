"""Measure gradient-coordinate stability on the same evaluated Q hair vertices.

Run under Blender in background mode with factory settings and autoexec disabled.
"""

from pathlib import Path
import sys

import bpy
import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from compare_q_light import MASTER_BLEND, PoseCtx, apply_clip_frame, configure_fast_cycles, ensure_props  # noqa: E402
from q_illustration import HEIGHT, illustrate  # noqa: E402


def check_gradient():
    if not bpy.app.background:
        raise RuntimeError("Use a separate background process.")
    bpy.ops.wm.open_mainfile(filepath=str(MASTER_BLEND))
    scene = bpy.context.scene
    arm = bpy.data.objects["Prefab rig | 171 ordered original bind matrices"]
    body = bpy.data.objects["Mzkagami | Original full body, with native vertex IDs"]
    arm.animation_data_clear()
    ctx, props = PoseCtx(arm, body), ensure_props(arm)
    lock = "N00_000_Hair_00_HAIR_08"
    indices = sorted({v for poly in body.data.polygons
                      if body.material_slots[poly.material_index].name == lock for v in poly.vertices})
    # Modifiers can add and remove vertices outside this lock.
    tracker = body.data.attributes.new("Q source vertex", "INT", "POINT")
    tracker.data.foreach_set("value", list(range(len(body.data.vertices))))
    configure_fast_cycles(scene)
    illustrate(scene, body)
    tree = bpy.data.materials[lock].node_tree
    (height,) = [n for n in tree.nodes if n.type == "ATTRIBUTE" and n.attribute_name == HEIGHT]
    mapping = height.outputs["Fac"].links[0].to_node
    start = mapping.inputs["From Min"].default_value
    stop = mapping.inputs["From Max"].default_value
    if not indices or mapping.outputs["Result"].links[0].to_node.clamp_result:
        raise ValueError("Missing hair or clipped gradient multiplier")
    samples = []
    for clip, i in (("idle", 4), ("read", 3), ("sit_in", 3), ("walk", 3), ("walk", 9)):
        apply_clip_frame(ctx, props, clip, i)
        bpy.context.view_layer.update()
        obj = body.evaluated_get(bpy.context.evaluated_depsgraph_get())
        attributes = obj.data.attributes
        lookup = {item.value: j for j, item in enumerate(attributes["Q source vertex"].data)}
        heights = np.array([((obj.matrix_world @ obj.data.vertices[j].co).z, attributes[HEIGHT].data[j].value)
                            for j in (lookup[idx] for idx in indices)])
        samples.append(np.clip((heights - start) / (stop - start), 0, 1))
    world, bound = np.ptp(np.asarray(samples), axis=0).max(axis=0)
    print(f"Hair vertices {len(indices)}. Max factor change across poses: world {world:.6f}, bound {bound:.6f}")
    if not world > 0 or not bound <= 1e-6:
        raise ValueError("Hair coordinate unstable or poses did not exercise motion")


if __name__ == "__main__":
    check_gradient()
