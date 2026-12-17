"""Render a private Q 05 detail study from the local Chibi rig without modifying it."""
from pathlib import Path
import json
import math
import sys

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import q_tail_study as q
from q_illustration import mix, ramp

OUT = q.REPO_ROOT / ".local/reviews/chibi-detail-05"
PREFIX = "Q05 "


def camera_at(scene, azimuth):
    a, b = math.radians(azimuth), math.radians(2.4)
    direction = Vector((math.sin(a) * math.cos(b), -math.cos(a) * math.cos(b), math.sin(b)))
    cam = scene.camera
    cam.location = q.CAM_TARGET + 6.3 * direction
    cam.rotation_euler = (-direction).to_track_quat("-Z", "Y").to_euler()
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = q.ORTHO_SCALE
    bpy.context.view_layer.update()


def porcelain():
    mat = bpy.data.materials.new(PREFIX + "ivory silk")
    mat.pass_index = 3
    tree = mat.node_tree
    tree.nodes.clear()
    n = tree.nodes.new("ShaderNodeNewGeometry")
    dot = tree.nodes.new("ShaderNodeVectorMath")
    dot.operation = "DOT_PRODUCT"
    tree.links.new(n.outputs["Normal"], dot.inputs[0])
    dot.inputs[1].default_value = (-0.32, -0.78, 0.52)
    silk = mix(tree, ramp(tree, dot.outputs["Value"], -0.48, 0.88),
               (0.58, 0.58, 0.92), (1.0, 0.984, 1.0))
    emit = tree.nodes.new("ShaderNodeEmission")
    tree.links.new(silk, emit.inputs["Color"])
    out = tree.nodes.new("ShaderNodeOutputMaterial")
    tree.links.new(emit.outputs[0], out.inputs["Surface"])
    return mat


def organza(arm, name, bone, material, rows, columns, point, loop=False):
    stride = columns if loop else columns + 1
    vertices = [point(i / columns, j / rows) for j in range(rows + 1) for i in range(stride)]
    faces = []
    for row in range(rows):
        for i in range(columns):
            k = row * stride + i
            nxt = row * stride + (i + 1) % stride
            faces.append((k, k + stride, nxt + stride, nxt))
    data = bpy.data.meshes.new(PREFIX + name)
    data.from_pydata(vertices, [], faces)
    data.materials.append(material)
    for p in data.polygons:
        p.use_smooth = True
    data.update()
    obj = bpy.data.objects.new(PREFIX + name, data)
    bpy.context.scene.collection.objects.link(obj)
    group = obj.vertex_groups.new(name=bone)
    group.add(list(range(len(vertices))), 1.0, "REPLACE")
    obj.modifiers.new("Bind " + bone, "ARMATURE").object = arm
    solid = obj.modifiers.new("Turned hem", "SOLIDIFY")
    solid.thickness = 0.0013
    solid.offset = 0
    return obj


def flounces(arm):
    ivory = porcelain()
    for side, sign, ear_id in (("R", 1, "01"), ("L", -1, "02")):
        def fan(u, v):
            t = u if sign > 0 else 1 - u
            petal = math.cos(math.tau * t * 4.5)
            x = 0.176 + 0.110 * t - (1 - v) * (0.015 + t * 0.012)
            top = 0.820 - 0.035 * t
            edge = 0.757 + 0.021 * t ** 2 + 0.0038 * petal
            depth = 0.002 + 0.044 * t + 0.012 * (1 - v) - 0.036 * v - 0.004 * v * petal
            return (x * sign, depth, top + (edge - top) * v)

        organza(arm, side + " fluted inner ear", "J_Opt_" + side + "_CatEar2_" + ear_id,
                ivory, 8, 90, fan)

        def cuff(u, v):
            angle = math.tau * u
            ripple = math.cos(angle * 10)
            radius = 0.036 + 0.005 * math.sin(math.pi * v) + 0.002 * ripple
            return (sign * 0.054 + math.cos(angle) * radius, 0.010 + math.sin(angle) * radius,
                    0.127 - 0.030 * v + 0.0028 * ripple * (2 * v - 1))

        organza(arm, side + " gathered ankle band", "J_Bip_" + side + "_LowerLeg",
                ivory, 8, 144, cuff, loop=True)
        for obj in bpy.data.objects:
            if obj.name.startswith("Q front | warm gold shoe bow " + side):
                for vert in obj.data.vertices:
                    vert.co.x += sign * 0.0015
                    vert.co.y = (vert.co.y + 0.023) * 1.18 - 0.023
                    vert.co.z = (vert.co.z - 0.049) * 1.26 + 0.049
                obj.data.update()


