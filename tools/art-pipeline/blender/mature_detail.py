"""Illustration-matched Mature detailing. Run only on the private master in background."""
import argparse
import math
from pathlib import Path
import sys

import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
sys.path.insert(0, str(HERE))
from mature_tail_study import setup, grounded_pose, camera, key_pose, contact_plane, END
from mature_look import smooth
from q_illustration import mix, ramp

OUT = ROOT / ".local/reviews/mature-detail-05"
TAU = math.tau


def ornament(rig, bone, name, origin, front, radius, stone=False):
    """Model the gilt bezel, then the convex jewel or the dark inset of a buckle."""
    normal = Vector(front).normalized()
    right = Vector((0, 0, 1)).cross(normal).normalized()
    up = normal.cross(right)
    vertices, paint, faces = [], [], []
    count = 64
    profile = [(1.02, -.30), (1.03, -.08), (1, .04), (.94, .125), (.85, .12), (.80, .045)]
    for i, (r, depth) in enumerate(profile):
        for j in range(count):
            a = j * TAU / count
            x, y = r * math.cos(a), r * math.sin(a)
            shine = (.5 + .5 * math.cos(2*a - 3.8 + i*.43))**5
            strength = (.17, .31, .52, .92, .69, .24)[i]
            rgb = ((.70+.34*shine)*strength, (.27+.52*shine)*strength, (.045+.43*shine)*strength)
            vertices.append(Vector(origin) + (right*x + up*y + normal*depth)*radius)
            paint.append(rgb)
            if i:
                k = i * count + j
                adj = i * count + (j + 1) % count
                faces.append((k-count, adj-count, adj, k))

    start = len(vertices)
    rings = 16
    for i in range(rings):
        r = .811 * (1 - i/rings)
        for j in range(count):
            a = j * TAU / count
            x, y = r * math.cos(a), r * math.sin(a)
            depth = .037 + (.34 if stone else .025) * (1 - r*r/.66)
            gleam = math.exp(-((x+.23)**2+(y-.32)**2)/.026)
            gleam += .74 * math.exp(-((x-.37)**2+(y-.21)**2)/.012)
            gleam += .38 * math.exp(-((x+.22)**2+(y+.59)**2)/.045)
            glow = smooth((.28 - y) / .96)
            rgb = (.016+.038*glow, .074+.62*glow, .40+.56*glow)
            if not stone:
                rgb = (.020, .025, .103)
                gleam *= .28
            vertices.append(Vector(origin) + (right*x + up*y + normal*depth)*radius)
            paint.append(tuple(v + (1-v)*gleam for v in rgb))
            if i:
                k = start + i * count + j
                adj = start + i * count + (j + 1) % count
                faces.append((k-count, adj-count, adj, k))
    faces.append(tuple(range(len(vertices) - count, len(vertices))))
    mesh = bpy.data.meshes.new(name)
    mesh.from_pydata(vertices, [], faces)
    mesh.update()
    mesh.polygons.foreach_set("use_smooth", [True]*len(faces))
    color = mesh.color_attributes.new(name="Enamel", type="FLOAT_COLOR", domain="POINT")
    color.data.foreach_set("color", [v for rgb in paint for v in (*rgb, 1)])
    material = bpy.data.materials.get("05 | Gilt edge")
    if not material:
        material = bpy.data.materials.new("05 | Gilt edge")
        material.use_nodes = True
        tree = material.node_tree
        tree.nodes.clear()
        shade = tree.nodes.new("ShaderNodeVertexColor")
        shade.layer_name = color.name
        light = tree.nodes.new("ShaderNodeEmission")
        out = tree.nodes.new("ShaderNodeOutputMaterial")
        tree.links.new(shade.outputs["Color"], light.inputs["Color"])
        tree.links.new(light.outputs[0], out.inputs["Surface"])
        material.pass_index = 4
    mesh.materials.append(material)
    obj = bpy.data.objects.new(name, mesh)
    rig.users_collection[0].objects.link(obj)
    obj.parent = rig
    obj.parent_type = "BONE"
    obj.parent_bone = bone
    bpy.context.view_layer.update()
    obj.matrix_parent_inverse = obj.matrix_world.inverted()


def hair_silhouette(scene):
    """Lengthen the outer curls. Keep the fringe, face, collar and centre back fixed."""
    for obj in scene.objects:
        if not obj.name.startswith("Spring_") or obj.name[7:9] not in {
            "01", "02", "03", "04", "08", "09", "46", "52", "56", "58",
        }:
            continue
        inv = obj.matrix_world.to_3x3().inverted()
        for v in obj.data.vertices:
            x, y, z = obj.matrix_world @ v.co
            weight = smooth((1.38-z)/.405) * smooth((abs(x)-.11)/.084)
            fall = .044 * weight
            side = (.014 + .004 * math.sin(47*z + abs(x)*6)) * weight
            v.co += inv @ Vector((math.copysign(side, x), .004*weight, -fall))
        obj.data.update()
    # Cool the luminous cyan ends towards the sheet's periwinkle.
    tree = bpy.data.materials["Material_hair"].node_tree
    socket = next(node for node in tree.nodes if node.type == "EMISSION").inputs["Color"]
    rgb = mix(tree, 1, socket.links[0].from_socket, (.94, .84, 1.05), "MULTIPLY")
    tree.links.new(rgb, socket)


