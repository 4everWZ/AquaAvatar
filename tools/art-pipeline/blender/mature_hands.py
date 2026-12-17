"""Study a relaxed, layered standing hand pose on the Mature rig."""

import math

import bpy
from mathutils import Matrix, Vector


def rotate(bone, delta, basis):
    orientation = bone.matrix.to_quaternion()
    bone.rotation_quaternion = (bone.rotation_quaternion @ orientation.inverted() @ delta @ orientation).normalized()
    basis[bone.name] = bone.rotation_quaternion.copy()
    bpy.context.view_layer.update()


def reach(rig, basis, side, wrist, direction, across):
    arm, forearm, hand = [rig.pose.bones[n + "." + side] for n in ("upper_arm", "lower_arm", "hand")]
    wrist = rig.matrix_world.inverted() @ Vector(wrist)
    axis = wrist - arm.head
    a, b, d = arm.length, forearm.length, axis.length
    if not abs(a - b) < d < a + b:
        raise ValueError("Mature wrist target is out of reach")
    axis.normalize()
    hint = arm.vector + Vector((.052 if side == "L" else -.036, -.075, 0))
    pole = (hint - axis * hint.dot(axis)).normalized()
    offset = (a*a + d*d - b*b) / (2*d)
    elbow = arm.head + offset * axis + math.sqrt(a*a - offset*offset) * pole
    rotate(arm, arm.vector.rotation_difference(elbow - arm.head), basis)
    rotate(forearm, forearm.vector.rotation_difference(wrist - forearm.head), basis)
    # Anatomical +X points toward the left fingertips and away from the right.
    x = Vector(direction).normalized() * (1 if side == "L" else -1)
    z = x.cross(Vector(across)).normalized()
    y = z.cross(x)
    desired = Matrix((x, y, z)).transposed() @ hand.bone.matrix_local.to_3x3()
    rotate(hand, desired.to_quaternion() @ hand.matrix.to_quaternion().inverted(), basis)


def cuff(body):
    world = body.matrix_world
    local = world.inverted()
    cloth_slot = body.data.materials.find("Material_upper_body")
    if cloth_slot < 0:
        raise ValueError("Missing Mature sleeve material")
    cloth = {i for p in body.data.polygons if p.material_index == cloth_slot for i in p.vertices}
    for i in cloth:
        vertex = body.data.vertices[i]
        point = world @ vertex.co
        x = abs(point.x)
        if x < .300:
            continue
        t = max(0, min(1, (x - .300) / .185))
        radius = 1 - .40 * t * t * (3 - 2 * t)
        point.y = .035 + (point.y - .035) * radius
        point.z = 1.222 + (point.z - 1.222) * radius
        point.x -= math.copysign(.19 * max(0, x - .486), point.x)
        vertex.co = local @ point
    body.data.update()


def shade_underhand(body):
    """Keep the lower hand separable from the upper hand, even at desktop size."""
    mesh = body.data
    layer = mesh.color_attributes.new(name="Mature hand shadow", type="FLOAT_COLOR", domain="POINT")
    colors = []
    for v in mesh.vertices:
        x, y, _ = body.matrix_world @ v.co
        weight = min(1, max(0, (-x - .539) / .076)) * min(1, max(0, (.091 - y) / .069))
        colors.extend((1 - .12 * weight, 1 - .38 * weight, 1 - .34 * weight, 1))
    layer.data.foreach_set("color", colors)
    tree = mesh.materials["Material_skin_unified"].node_tree
    base = next(n for n in tree.nodes if n.type == "EMISSION").inputs["Color"]
    source = tree.nodes.new("ShaderNodeVertexColor")
    source.layer_name = layer.name
    tint = tree.nodes.new("ShaderNodeMix")
    tint.data_type = "RGBA"
    tint.blend_type = "MULTIPLY"
    tint.inputs[0].default_value = 1
    tree.links.new(base.links[0].from_socket, tint.inputs[6])
    tree.links.new(source.outputs["Color"], tint.inputs[7])
    tree.links.new(tint.outputs[2], base)


def apply_hands(scene, rig, basis):
    """Place the left hand over the right before evaluating the torso motion."""
    bpy.context.view_layer.update()
    cuff(scene.objects["Body"])
    shade_underhand(scene.objects["Body"])
    reach(rig, basis, "L", (.036, -.244, .931), (-.29, -.043, -.95), (.95, -.025, -.28))
    reach(rig, basis, "R", (-.038, -.196, .945), (.225, -.195, -.95), (-.92, .04, -.30))
    for side, sign in (("L", 1), ("R", -1)):
        for finger, angles in {
            "index": (5, 8, 4), "middle": (7, 11, 5), "ring": (9, 14, 6),
            "little": (12, 18, 8), "thumb": (0, 6, 4),
        }.items():
            for joint, angle in zip(("proximal", "intermediate", "distal"), angles):
                name = f"{finger}_{joint}.{side}"
                bone = rig.pose.bones[name]
                rest = bone.bone.matrix_local.to_3x3()
                curl = angle * (1.1 if side == "L" else .74)
                if finger == "thumb" and joint == "proximal":
                    curl = -10 if side == "L" else 7
                spread = {"index": 5, "middle": 1, "ring": -2, "little": -7, "thumb": 3}
                arc = spread[finger] * sign if joint == "proximal" else 0
                if side == "R" and finger != "thumb" and joint == "proximal":
                    arc += 4
                turn = Matrix.Rotation(math.radians(arc), 3, "Z") @ Matrix.Rotation(math.radians(curl * sign), 3, "Y")
                bone.rotation_quaternion = (rest.transposed() @ turn @ rest).to_quaternion()
                basis[name] = bone.rotation_quaternion.copy()
    bpy.context.view_layer.update()