def locks(body):
    """Keep the base head and every facial shape unchanged. Sculpt only existing hair vertices."""
    mesh = body.data
    pts = q.positions(mesh)
    x, y, z = pts.T
    indices = {i for i, slot in enumerate(body.material_slots)
               if slot.name.endswith(("HAIR_08", "HAIR_09", "HAIR_06"))}
    selected = {i for f in mesh.polygons if f.material_index in indices for i in f.vertices}
    fuller = body.shape_key_add(name=PREFIX + "curl and volume", from_mix=False)
    for i in selected:
        point = fuller.data[i].co
        if z[i] >= 1.035 and abs(x[i]) < 0.10:
            point.x *= 1.43
            point.z += max(0, point.z - 1.04) * 0.095
        elif 0.39 < z[i] < 0.86:
            side = min(1.0, abs(x[i]) / 0.15)
            roll = math.sin(math.pi * (z[i] - 0.39) / 0.47) ** 2
            point.x *= 1 + side * (0.24 * roll + 0.07 * max(0, (0.8 - z[i]) / 0.4))
            point.y -= 0.032 * side * roll
    fuller.value = 1
    wave = np.arctan2(x, 0.028 - y)
    edge = np.clip((0.79 - z) / 0.32, 0, 1) ** 1.5
    band = np.exp(-((z - 0.959 - 0.012 * np.cos(wave * 5)) / 0.017) ** 2)
    gleam = band * (0.58 + 0.27 * np.cos(35 * wave) + 0.15 * np.cos(55 * wave))
    strokes = np.square(np.cos(23 * wave + 6 * z))
    attr = mesh.color_attributes.new(PREFIX + "painted locks", "FLOAT_COLOR", "POINT")
    colors = np.stack([edge, gleam, strokes * edge, np.ones_like(z)], axis=1)
    attr.data.foreach_set("color", colors.astype(np.float32).ravel())
    for slot in body.material_slots:
        if not slot.name.endswith(("HAIR_01", "HAIR_02", "HAIR_06", "HAIR_07", "HAIR_08", "HAIR_09")):
            continue
        tree = slot.material.node_tree
        emit = next((n for n in tree.nodes if n.type == "EMISSION"), None)
        if not emit or not emit.inputs["Color"].links:
            continue
        source = tree.nodes.new("ShaderNodeVertexColor")
        source.layer_name = attr.name
        channels = tree.nodes.new("ShaderNodeSeparateColor")
        tree.links.new(source.outputs["Color"], channels.inputs["Color"])
        color = emit.inputs["Color"].links[0].from_socket
        color = mix(tree, channels.outputs[0], color, (0.003, 0.165, 0.82), "SCREEN")
        color = mix(tree, channels.outputs[2], color, (0.015, 0.09, 0.24), "SCREEN")
        color = mix(tree, channels.outputs[1], color, (0.055, 0.155, 0.48), "SCREEN")
        tree.links.new(color, emit.inputs["Color"])


def tailoring(body):
    """Leave fingers and skeleton intact. Pull only the sleeve fabric back to the wrist."""
    mesh = body.data
    cuff = body.shape_key_add(name=PREFIX + "sleeve ease", from_mix=False)
    series = {i for i, slot in enumerate(body.material_slots)
              if slot.name.endswith(("Onepiece_00_CLOTH_04", "Onepiece_00_CLOTH_03"))}
    for index in {i for face in mesh.polygons if face.material_index in series for i in face.vertices}:
        point = cuff.data[index].co
        amount = min(1, max(0, (abs(point.x) - 0.29) / 0.078))
        point.x -= math.copysign(0.023 * amount, point.x)
    cuff.value = 1
    for obj in bpy.data.objects:
        if obj.type != "MESH" or obj.hide_render:
            continue
        if obj.name.startswith("Q front |") and ("wrist" in obj.name or "cuff" in obj.name):
            for v in obj.data.vertices:
                v.co.x -= math.copysign(0.023, v.co.x)
            obj.data.update()
        if obj.name.startswith(("Ruffled gathered petticoat tier", "Rounded ruffle piping")):
            for v in obj.data.vertices:
                amount = min(1, max(0, (0.31 - v.co.z) / 0.094))
                v.co.z += 0.012 * amount
                v.co.x *= 1 - 0.038 * amount
            obj.data.update()

    # A rest-space fabric tint keeps the legs distinct from pale lavender stockings.
    z = q.positions(mesh)[:, 2]
    mask = np.clip((0.33 - z) / 0.1, 0.0, 1.0) * np.clip((z - 0.11) / 0.03, 0.0, 1.0)
    tint = mesh.attributes.new(PREFIX + "stocking tint", "FLOAT", "POINT")
    tint.data.foreach_set("value", np.asarray(mask, dtype=np.float32))
    for slot in body.material_slots:
        if not slot.name.endswith(("Onepiece_00_CLOTH_01", "Body_00_SKIN", "Face_00_SKIN")):
            continue
        tree = slot.material.node_tree
        emit = next((n for n in tree.nodes if n.type == "EMISSION"), None)
        if not emit or not emit.inputs["Color"].links:
            continue
        sample = tree.nodes.new("ShaderNodeAttribute")
        sample.attribute_name = tint.name
        color = emit.inputs["Color"].links[0].from_socket
        color = mix(tree, sample.outputs["Fac"], color, (0.68, 0.195, 0.061), "SCREEN")
        if slot.name.endswith("SKIN"):
            color = mix(tree, 1, color, (0.18, 0.036, 0.004), "SCREEN")
        tree.links.new(color, emit.inputs["Color"])


