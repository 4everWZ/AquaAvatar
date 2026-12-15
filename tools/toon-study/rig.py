"""Bake the study parts into one vertex-painted skin in Blender world axes."""

from array import array
from collections import defaultdict
import json
from pathlib import Path

import bpy


PIVOTS = Path(__file__).resolve().parents[2] / 'characters/dafeiyu/mature-pivots.json'
TAIL = [f'tail{i}' for i in range(7)] + ['fluke']
SKIRT = {
    'Box pleats', 'Tail vent', 'Ruffled underskirt', 'Lace selvedge', 'Bound hem',
    'Gold scroll', 'Embroidered crown', 'Apron', 'Apron frill', 'Scalloped apron edge',
    'Apron piping', 'Apron seam', 'Whale badge', 'Whale badge fluke', 'Mini fluke',
    'Spray', 'Whale eye',
}
EYES = {'Sclera', 'Lashes', 'Lower lash'}
IRISES = {'Iris', 'Catchlight'}
MOUTH = {'Smile', 'Inner mouth'}


def skeleton(scene, pivots):
    parents = {'pelvis': None, 'chest': 'pelvis', 'neck': 'chest', 'head': 'neck',
               'hair': 'head', 'skirt': 'pelvis', 'mouth': 'head'}
    parents.update(zip(TAIL, ['pelvis', *TAIL[:-1]]))
    for side in 'LR':
        parents.update({'thigh'+side: 'pelvis', 'shin'+side: 'thigh'+side,
                        'foot'+side: 'shin'+side, 'eye'+side: 'head', 'iris'+side: 'eye'+side})
    if parents.keys() != pivots.keys():
        raise ValueError(f'Unmatched joint definitions: {parents.keys() ^ pivots.keys()}')

    rig = bpy.data.objects.new('Aqua Rig', bpy.data.armatures.new('Aqua Rig'))
    scene.collection.objects.link(rig)
    bpy.context.view_layer.objects.active = rig
    rig.select_set(True)
    bpy.ops.object.mode_set(mode='EDIT')
    bones = rig.data.edit_bones
    for name, (x, y, z) in pivots.items():
        bone = bones.new(name)
        bone.head = (x, y, z)
        # Parallel local axes keep pose deltas in the shared rest axes.
        length = .04 if name.startswith(('eye', 'iris', 'mouth')) else .21
        bone.tail = (x, y + length, z)
    for name, parent in parents.items():
        if parent:
            bones[name].parent = bones[parent]
    bpy.ops.object.mode_set(mode='OBJECT')
    return rig


def blend(a, b, v):
    if v <= 0:
        return [(a, 1)]
    if v >= 1:
        return [(b, 1)]
    # Quantize only the transition weights so vertices can be assigned in batches.
    w = round(v * v * (3 - 2 * v) * 1024) / 1024
    return [(a, 1-w), (b, w)]


def influences(section, name, side, bottom, pivots):
    def rigid(bone):
        return lambda z: [(bone, 1)]

    if section == 'Head':
        if name in IRISES:
            return rigid('iris'+side)
        if name in EYES:
            return rigid('eye'+side)
        if name in MOUTH:
            return rigid('mouth')
        if name == 'Neck':
            return lambda z: (blend('chest', 'neck', (z-5.77)/.22) if z < 5.99 else
                              blend('neck', 'head', (z-5.99)/.24))
        if name == 'Lock' and bottom < 5.7:
            return lambda z: blend('head', 'hair', (6.27-z)/.88)
        return rigid('head')
    if section == 'Dress':
        if name in SKIRT:
            return lambda z: blend('pelvis', 'skirt', (4.51-z)/.48)
        if name.startswith('Sash') or (name == 'Waist binding' and bottom < 4.7):
            return rigid('pelvis')
        if name == 'Fitted satin bodice':
            return lambda z: blend('pelvis', 'chest', (z-4.58)/.32)
        return rigid('chest')
    if name.startswith('Caudal'):
        # Do not let the longer stalk intervals overlap the short ones near the fluke.
        spans = []
        for i, joint in enumerate(TAIL[1:], 1):
            previous = TAIL[i-1]
            height = pivots[joint][2]
            span = pivots[previous][2] - height
            if i + 1 < len(TAIL):
                span = min(span, height - pivots[TAIL[i+1]][2])
            spans.append((previous, joint, height, span / 2))

        def tail(z):
            for previous, joint, height, reach in spans:
                if z > height - reach:
                    return blend(previous, joint, .5 + (height-z)/(2*reach))
            return [('fluke', 1)]
        return tail
    if name.startswith('Leg '):
        return lambda z: (blend('thigh'+side, 'shin'+side, .5 + (pivots['shin'+side][2]-z)/.78)
                          if z > 1 else blend('shin'+side, 'foot'+side, (.68-z)/.28))
    return rigid('foot'+side)


