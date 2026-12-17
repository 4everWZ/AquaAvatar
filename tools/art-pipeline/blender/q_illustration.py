"""Non-destructive material and diffuse pass comparison for the local Chibi master."""

from __future__ import annotations

import math
from contextlib import contextmanager

import bpy
from mathutils import Vector

from bake_sprites import render_file, setup_inner_lineart_compositor
from q_repair_and_npr import KEY_DIR, mat_category

# Multipliers in linear space for locally painted cool shadows and warm lights.
# The original iris, mouth, embroidery and texture detail stay on the model.
PALETTE = {
    "hair": ((0.54, 0.53, 0.88), (1.00, 1.04, 1.20)),
    "hair_deep": ((0.58, 0.59, 0.86), (1.04, 1.14, 1.28)),
    "white": ((0.70, 0.58, 0.86), (1.05, 0.99, 1.00)),
    "top_apron": ((0.72, 0.60, 0.88), (1.04, 0.99, 1.02)),
    "skin": ((0.98, 0.61, 0.55), (1.03, 0.98, 0.95)),
    "navy": ((0.48, 0.46, 0.72), (1.04, 1.03, 1.13)),
    "satin_blue": ((0.61, 0.56, 0.91), (1.00, 1.04, 1.15)),
    "ear_fin": ((0.50, 0.48, 0.75), (1.01, 1.04, 1.10)),
    "gold_gem": ((0.98, 0.61, 0.52), (1.40, 1.17, 1.18)),
}
HEIGHT = "Q rest height"
PAINT = "Q painted accents"


def paint_strands(mesh):
    """Bind ombré, a broken reflected band and blush to the undeformed vertices."""
    height = mesh.attributes.new(HEIGHT, "FLOAT", "POINT")
    height.data.foreach_set("value", [v.co.z for v in mesh.vertices])
    accents = mesh.color_attributes.new(PAINT, "FLOAT_COLOR", "POINT")
    colors = []
    for v in mesh.vertices:
        x, y, z = v.co
        # An arc across the crown, broken by individual narrow locks.
        u = math.atan2(x, 0.028 - y)
        band = 0.936 + 0.015 * math.cos(4*u) + 0.006 * math.sin(22*u)
        flash = math.exp(-((z - band) / 0.018) ** 2) * (0.63 + 0.37 * math.cos(43*u))
        # Wide bounce at the ends, warm cheeks below the eyes.
        bounce = max(0.0, min(1.0, (0.79 - z) / 0.29))
        blush = math.exp(-((abs(x) - 0.081) / 0.037)**2 - ((z - 0.756) / 0.018)**2)
        colors.extend((flash, bounce**2, blush, 1.0))
    accents.data.foreach_set("color", colors)


def paint_flukes(mesh):
    # Map the reflected sky to the tips and break it into a few tapered strokes.
    colors = []
    for v in mesh.vertices:
        x, y, z = v.co
        s = abs(x)
        edge = max(0, min(1, (s - 0.08) / 0.18))
        height = z + 1.22 * (s - 0.11)**2
        dashes = sum(math.exp(-((s - p) / w)**2) for p, w in
                     ((0.105, 0.005), (0.136, 0.013), (0.161, 0.006), (0.184, 0.004)))
        glint = dashes * math.exp(-((height - 0.111) / 0.004)**2)
        colors.extend((glint, edge * (0.4 + 0.6 * max(0, 1 - z / 0.1)), 0.0, 1.0))
    accents = mesh.color_attributes.new(PAINT, "FLOAT_COLOR", "POINT")
    accents.data.foreach_set("color", colors)


def connect(tree, src, dest):
    if isinstance(src, tuple):
        dest.default_value = (*src, 1.0)
    elif isinstance(src, (float, int)):
        dest.default_value = src
    else:
        tree.links.new(src, dest)


def mix(tree, fac, base, tint, mode="MIX"):
    node = tree.nodes.new("ShaderNodeMix")
    node.data_type, node.blend_type = "RGBA", mode
    node.clamp_result = False
    for source, i in ((fac, 0), (base, 6), (tint, 7)):
        connect(tree, source, node.inputs[i])
    return node.outputs[2]


