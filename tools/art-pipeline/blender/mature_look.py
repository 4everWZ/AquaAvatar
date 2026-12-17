"""In-memory illustration study for the local Mature Blender master."""

import argparse
import math
from pathlib import Path
import sys

import bpy
from mathutils import Vector

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[2]
if str(HERE) not in sys.path:
    sys.path.insert(0, str(HERE))

from bake_sprites import setup_inner_lineart_compositor  # noqa: E402
from q_illustration import mix, ramp  # noqa: E402

TAIL = "Aqua Mature | Pelvis-to-flukes"
PAINT = "Aqua | Mature pearl study"
VIEWS = {
    "full": (25, 3, (0, .066, .804), 1.84, .65),
    "face": (14, 2, (0, -.004, 1.449), .466, 1),
    "rear": (-145, 8, (0, .073, .796), 1.845, .65),
    "side": (85, 4, (0, .113, .83), 1.85, .65),
}


def smooth(v):
    v = min(1, max(0, v))
    return v * v * (3 - 2 * v)


def paint(obj, sample):
    mesh = obj.data
    layer = mesh.color_attributes.new(name=PAINT, type="FLOAT_COLOR", domain="POINT")
    values = []
    for vertex in mesh.vertices:
        x, y, z = obj.matrix_world @ vertex.co
        values.extend((*sample(x, y, z, vertex.normal), 1))
    layer.data.foreach_set("color", values)


def fringe(obj):
    # Taper the lift to zero before reaching the parting. Local rest points
    # carry this correction with the existing armature and spring weights.
    inverse = obj.matrix_world.to_3x3().inverted()
    for vertex in obj.data.vertices:
        x, y, z = obj.matrix_world @ vertex.co
        influence = smooth((1.514 - z) / .083) * smooth((-.051 - y) / .029)
        influence *= smooth((.047 - abs(x)) / .016) * smooth((z - 1.393) / .027)
        if influence:
            x_taper = .004 - .17 * x
            if obj.name == "Spring_18_hair_00030" and x > .004:
                x_taper -= .78 * (x - .004)
            vertex.co += inverse @ Vector((x_taper, .0015, .010)) * influence
    obj.data.update()


def hair_mask(x, y, z, normal):
    a = math.atan2(x, .01 - y)
    crown = 1.517 + .009 * math.cos(4 * a) + .004 * math.sin(17 * a)
    flash = math.exp(-((z - crown) / .009)**2) * (.63 + .37 * math.cos(41 * a))
    return flash, smooth((1.38 - z) / .42), 0


def blush_mask(x, y, z, normal):
    blush = math.exp(-((abs(x) - .037) / .019)**2 - ((z - 1.409) / .009)**2)
    return .7 * blush * smooth((-.017 - y) / .032), smooth((1.383 - z) / .012), 0


def fluke_mask(x, y, z, normal):
    side = abs(x)
    leaf = smooth((.17 - z) / .075)
    # Accent strokes are attached to the rest surface, not the camera.
    stripe = math.exp(-((side - .006 - .041*z + .004*math.sin(16*z)) / .004)**2)
    shine = stripe * smooth((z - .19) / .18) * smooth(normal.y) * (.22 + .21 * math.cos(57 * z))
    wave = math.exp(-((y - .302 - .28 * side) / .009)**2)
    dashes = sum(math.exp(-((side - p) / w)**2) for p, w in
                 ((.052, .006), (.08, .012), (.104, .004), (.136, .009), (.171, .006), (.207, .013)))
    upper = smooth((normal.z + .12) / .72)
    reflected = smooth((y - .284) / .114) * leaf * upper
    line = math.exp(-((y - .373 - .02 * math.cos(19 * x)) / .009)**2)
    return .42 * shine + leaf * upper * (wave * dashes + .55 * line), reflected, leaf * upper


def masks(tree):
    source = tree.nodes.new("ShaderNodeVertexColor")
    source.layer_name = PAINT
    split = tree.nodes.new("ShaderNodeSeparateColor")
    tree.links.new(source.outputs["Color"], split.inputs[0])
    return split.outputs