def verify_saved(rest, posed, frame):
    """Reopen the derivative to check the actual saved state and attachments."""
    bpy.ops.wm.open_mainfile(filepath=str(OUT / "aqua-q05-study.blend"))
    missing = [i.name for i in bpy.data.images if i.source == "FILE" and i.filepath
               and not i.packed_file and not Path(bpy.path.abspath(i.filepath)).is_file()]
    if missing:
        raise ValueError(f"Missing images: {missing}")
    arm = bpy.data.objects["Prefab rig | 171 ordered original bind matrices"]
    body = bpy.data.objects["Mzkagami | Original full body, with native vertex IDs"]
    for name in ("sleeve ease", "curl and volume"):
        if body.data.shape_keys.key_blocks[PREFIX + name].value != 1:
            raise ValueError(f"Inactive shape: {name}")
    extras = [o for o in bpy.data.objects if o.type == "MESH" and o.name.startswith(PREFIX)]
    if len(extras) != 4:
        raise ValueError("Expected two ear linings and two ankle bands")
    for obj in extras:
        if (obj.vertex_groups[0].name not in arm.pose.bones or obj.modifiers[0].object != arm
                or obj.modifiers[1].thickness <= 0):
            raise ValueError(f"Lost mesh binding or thickness: {obj.name}")
    camera = bpy.context.scene.camera
    tail = bpy.data.objects["Aqua Q reference caudal skin"]
    surface = q.Surface(tail, bpy.context.evaluated_depsgraph_get())
    report = q.check_fork(posed, q.positions(tail.data), surface.triangles[surface.slots == 0],
                          q.design_features(rest), camera, rest)
    print("Saved fork", report)
    # The locomotion anchors are specified for the original horizontal projection.
    q.point_camera(camera, q.clip_angle(q.CLIPS_SPEC["walk"]), tuple(q.CAM_TARGET), q.ORTHO_SCALE)
    bpy.context.view_layer.update()
    sample = q.walk_sample(arm, camera, frame / q.N)
    _, floor, _ = q.verify_frame(q.PoseCtx(arm, body), camera, sample, frame, {})
    print(f"Saved study contacts: {list(sample['contacts'])}, floor error {floor:.4f} mm")


def walk(scene, ctx, body, arm, tail, props, caches, shadow):
    """Render one turn without replacing the stills or opening the study copy."""
    camera = scene.camera
    rest = q.positions(tail.data)
    ids = q.design_features(rest)
    ink = next(m for m in tail.modifiers if m.type == "SOLIDIFY")
    deform = next(m for m in tail.modifiers if m.type == "ARMATURE")
    tailoring(body)
    locks(body)
    flounces(arm)
    reports = []
    anchors = {}
    for i in range(q.N + 1):
        deform.show_viewport = deform.show_render = True
        q.put(tail.data, rest)
        q.apply_clip_frame(ctx, props, "walk", i)
        for name in ("sleeve ease", "curl and volume"):
            body.data.shape_keys.key_blocks[PREFIX + name].value = 1
        q.set_shadow_visible(shadow, "walk", i)
        q.set_visibility_mode(body, caches, None, None, True)
        q.point_camera(camera, q.clip_angle(q.CLIPS_SPEC["walk"]), tuple(q.CAM_TARGET), q.ORTHO_SCALE)
        ink.show_viewport = False
        bpy.context.view_layer.update()
        sample = q.walk_sample(arm, camera, i / q.N)
        posed = q.positions(tail.evaluated_get(bpy.context.evaluated_depsgraph_get()).data)
        updated = q.glide(q.narrow_tip(posed, rest), math.tau * q.walk_phases(i / q.N)["L"])
        ink.show_viewport = True
        deform.show_viewport = deform.show_render = False
        q.put(tail.data, updated)
        anchors, floor, _ = q.verify_frame(ctx, camera, sample, i, anchors)
        camera_at(scene, 52)
        surface = q.Surface(tail, bpy.context.evaluated_depsgraph_get())
        report = q.check_fork(posed, updated, surface.triangles[surface.slots == 0], ids, camera, rest)
        contacts = {}
        for side in sample["contacts"]:
            bone = arm.pose.bones["J_Bip_" + side + "_Foot"]
            marker = arm.matrix_world @ bone.head.lerp(bone.tail, 0.36)
            marker.z = 0
            u, v = q.screen(camera, np.array([marker]))[0]
            contacts[side] = [float(u - sample["travel"] * q.DESIGN_SIZE), float(v)]
        tips = [surface.points[surface.weighted_to("Q fluke." + side)] for side in ("L", "R")]
        floor = max(float(floor), *(abs(float(points[:, 2].min())) * 1000 for points in tips))
        report.update(index=i, contact_mm=floor, projected_foot=contacts)
        reports.append(report)
        print("CHECK", i, round(floor, 4), round(report["tip_depth_px"], 3), flush=True)
        if i == 0:
            first = updated.copy()
        if i == q.N:
            if not np.allclose(first, updated, atol=1e-5):
                raise ValueError("Tail does not close")
        else:
            q.render_file(scene, OUT / "walk-source" / f"{i:02d}.png")
    scene.render.use_persistent_data = False
    (OUT / "walk-geometry.json").write_text(json.dumps(reports, indent=2), encoding="utf-8")