def ramp(tree, value, start, end, low=0.0, high=1.0):
    r = tree.nodes.new("ShaderNodeMapRange")
    r.clamp = True
    r.interpolation_type = "SMOOTHSTEP"
    for name, v in zip(("Value", "From Min", "From Max", "To Min", "To Max"), (value, start, end, low, high)):
        connect(tree, v, r.inputs[name])
    return r.outputs["Result"]


def accent(tree):
    source = tree.nodes.new("ShaderNodeVertexColor")
    source.layer_name = PAINT
    channels = tree.nodes.new("ShaderNodeSeparateColor")
    tree.links.new(source.outputs["Color"], channels.inputs["Color"])
    return channels.outputs


def strand_color(tree, color):
    # The shipping shader uses world Z, so its gradient slides through a moving head.
    sources = [n for n in tree.nodes if n.bl_idname == "ShaderNodeNewGeometry" and n.outputs["Position"].is_linked]
    if len(sources) != 1:
        raise ValueError("Expected the master hair shader with one world height source")
    splitter = sources[0].outputs["Position"].links[0].to_node
    height = tree.nodes.new("ShaderNodeAttribute")
    height.attribute_name = HEIGHT
    for link in list(splitter.outputs["Z"].links):
        gradient = link.to_node.outputs["Result"].links[0].to_node
        gradient.clamp_result = False
        tree.links.new(height.outputs["Fac"], link.to_socket)
    tree.nodes.remove(splitter)
    # Pull back the smooth plastic highlight so the painted streak can read.
    for n in tree.nodes:
        if n.type == "MIX" and n.blend_type == "SCREEN" and n.inputs[0].is_linked:
            n.inputs[0].links[0].from_node.inputs[1].default_value = 0.045
    flash, bounce, _ = accent(tree)
    color = mix(tree, bounce, color, (0.088, 0.24, 0.63), "SCREEN")
    return mix(tree, flash, color, (0.145, 0.208, 0.39), "SCREEN")


def illustrate_material(mat, hair_slots):
    tree = mat.node_tree
    if not mat.users or not tree:
        return
    if mat.name.startswith("Outline |"):
        # The inverted hull is ink. It must not block the softbox.
        paths = tree.nodes.new("ShaderNodeLightPath")
        switch = next(n for n in tree.nodes if n.type == "MIX_SHADER")
        see_through = tree.nodes.new("ShaderNodeMath")
        see_through.operation = "MAXIMUM"
        tree.links.new(switch.inputs[0].links[0].from_socket, see_through.inputs[0])
        tree.links.new(paths.outputs["Is Shadow Ray"], see_through.inputs[1])
        tree.links.new(see_through.outputs[0], switch.inputs[0])
        return
    if mat.pass_index not in (1, 2, 3, 4, 5) and not mat.name.startswith("Prop | Book"):
        return
    out = next((n for n in tree.nodes if n.type == "OUTPUT_MATERIAL" and n.is_active_output), None)
    if not out or not out.inputs["Surface"].is_linked or out.inputs["Surface"].links[0].from_node.type == "BSDF_TRANSPARENT":
        return
    emit = next((n for n in tree.nodes if n.type == "EMISSION"), None)
    if not emit or not emit.outputs[0].is_linked:
        return
    category = mat_category(mat.name)
    if category == "eyewhite":
        return
    if mat.name.startswith("Prop | Book"):
        category = {"Gilt": "gold_gem", "Pages": "white", "Cover": "navy"}[mat.name.split()[-1]]
    if mat.name == "Aqua Q | cobalt, porcelain and periwinkle":
        category = "satin_blue"
    socket = emit.inputs["Color"]
    color = socket.links[0].from_socket if socket.is_linked else tuple(socket.default_value[:3])
    if category == "hair" and mat.name in hair_slots:
        color = strand_color(tree, color)
    if mat.name == "Aqua Q | cobalt, porcelain and periwinkle":
        glint, bounce, _ = accent(tree)
        color = mix(tree, bounce, color, (0.24, 0.38, 0.84), "SCREEN")
        color = mix(tree, glint, color, (0.55, 0.74, 0.91), "SCREEN")
    if mat.name == "N00_000_00_Face_00_SKIN":
        color = mix(tree, accent(tree)[2], color, (1.0, 0.78, 0.74), "MULTIPLY")
    geom = tree.nodes.new("ShaderNodeNewGeometry")
    dot = tree.nodes.new("ShaderNodeVectorMath")
    dot.operation = "DOT_PRODUCT"
    tree.links.new(geom.outputs["Normal"], dot.inputs[0])
    dot.inputs[1].default_value = KEY_DIR
    soft = ramp(tree, dot.outputs["Value"], -0.48 if category == "skin" else -0.33, 0.88)
    color = mix(tree, 1, color, mix(tree, soft, *PALETTE[category]), "MULTIPLY")
    if category in ("hair", "hair_deep", "satin_blue", "navy"):
        edge = tree.nodes.new("ShaderNodeLayerWeight")
        rim = ramp(tree, edge.outputs["Facing"], 0.52, 0.98, 0.0, 0.27 if category == "navy" else 0.54)
        color = mix(tree, rim, color, (0.088, 0.23, 0.48), "SCREEN")
    tree.links.new(color, socket)

    # Use two Cycles passes at identical subpixel samples. Preserve the original
    # transparent branch so the soft light never changes the ink or silhouette.
    links = [l.to_socket for l in emit.outputs[0].links]
    diffuse = tree.nodes.new("ShaderNodeBsdfDiffuse")
    diffuse.inputs["Color"].default_value = (1.0, 1.0, 1.0, 1.0)
    add = tree.nodes.new("ShaderNodeAddShader")
    tree.links.new(emit.outputs[0], add.inputs[0])
    tree.links.new(diffuse.outputs[0], add.inputs[1])
    for dest in links:
        tree.links.new(add.outputs[0], dest)