def tint(mat, shade, light, index, kind):
    tree = mat.node_tree
    mat.pass_index = index
    emit = next((n for n in tree.nodes if n.type == "EMISSION"), None)
    if not emit:
        return
    base = emit.inputs["Color"]
    color = base.links[0].from_socket if base.is_linked else tuple(base.default_value[:3])
    geom = tree.nodes.new("ShaderNodeNewGeometry")
    dot = tree.nodes.new("ShaderNodeVectorMath")
    dot.operation = "DOT_PRODUCT"
    tree.links.new(geom.outputs["Normal"], dot.inputs[0])
    dot.inputs[1].default_value = Vector((-.47, -.68, .58)).normalized()
    brightness = ramp(tree, dot.outputs["Value"], -.14, .38)
    color = mix(tree, 1, color, mix(tree, brightness, shade, light), "MULTIPLY")
    if kind == "hair":
        flash, bounce, _ = masks(tree)
        color = mix(tree, flash, color, (.072, .115, .21), "SCREEN")
        color = mix(tree, bounce, color, (.11, .13, .28), "SCREEN")
    elif kind == "face":
        color = mix(tree, masks(tree)[0], color, (1, .65, .66), "MULTIPLY")
    elif kind == "mouth":
        color = mix(tree, masks(tree)[1], color, (.94, .24, .21))
    elif kind == "tail":
        stroke, bounce, upper = masks(tree)
        color = mix(tree, upper, color, (.88, .98, 1.15), "MULTIPLY")
        color = mix(tree, bounce, color, (.26, .30, .54), "SCREEN")
        color = mix(tree, stroke, color, (.31, .46, .76), "SCREEN")
    if kind in ("tail", "hair", "dress"):
        facing = tree.nodes.new("ShaderNodeLayerWeight").outputs["Facing"]
        edge = ramp(tree, facing, .62, .96, 0, .5)
        color = mix(tree, edge, color, (.18, .23, .53), "MULTIPLY")
    tree.links.new(color, base)


def apply_look(scene):
    """Apply once, before posing. Does not change the camera, action or frame."""
    tail = scene.objects[TAIL]
    if PAINT in tail.data.attributes:
        raise ValueError("Start from the unmodified Mature scene")
    paint(tail, fluke_mask)
    paint(scene.objects["Head"], blush_mask)
    hair = bpy.data.materials["Material_hair"]
    for obj in scene.objects:
        if obj.name.startswith("M braided crown back satin |"):
            # Seat the knot against the braid without changing the bone pivot.
            if obj.data.users > 1:
                obj.data = obj.data.copy()
            shift = obj.matrix_world.to_3x3().inverted() @ Vector((0, -.014, 0))
            for vertex in obj.data.vertices:
                vertex.co += shift
            obj.data.update()
        if obj.type != "MESH" or hair.name not in obj.data.materials:
            continue
        if obj.name in ("Hair", "Spring_15_hair_00027", "Spring_18_hair_00030", "Spring_53_hair_00070"):
            fringe(obj)
        paint(obj, hair_mask)
    next(n for n in hair.node_tree.nodes if n.type == "HUE_SAT").inputs["Saturation"].default_value = .91
    tint(hair, (.60, .55, .75), (.94, .89, .98), 2, "hair")
    tint(tail.active_material, (.62, .58, .82), (1, 1.04, 1.13), 4, "tail")
    tint(bpy.data.materials["Material_head.001"], (1.0, .86, .90), (1.06, 1.04, 1.03), 1, "face")
    for name in ("Material_upper_body", "Material_accessories", "Material_lower_body"):
        tint(bpy.data.materials[name], (.76, .70, .94), (1.13, 1.13, 1.21), 5, "dress")
    for name in ("Material_skin_unified", "Aqua mature | skin below knee"):
        tint(bpy.data.materials[name], (1.01, .78, .74), (1.11, 1.07, 1.03), 1, "skin")
    for mat in bpy.data.materials:
        if "organza" in mat.name:
            tint(mat, (.84, .76, .94), (1.17, 1.10, 1.08), 3, "white")
        elif mat.name in ("DeepSeek_Mouth_Inner", "DeepSeek_Mouth_Tongue"):
            tint(mat, (1.16, 1.08, 1.32), (1.58, 1.82, 2.27), 1, "mouth")
        elif mat.name == "DeepSeek_Mouth_LipSkin":
            tint(mat, (1.0, .86, .90), (1.06, 1.04, 1.03), 1, "face")
        elif mat.name == "DeepSeek_Mouth_Teeth":
            mat.pass_index = 1
        elif mat.name.startswith(("Aqua | Cerulean", "Aqua | Fold shadow", "Aqua | Satin cut-edge")):
            silk(mat)
    scene.render.use_compositing = True
    setup_inner_lineart_compositor(scene)


