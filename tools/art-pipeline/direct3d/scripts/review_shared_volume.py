"""Verify and render the *exported* private full-body GLB, including both the original rig and its one-lobe motion."""
import argparse
import json
import math
import sys
from pathlib import Path
import bpy
from mathutils import Vector

REPO=Path(__file__).resolve().parents[4]
args=argparse.ArgumentParser();args.add_argument('--form',choices=('chibi','mature'),required=True)
form=args.parse_args(sys.argv[sys.argv.index('--')+1:]).form
out=REPO/'.local/reviews/volume-graft'/form
src=REPO/'.local/models'/f'{form}_milestones/r18_flow'
H=json.loads((src/'metrics.json').read_text(encoding='utf8'))['body_anchors']['crown_z_m']
name={'chibi':'Aqua Q reference caudal skin','mature':'Aqua Mature | Pelvis-to-flukes'}[form]
angles=[('oblique',133,.22,.22,.86),('profile',90,.20,.22,.86)]
for version,path in [('old',src/f'aqua_{form}_r18_flow.glb'),('guide',out/'Aqua.glb')]:
    bpy.ops.wm.read_factory_settings(use_empty=True);bpy.ops.import_scene.gltf(filepath=str(path),import_pack_images=True)
    scene=bpy.context.scene;obj=bpy.data.objects[name];arm=obj.find_armature()
    if not arm:raise ValueError("tail lost its armature during GLB import")
    mat=bpy.data.materials.new('Aqua / common geometry witness');mat.use_nodes=True
    node=mat.node_tree.nodes.get('Principled BSDF');node.inputs['Base Color'].default_value=(.18,.47,.57,1);node.inputs['Roughness'].default_value=.64
    obj.data.materials.clear();obj.data.materials.append(mat)
    for p in obj.data.polygons:p.material_index=0
    def light(xyz,power,size,color):
        data=bpy.data.lights.new('studio area','AREA');data.energy=power*H*H;data.shape='DISK';data.size=size*H;data.color=color
        ob=bpy.data.objects.new('studio area',data);scene.collection.objects.link(ob);ob.location=Vector(xyz)*H
        ob.rotation_euler=(Vector((0,.12*H,.28*H))-ob.location).to_track_quat('-Z','Y').to_euler()
    light((1.65,-1.3,2.1),105,1.6,(1,.94,.89));light((-.95,.8,1.25),95,1.3,(.8,.91,1));light((.1,1.7,1.85),105,1.1,(1,.99,.94))
    if not scene.world:scene.world=bpy.data.worlds.new('studio world')
    scene.world.use_nodes=True;scene.world.node_tree.nodes['Background'].inputs['Color'].default_value=(.63,.69,.76,1)
    scene.world.node_tree.nodes['Background'].inputs['Strength'].default_value=.55
    scene.render.engine='CYCLES';scene.cycles.device='CPU';scene.cycles.samples=4;scene.cycles.use_denoising=True
    scene.render.threads_mode='FIXED';scene.render.threads=4;scene.render.resolution_x=390;scene.render.resolution_y=365;scene.render.resolution_percentage=100
    scene.render.image_settings.file_format='PNG';scene.render.image_settings.color_mode='RGBA';scene.render.film_transparent=True
    camera=bpy.data.cameras.new('camera');ob=bpy.data.objects.new('camera',camera);scene.collection.objects.link(ob);scene.camera=ob;camera.type='ORTHO'
    def draw(tag,yaw,elev,center,height):
        target=Vector((0,.20*H,center*H));az=math.radians(yaw)
        ob.location=target+Vector((math.sin(az)*math.cos(elev),-math.cos(az)*math.cos(elev),math.sin(elev)))*(3*H)
        ob.rotation_euler=(target-ob.location).to_track_quat('-Z','Y').to_euler();camera.ortho_scale=height*H
        folder=out/'turntable' if tag.startswith('angle-') else out;folder.mkdir(exist_ok=True)
        scene.render.filepath=str(folder/f'{version}-{tag}.png');bpy.ops.render.render(write_still=True)
    if version=='old':draw(*angles[0]);continue
    for spec in angles:draw(*spec)
    draw('character',140,.10,.54,1.48)
    for yaw in range(0,360,15):draw(f'angle-{yaw:03d}',yaw,.18,.23,.92)
    bones=[n for n in obj.vertex_groups if 'caudal_' in n.name or 'FoxTail' in n.name]
    selected=[n.name for n in bones[2:5]]
    for n in selected:
        bone=arm.pose.bones[n];bone.rotation_mode='XYZ';bone.rotation_euler.x+=math.radians(8)
    bpy.context.view_layer.update();draw('bend',*angles[0][1:])
    for n in selected:arm.pose.bones[n].rotation_euler.x-=math.radians(8)
    leaf=next(g.name for g in obj.vertex_groups if 'fluke.l' in g.name.lower())
    bone=arm.pose.bones[leaf];bone.rotation_mode='XYZ';bone.rotation_euler.x+=math.radians(19);bpy.context.view_layer.update()
    draw('one-lobe',163,.40,.20,.85)
print('AQUA_REVIEW',form,'rendered from both actual GLB files, cycles CPU')