def soft_light(sc):
    light = bpy.data.lights.new("Large softbox", "AREA")
    light.energy, light.size = 95.0, 2.20
    obj = bpy.data.objects.new(light.name, light)
    sc.collection.objects.link(obj)
    obj.location = (-1.15, -2.2, 2.75)
    obj.rotation_euler = (Vector((0.0, 0.0, 0.72)) - obj.location).to_track_quat("-Z", "Y").to_euler()


def illustrate(sc, mzk, *, production=False):
    paint_strands(mzk.data)
    paint_flukes(bpy.data.objects["Aqua Q reference caudal skin"].data)
    hair_slots = {slot.name for slot in mzk.material_slots if slot.material and slot.material.pass_index == 2}
    for mat in bpy.data.materials:
        mat.cycles.emission_sampling = "NONE"
        if mat.node_tree:
            for n in list(mat.node_tree.nodes):
                if n.type == "EMISSION":
                    path = mat.node_tree.nodes.new("ShaderNodeLightPath")
                    mat.node_tree.links.new(path.outputs["Is Camera Ray"], n.inputs["Strength"])
        illustrate_material(mat, hair_slots)
    soft_light(sc)
    sc.view_layers[0].use_pass_emit = True
    sc.view_layers[0].use_pass_diffuse_direct = True
    setup_inner_lineart_compositor(sc)
    tree = sc.compositing_node_group
    layers = next(n for n in tree.nodes if n.bl_idname == "CompositorNodeRLayers")
    # Cycles writes premultiplied emission RGB with an opaque alpha. Restore
    # coverage before entering exactly the same ink/mask path as the baseline.
    coverage = tree.nodes.new("CompositorNodeSetAlpha")
    coverage.inputs["Type"].default_value = "Replace Alpha"
    tree.links.new(layers.outputs["Emission"], coverage.inputs["Image"])
    tree.links.new(layers.outputs["Alpha"], coverage.inputs["Alpha"])
    base = coverage.outputs["Image"]
    light = layers.outputs["Diffuse Direct"]
    ink_input = layers.outputs["Image"].links[0].to_node
    tree.links.new(base, ink_input.inputs[6])
    blur = tree.nodes.new("CompositorNodeBlur")
    blur.name = "Q softbox"
    blur.inputs["Size"].default_value = (5.0, 5.0)
    tree.links.new(light, blur.inputs["Image"])
    mask = ramp(tree, blur.outputs["Image"], 0.00, 0.89)
    grade = mix(tree, mask, (0.64, 0.63, 0.85), (1.23, 1.19, 1.17))
    # Cap the gain in pale regions. Keep the ivory folds visible in the light.
    pale = ramp(tree, base, 0.55, 0.84)
    grade = mix(tree, pale, grade, mix(tree, mask, (0.89, 0.81, 0.91), (1.01, 1.0, 1.0)))
    skin = ramp(tree, layers.outputs["Material Index"], 1.0, 2.0, 1.0, 0.0)
    grade = mix(tree, skin, grade, mix(tree, mask, (0.99, 0.81, 0.79), (1.04, 1.02, 1.01)))
    valid = ramp(tree, layers.outputs["Material Index"], 5.5, 6.0, 1.0, 0.0)
    softened = mix(tree, valid, base, grade, "MULTIPLY")
    inked = mix(tree, ink_input.inputs[0].links[0].from_socket, softened, ink_input.inputs[7].links[0].from_socket)
    inked.node.name = "Q inner ink"
    alpha = tree.nodes.new("CompositorNodeSetAlpha")
    tree.links.new(inked, alpha.inputs["Image"])
    tree.links.new(layers.outputs["Alpha"], alpha.inputs["Alpha"])
    if production:
        output = next(n for n in tree.nodes if n.bl_idname == "NodeGroupOutput")
        tree.links.new(alpha.outputs["Image"], output.inputs["Image"])
        return
    out = tree.nodes.new("CompositorNodeOutputFile")
    out.format.media_type = "IMAGE"
    out.format.file_format = "PNG"
    out.format.color_mode = "RGBA"
    out.format.color_depth = sc.render.image_settings.color_depth
    out.file_name = ""
    for name, source in (("soft", alpha.outputs["Image"]), ("light", light)):
        out.file_output_items.new("RGBA", name)
        tree.links.new(source, out.inputs[name])

    def capture(root, key):
        folder = root / "passes" / key
        out.directory = str(folder)
        render_file(sc, root / "painted" / f"{key}.png")
        for name in ("soft", "light"):
            target = root / name / f"{key}.png"
            target.parent.mkdir(parents=True, exist_ok=True)
            (src,) = folder.glob(f"*{name}*.png")
            src.rename(target)
        folder.rmdir()

    return capture