def silk(mat):
    tree = mat.node_tree
    output = next(n for n in tree.nodes if n.type == "OUTPUT_MATERIAL")
    shader = next(n for n in tree.nodes if n.type == "BSDF_PRINCIPLED")
    surface = shader.inputs["Base Color"]
    color = surface.links[0].from_socket if surface.is_linked else tuple(surface.default_value[:3])
    normal = tree.nodes.new("ShaderNodeNewGeometry").outputs["Normal"]
    dot = tree.nodes.new("ShaderNodeVectorMath")
    dot.operation = "DOT_PRODUCT"
    tree.links.new(normal, dot.inputs[0])
    dot.inputs[1].default_value = Vector((-.33, -.58, .75)).normalized()
    band = ramp(tree, dot.outputs["Value"], -.32, .66)
    shine = ramp(tree, dot.outputs["Value"], .80, .97, 0, .72)
    color = mix(tree, 1, color, mix(tree, band, (.18, .24, .57), (1, .97, 1.15)), "MULTIPLY")
    color = mix(tree, shine, color, (.63, .78, .95), "SCREEN")
    emit = tree.nodes.new("ShaderNodeEmission")
    tree.links.new(color, emit.inputs[0])
    tree.links.new(emit.outputs[0], output.inputs["Surface"])
    mat.pass_index = 4


def aim(scene, view, height):
    yaw, tilt, target, span, aspect = VIEWS[view]
    yaw, tilt = math.radians(yaw), math.radians(tilt)
    normal = Vector((math.sin(yaw), -math.cos(yaw), math.tan(tilt))).normalized()
    camera = scene.camera
    camera.rotation_mode = "XYZ"
    camera.data.type = "PERSP"
    camera.data.sensor_fit = "VERTICAL"
    camera.data.sensor_height = 36
    camera.data.lens = 105
    camera.location = Vector(target) + normal * (span * camera.data.lens / 36)
    camera.rotation_euler = (-normal).to_track_quat("-Z", "Y").to_euler()
    scene.render.resolution_x = round(height * aspect)
    scene.render.resolution_y = height


def main():
    if not bpy.app.background:
        raise RuntimeError("Run this study from a separate Blender background process")
    parser = argparse.ArgumentParser()
    parser.add_argument("--height", type=int, default=1024)
    parser.add_argument("--samples", type=int, default=8)
    parser.add_argument("--views", nargs="+", choices=VIEWS, default=["full", "face", "rear"])
    parser.add_argument("--compare", action="store_true")
    args = parser.parse_args(sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else [])
    if args.height < 16 or args.samples < 1:
        parser.error("Expected a height of at least 16 pixels and a positive sample count")
    source = ROOT / ".local/source-assets/blender/Aqua_成熟版.blend"
    out = ROOT / ".local/reviews/mature-look-04"
    out.mkdir(exist_ok=True, parents=True)
    bpy.ops.wm.open_mainfile(filepath=str(source), load_ui=False, use_scripts=False)
    scene = bpy.context.scene
    scene.render.engine = "CYCLES"
    scene.cycles.device = "CPU"
    scene.cycles.samples = args.samples
    scene.cycles.use_denoising = False
    scene.cycles.max_bounces = 1
    scene.render.resolution_percentage = 100
    scene.render.image_settings.file_format = "PNG"
    scene.render.image_settings.color_mode = "RGBA"
    scene.render.film_transparent = True
    scene.render.use_compositing = False
    scene.render.use_sequencer = False
    for look in (["original", "study"] if args.compare else ["study"]):
        if look == "study":
            apply_look(scene)
        for view in args.views:
            aim(scene, view, args.height)
            scene.render.filepath = str(out / f"{look}-{view}.png")
            bpy.ops.render.render(write_still=True)


if __name__ == "__main__":
    main()