def main():
    if not bpy.app.background:
        raise RuntimeError("Separate background Blender required")
    master = q.REPO_ROOT / ".local/sprite-build/q/aqua_q_master.blend"
    bpy.ops.wm.open_mainfile(filepath=str(master))
    arm = bpy.data.objects["Prefab rig | 171 ordered original bind matrices"]
    body = bpy.data.objects["Mzkagami | Original full body, with native vertex IDs"]
    tail = bpy.data.objects["Aqua Q reference caudal skin"]
    arm.animation_data_clear()
    ctx = q.PoseCtx(arm, body)
    scene = bpy.context.scene
    props = q.ensure_props(arm)
    shadow = q.ensure_shadow_plane()
    shadow.scale = (1.6, 1.6, 1)
    for node in shadow.active_material.node_tree.nodes:
        if node.type == "MAP_RANGE" and node.inputs["From Max"].default_value == 0.5:
            node.inputs["From Min"].default_value = 0.62
            node.inputs["From Max"].default_value = 0.84
        elif node.type == "MAP_RANGE" and abs(node.inputs["From Min"].default_value - 0.18) < 0.0001:
            node.inputs["From Min"].default_value = 0.59
            node.inputs["From Max"].default_value = 1.0
    q.configure_fast_cycles(scene)
    q.setup_inner_lineart_compositor(scene)
    q.illustrate(scene, body, production=True)
    q.belly_color(tail)
    scene.render.use_persistent_data = True
    caches = q.make_mat_caches(body)
    if "--walk" in sys.argv:
        walk(scene, ctx, body, arm, tail, props, caches, shadow)
        return
    i = 22
    q.apply_clip_frame(ctx, props, "walk", i)
    q.set_shadow_visible(shadow, "walk", i)
    q.set_visibility_mode(body, caches, None, None, True)
    ink = next(m for m in tail.modifiers if m.type == "SOLIDIFY")
    ink.show_viewport = False
    bpy.context.view_layer.update()
    rest = q.positions(tail.data)
    posed = q.positions(tail.evaluated_get(bpy.context.evaluated_depsgraph_get()).data)
    if "--verify-only" in sys.argv:
        verify_saved(rest, posed, i)
        return
    updated = q.glide(q.narrow_tip(posed, rest), math.tau * q.walk_phases(i / q.N)["L"])
    ink.show_viewport = True
    deform = next(m for m in tail.modifiers if m.type == "ARMATURE")
    deform.show_viewport = deform.show_render = False
    q.put(tail.data, updated)
    OUT.mkdir(exist_ok=True, parents=True)
    for version in ("before", "after"):
        if version == "after":
            tailoring(body)
            locks(body)
            flounces(arm)
        for name, azimuth in (("angle", 52), ("front", 0)):
            camera_at(scene, azimuth)
            q.render_file(scene, OUT / version / (name + ".png"))
    scene.render.use_persistent_data = False
    camera_at(scene, 52)
    bpy.context.preferences.filepaths.save_version = 1
    bpy.ops.wm.save_as_mainfile(filepath=str(OUT / "aqua-q05-study.blend"), copy=True)
    verify_saved(rest, posed, i)


if __name__ == "__main__":
    main()