def surface(name, swatch):
    """Per-vertex toon shading class in _AQUA, independent of the painted color."""
    if name in ('Face', 'Nose', 'Blush'):
        return 1
    if swatch == 'Swatch FFD3C1':
        return 2
    if name in ('Lock', 'Crown', 'Nape', 'Braid', 'Ahoge'):
        return 3
    if name in EYES | IRISES | MOUTH or name == 'Brow':
        return 4
    if swatch == 'Swatch EDC373':
        return 5
    return 0


def painted_material():
    mat = bpy.data.materials.new('Aqua')
    mat.use_nodes = True
    mat.use_backface_culling = False
    nodes = mat.node_tree.nodes
    paint = nodes.new('ShaderNodeVertexColor')
    paint.layer_name = 'Paint'
    shader = nodes.get('Principled BSDF')
    mat.node_tree.links.new(paint.outputs['Color'], shader.inputs['Base Color'])
    shader.inputs['Roughness'].default_value = .85
    return mat


def bake(scene, pivots):
    """Preserve the face-corner colors across the hair and fluke boundaries."""
    bpy.context.view_layer.update()
    deps = bpy.context.evaluated_depsgraph_get()
    verts, faces, smooth = [], [], []
    colors, classes = array('f'), array('f')
    assignments = defaultdict(list)
    for section in ('Head', 'Dress', 'Support'):
        for part in scene.collection.children[section].objects:
            if part.type not in ('MESH', 'CURVE'):
                continue
            evaluated = part.evaluated_get(deps)
            data = evaluated.to_mesh()
            try:
                data.transform(evaluated.matrix_world)
                points = [tuple(v.co) for v in data.vertices]
                name = part.name.split('.')[0]
                side = 'L' if sum(x for x, y, z in points) < 0 else 'R'
                bottom = min(z for x, y, z in points)
                weights = influences(section, name, side, bottom, pivots)
                start = len(verts)
                verts.extend(points)
                for index, (_, _, z) in enumerate(points, start):
                    for joint, weight in weights(z):
                        if weight:
                            assignments[joint, weight].append(index)
                classes.extend([surface(name, data.materials[0].name)] * len(points))
                palette = [tuple(m.diffuse_color) for m in data.materials]
                for poly in data.polygons:
                    faces.append(tuple(start + index for index in poly.vertices))
                    smooth.append(poly.use_smooth)
                    colors.extend(palette[poly.material_index] * poly.loop_total)
            finally:
                evaluated.to_mesh_clear()

    unused = pivots.keys() - {name for name, weight in assignments}
    if unused:
        raise ValueError(f'Joints without skin weights: {unused}')
    data = bpy.data.meshes.new('Aqua')
    data.from_pydata(verts, [], faces)
    data.polygons.foreach_set('use_smooth', smooth)
    data.attributes.new('_AQUA', 'FLOAT', 'POINT').data.foreach_set('value', classes)
    paint = data.color_attributes.new('Paint', 'FLOAT_COLOR', 'CORNER')
    paint.data.foreach_set('color', colors)
    data.color_attributes.active_color = paint
    data.materials.append(painted_material())
    data.update()
    obj = bpy.data.objects.new('Aqua', data)
    scene.collection.objects.link(obj)
    groups = {name: obj.vertex_groups.new(name=name) for name in pivots}
    for (joint, weight), indices in assignments.items():
        groups[joint].add(indices, weight, 'REPLACE')
    return obj


def bind(scene, output):
    pivots = json.loads(PIVOTS.read_text(encoding='utf-8'))
    skin = bake(scene, pivots)
    bpy.ops.object.select_all(action='DESELECT')
    rig = skeleton(scene, pivots)
    skin.parent = rig
    skin.modifiers.new('Aqua skin', 'ARMATURE').object = rig
    skin.select_set(True)
    for name in ('Head', 'Dress', 'Support'):
        original = scene.collection.children[name]
        original.hide_viewport = original.hide_render = True
    scene.display.shading.color_type = 'VERTEX'
    bpy.context.view_layer.update()
    output.mkdir(parents=True, exist_ok=True)
    result = bpy.ops.export_scene.gltf(
        filepath=str(output / 'mature.glb'), export_format='GLB', use_selection=True,
        export_yup=False, export_normals=True, export_attributes=True, export_skins=True,
        export_vertex_color='NAME', export_vertex_color_name='Paint',
        export_all_vertex_colors=False, export_animations=False, export_morph=False,
    )
    if 'FINISHED' not in result:
        raise RuntimeError('Blender did not finish exporting the mature skin')
    return rig