def wardrobe(scene):
    # Paint the folds and satin flecks in the rest pose. They travel with
    # the ribbon vertices when the head turns.
    for obj in scene.objects:
        if not obj.name.startswith("M cerulean") or not obj.name.endswith("folded loop"):
            continue
        mesh = obj.data
        mask = mesh.color_attributes.new(name="Ribbon light", type="FLOAT_COLOR", domain="POINT")
        for v in mesh.vertices:
            x, y, z = obj.matrix_world @ v.co
            u = abs(abs(x)-.123) / .029
            h = (z - 1.474 - .004*u) / .015
            fold = math.exp(-((h+.06)/.16)**2 - ((u-.33)/.41)**2)
            shine = math.exp(-((h-.57)/.175)**2 - ((u-.68)/.19)**2)
            mask.data[v.index].color = (fold, shine, 0, 1)
    for mat in bpy.data.materials:
        if not mat.name.startswith(("Aqua | Cerulean", "Aqua | Fold shadow", "Aqua | Satin cut-edge")):
            continue
        tree = mat.node_tree
        socket = next(node for node in tree.nodes if node.type == "EMISSION").inputs["Color"]
        mask = tree.nodes.new("ShaderNodeVertexColor")
        mask.layer_name = "Ribbon light"
        separate = tree.nodes.new("ShaderNodeSeparateColor")
        tree.links.new(mask.outputs[0], separate.inputs[0])
        rgb = mix(tree, separate.outputs[0], socket.links[0].from_socket, (.09, .27, .65), "MULTIPLY")
        rgb = mix(tree, separate.outputs[1], rgb, (.63, .93, 1.), "SCREEN")
        tree.links.new(rgb, socket)
    for name in ("Material_lower_body", "Material_upper_body", "Aqua mature | skin below knee"):
        tree = bpy.data.materials[name].node_tree
        socket = next(node for node in tree.nodes if node.type == "EMISSION").inputs["Color"]
        src = socket.links[0].from_socket
        split = tree.nodes.new("ShaderNodeSeparateColor")
        tree.links.new(src, split.inputs[0])
        # Preserve the ink in the darks and lift the warm embroidery and lace.
        light = ramp(tree, split.outputs[0], .09, .52, 0, 1)
        blue = mix(tree, 1, src, (1.05, 1.15, 1.30), "MULTIPLY")
        ivory = mix(tree, 1, src, (1.11, 1.03, 1.015), "MULTIPLY")
        tree.links.new(mix(tree, light, blue, ivory), socket)


def detail(scene, rig, basis, hands=True):
    if hands:
        from mature_hands import apply_hands
        apply_hands(scene, rig, basis)
    hair_silhouette(scene)
    wardrobe(scene)
    ornament(rig, "chest", "05 | Sea glass", (.00035, -.047, 1.3205),
             (0, -1, .37), .0146, stone=True)
    ornament(rig, "foot.L", "05 | Buckle L", (.094, -.085, .0725),
             (.89, -.54, .27), .0142)
    ornament(rig, "foot.R", "05 | Buckle R", (-.121, .008, .073),
             (-.89, -.54, .27), .0142)


def shot(scene, camera_obj, azimuth, focus, span, width, height, path):
    a = math.radians(azimuth)
    target = Vector(focus)
    camera_obj.location = target + Vector((4*math.sin(a), -4*math.cos(a), .10))
    camera_obj.rotation_euler = (target-camera_obj.location).to_track_quat("-Z", "Y").to_euler()
    camera_obj.data.lens = 24*(target-camera_obj.location).length/span
    scene.render.resolution_x = width
    scene.render.resolution_y = height
    scene.render.filepath = str(path)
    bpy.ops.render.render(write_still=True)


def main():
    if not bpy.app.background:
        raise RuntimeError("Use a background Blender process")
    p = argparse.ArgumentParser()
    p.add_argument("--prior", action="store_true")
    p.add_argument("--save", action="store_true", help="Bake and render the complete turn")
    p.add_argument("--draft", action="store_true")
    args = p.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    if args.save and (args.prior or args.draft):
        p.error("Bake the revised model at full quality")
    scene = bpy.context.scene
    rig, tail, face, basis = setup(scene, True, 800, 16 if args.draft else 40, gpu=True)
    contact_plane()
    if not args.prior:
        detail(scene, rig, basis)
    cam = camera(scene, 0)
    out = OUT / ("prior" if args.prior else "study")
    out.mkdir(parents=True, exist_ok=True)
    scale = 1 if args.draft else 2
    for name, angle, focus, span, w, h in [
        ("front", 0, (0, .02, .831), 1.86, 514, 864),
        ("portrait", 0, (0, 0, 1.423), .475, 540, 540),
        ("cuffs", 6, (0, -.18, .895), .37, 512, 448),
        ("steps", 46, (0, -.035, .096), .28, 560, 340),
        ("angle", 32, (.042, .04, .831), 1.86, 514, 864),
        ("rear", 180, (0, .08, .831), 1.86, 514, 864),
    ]:
        grounded_pose(rig, tail, face, 1, basis)
        shot(scene, cam, angle, focus, span, w*scale, h*scale, out / (name+".png"))
    if args.save:
        cam = camera(scene, 32)
        scene.render.resolution_x = 832
        scene.render.resolution_y = 1248
        for f in range(1, END+1):
            scene.frame_set(f)
            grounded_pose(rig, tail, face, f, basis)
            key_pose(rig, face, f)
            scene.render.filepath = str(out / f"turn-{f:02d}.png")
            bpy.ops.render.render(write_still=True)
        scene.frame_set(1)
        scene.render.filepath = "//renders/"
        bpy.ops.wm.save_as_mainfile(filepath=str(out / "Aqua-Mature-05.blend"), copy=True, compress=True)


if __name__ == "__main__":
    main()
