"""Offline mature shape study. Invoke on an empty, factory-startup Blender process."""
import argparse
import sys
import json
from pathlib import Path

import bpy
from mathutils import Euler, Matrix, Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import costume
import head
import support
from rig import bind


def model(scene):
    for name, section in [('Dress', costume), ('Support', support), ('Head', head)]:
        collection = bpy.data.collections.new(name)
        scene.collection.children.link(collection)
        bpy.context.view_layer.active_layer_collection = bpy.context.view_layer.layer_collection.children[name]
        section.build()
    bpy.context.view_layer.active_layer_collection = bpy.context.view_layer.layer_collection


def camera(scene):
    camera = bpy.data.objects.new('Orthographic study', bpy.data.cameras.new('Study'))
    scene.collection.objects.link(camera)
    camera.data.type = 'ORTHO'
    camera.data.ortho_scale = 8.23
    camera.location = (0, -15.66, 4.6)
    camera.rotation_euler = (Vector((0, .34, 3.75)) - camera.location).to_track_quat('-Z', 'Y').to_euler()
    scene.camera = camera


def animate(scene, rig, track):
    scene.render.fps = track['fps']
    scene.frame_start, scene.frame_end = 1, len(track['frames'])
    previous = {}
    for frame, pose in enumerate(track['frames'], 1):
        world = {}
        for bone in rig.pose.bones:
            v = pose['bones'][bone.name]
            pivot = bone.bone.head_local
            scale = (v[7], 1, v[6]) if len(v) > 6 else (1, 1, 1)
            world[bone.name] = Matrix.LocRotScale(pivot + Vector(v[:3]), Euler(v[3:6], 'XYZ'), scale)
        for bone in rig.pose.bones:
            rest = bone.bone.matrix_local
            relative = world[bone.name]
            if bone.parent:
                rest = bone.parent.bone.matrix_local.inverted() @ rest
                relative = world[bone.parent.name].inverted() @ relative
            bone.matrix_basis = rest.inverted() @ relative
            if bone.name in previous and bone.rotation_quaternion.dot(previous[bone.name]) < 0:
                bone.rotation_quaternion.negate()
            previous[bone.name] = bone.rotation_quaternion.copy()
            for channel in ('location', 'rotation_quaternion', 'scale'):
                bone.keyframe_insert(data_path=channel, frame=frame, group=bone.name)
    scene.frame_set(1)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('--motion', action='store_true', help='Render the entire fixed-camera replay')
    parser.add_argument('--height', type=int, default=1000)
    parser.add_argument('--output', type=Path, default=Path('.local/turn-study/3d'))
    args = parser.parse_args(sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else [])
    if not bpy.app.background or bpy.data.filepath:
        raise RuntimeError('Start in a separate background Blender with --factory-startup')
    bpy.ops.wm.read_factory_settings(use_empty=True)
    bpy.context.preferences.filepaths.save_version = 0
    scene = bpy.context.scene
    model(scene)
    camera(scene)
    scene.render.engine = 'BLENDER_WORKBENCH'
    shading = scene.display.shading
    shading.light = 'STUDIO'
    shading.studio_light = 'paint.sl'
    shading.show_specular_highlight = False
    shading.show_shadows = shading.show_cavity = shading.show_object_outline = False
    shading.color_type = 'MATERIAL'
    scene.display.render_aa = '8'
    scene.view_settings.view_transform = 'Standard'
    scene.render.film_transparent = True
    scene.render.image_settings.file_format = 'PNG'
    scene.render.image_settings.color_mode = 'RGBA'
    scene.render.resolution_x = round(args.height * .32) * 2
    scene.render.resolution_y = args.height
    scene.render.resolution_percentage = 100
    output = args.output.resolve()
    (output / 'frames').mkdir(parents=True, exist_ok=True)
    track = json.loads((output / 'poses.json').read_text(encoding='utf8'))
    rig = bind(scene, output)
    animate(scene, rig, track)
    rig.hide_set(True)
    for area in bpy.context.screen.areas:
        if area.type == 'VIEW_3D':
            view = area.spaces.active
            view.overlay.show_overlays = False
            view.shading.color_type = 'VERTEX'
            view.shading.studio_light = 'paint.sl'
            view.shading.show_specular_highlight = False
            view.region_3d.view_perspective = 'CAMERA'
    scene.render.filepath = '//frames/'
    bpy.ops.wm.save_as_mainfile(filepath=str(output / 'mature-study.blend'))
    if args.motion:
        bpy.ops.render.render(animation=True)
    else:
        for frame in [1, 41, 53, 67, 79, 97, 134, 178, 277, 345, scene.frame_end]:
            scene.frame_set(frame)
            scene.render.filepath = f'//frames/{frame:04}.png'
            bpy.ops.render.render(write_still=True)


if __name__ == '__main__':
    main()