@contextmanager
def walk_sampling(sc):
    """Anti-alias the walking pass, restoring the exact settings for other clips."""
    tree = sc.compositing_node_group
    softbox = tree.nodes["Q softbox"].inputs["Size"]
    ink = tree.nodes["Q inner ink"].inputs[0]
    original = ink.links[0].from_socket
    settings = (
        (sc.cycles, "use_adaptive_sampling", False),
        (sc.cycles, "use_animated_seed", False),
        (sc.cycles, "samples", 48),
        (sc.render, "dither_intensity", 0.0),
        (sc.render, "filter_size", 1.9),
        (sc.render, "resolution_x", 1536),
        (sc.render, "resolution_y", 1536),
    )
    restore = [(obj, name, getattr(obj, name)) for obj, name, _ in settings]
    old_size = tuple(softbox.default_value)
    blur = tree.nodes.new("CompositorNodeBlur")
    strength = tree.nodes.new("ShaderNodeMath")
    try:
        for obj, name, value in settings:
            setattr(obj, name, value)
        softbox.default_value = (7.5, 7.5)
        # The discrete material ID and normal Sobel masks have hard sample
        # boundaries. Filter the ink coverage only, not the face or the paint.
        blur.inputs["Size"].default_value = (1.8, 1.8)
        tree.links.new(original, blur.inputs["Image"])
        strength.operation = "MULTIPLY"
        strength.inputs[1].default_value = 0.55
        tree.links.new(blur.outputs["Image"], strength.inputs[0])
        tree.links.new(strength.outputs[0], ink)
        yield
    finally:
        tree.links.new(original, ink)
        tree.nodes.remove(blur)
        tree.nodes.remove(strength)
        softbox.default_value = old_size
        for obj, name, value in restore:
            setattr(obj, name, value)
