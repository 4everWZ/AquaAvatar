"""Render the four registered silhouettes with the original glTF materials in Blender Cycles on CPU."""
import argparse,json,math,sys,struct
from pathlib import Path
import bpy
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view

def decode_display_color0(spec, name):
    """Explicit inspection-only repair for one display-coded, untextured COLOR_0 node."""
    source=[n for n in spec.get('nodes',[]) if n.get('name')==name]
    if len(source)!=1 or 'mesh' not in source[0]:raise ValueError('Expected one exact glTF mesh node name')
    prims=spec['meshes'][source[0]['mesh']]['primitives']
    if len(prims)!=1 or 'COLOR_0' not in prims[0]['attributes'] or 'material' not in prims[0]:
        raise ValueError('Display-color preview requires one COLOR_0 primitive and material')
    primitive=prims[0]; material=spec['materials'][primitive['material']]
    if any(k.startswith('COLOR_') and k!='COLOR_0' for k in primitive['attributes']):
        raise ValueError('Ambiguous vertex color sets')
    def textures(value):
        if isinstance(value,dict):return any('texture' in k.lower() or textures(v) for k,v in value.items())
        if isinstance(value,list):return any(textures(v) for v in value)
        return False
    if textures(material) or material.get('extensions') or material.get('pbrMetallicRoughness',{}).get('baseColorFactor',[1,1,1,1]) != [1,1,1,1]:
        raise ValueError('Only untextured, unmultiplied COLOR_0 materials are eligible')
    obj=bpy.context.scene.objects.get(name)
    if obj is None or obj.type!='MESH' or len(obj.material_slots)!=1:
        raise ValueError('Imported object/material identity is ambiguous')
    original=obj.material_slots[0].material
    if original is None or not original.use_nodes or original.name!=material.get('name'):
        raise ValueError('Expected exact imported material identity')
    def sockets(mat):
        tree=mat.node_tree
        principled=[n for n in tree.nodes if n.bl_idname=='ShaderNodeBsdfPrincipled']
        if len(principled)!=1 or any(n.bl_idname=='ShaderNodeTexImage' for n in tree.nodes):
            raise ValueError('Expected an untextured Principled graph')
        base=principled[0].inputs['Base Color']
        if len(base.links)!=1:raise ValueError('Expected direct color-attribute link')
        raw=base.links[0].from_socket; node=raw.node
        if node.bl_idname!='ShaderNodeAttribute' or raw.name!='Color' or node.attribute_type!='GEOMETRY':
            raise ValueError('Expected direct geometry Attribute Color to Base Color')
        colors=obj.data.color_attributes
        if len(colors)!=1 or colors.get(node.attribute_name) is None:
            raise ValueError('Cannot identify imported COLOR_0 attribute')
        return tree,raw,base,node.attribute_name
    sockets(original)
    edited=original.copy();edited.name=original.name+' (CPU display-color review)'
    tree,raw,base,attr=sockets(edited);nodes=tree.nodes;links=tree.links
    def operation(op,x,y):
        n=nodes.new('ShaderNodeMath');n.operation=op
        for i,value in enumerate((x,y)):
            if isinstance(value,(int,float)):n.inputs[i].default_value=value
            else:links.new(value,n.inputs[i])
        return n.outputs[0]
    sep=nodes.new('ShaderNodeSeparateColor');sep.mode='RGB';links.new(raw,sep.inputs['Color'])
    comb=nodes.new('ShaderNodeCombineColor');comb.mode='RGB'
    for i in range(3):
        c=sep.outputs[i];lo=operation('DIVIDE',c,12.92)
        hi=operation('POWER',operation('DIVIDE',operation('ADD',c,.055),1.055),2.4)
        decoded=operation('ADD',lo,operation('MULTIPLY',operation('GREATER_THAN',c,.04045),operation('SUBTRACT',hi,lo)))
        links.new(decoded,comb.inputs[i])
    links.new(comb.outputs[0],base)
    # Object-linked copy: even another node sharing this mesh/material stays untouched.
    obj.material_slots[0].link='OBJECT';obj.material_slots[0].material=edited
    return {'transform':'sRGB EOTF, RGB only, CPU preview','node':name,'gltf_material':material['name'],'original_material':original.name,'preview_material':edited.name,'attribute':attr,'source_semantic':'COLOR_0'}

def main():
    p=argparse.ArgumentParser();p.add_argument('--mesh',type=Path,required=True);p.add_argument('--registration',type=Path,required=True);p.add_argument('--out',type=Path,required=True);p.add_argument('--size',type=int,default=1024);p.add_argument('--samples',type=int,default=8);p.add_argument('--fixture',action='store_true');p.add_argument('--display-color0-node',help='Exact glTF node with known display-encoded COLOR_0; temporary CPU-only sRGB decode')
    a=p.parse_args(sys.argv[sys.argv.index('--')+1:])
    if not (1 <= a.samples <= 32 and 64 <= a.size <= 2048): raise ValueError('Unsupported private review sampling or resolution')
    reg=json.loads(a.registration.read_text())
    if reg.get('axes','gltf') != 'gltf':raise ValueError('Cycles review requires native glTF +Y up, +Z forward')
    scale=reg['scale_px_per_model_unit'];forward,lateral,up=reg['origin_forward_lateral_up']
    if not math.isfinite(scale) or scale <= 0:raise ValueError('Invalid camera scale')
    with a.mesh.open('rb') as fh:
        if a.mesh.suffix.lower()=='.glb':
            magic,version,_,jlen,tag=struct.unpack('<4sIII4s',fh.read(20))
            if magic!=b'glTF' or version!=2 or tag!=b'JSON':raise ValueError('Expected glTF 2.0 binary')
            spec=json.loads(fh.read(jlen))
        else:spec=json.load(fh)
    for resource in spec.get('buffers',[])+spec.get('images',[]):
        if 'uri' in resource and not resource['uri'].startswith('data:'):raise ValueError('Use self-contained glTF; external images/buffers are outside this review')
    if any('skin' in n for n in spec.get('nodes',[])) or any(p.get('targets') for m in spec.get('meshes',[]) for p in m['primitives']):raise ValueError('Supply the actual resolved static mesh/pose')
    out=a.out.resolve();out.mkdir(exist_ok=False,parents=True)
    bpy.ops.wm.read_factory_settings(use_empty=True);scene=bpy.context.scene
    bpy.ops.import_scene.gltf(filepath=str(a.mesh.resolve()),import_pack_images=True)
    transfer=decode_display_color0(spec,a.display_color0_node) if a.display_color0_node else None
    scene.render.engine='CYCLES';scene.cycles.device='CPU';scene.cycles.samples=a.samples;scene.cycles.use_denoising=False;scene.cycles.use_adaptive_sampling=False
    scene.render.threads_mode='FIXED';scene.render.threads=4;scene.render.film_transparent=True;scene.cycles.transparent_max_bounces=24;scene.cycles.max_bounces=3
    scene.render.resolution_x=scene.render.resolution_y=a.size;scene.render.resolution_percentage=100
    scene.render.image_settings.file_format='PNG';scene.render.image_settings.color_mode='RGBA';scene.render.image_settings.color_depth='8';scene.render.dither_intensity=0
    scene.view_settings.view_transform='Standard'
    world=bpy.data.worlds.new('Review neutral world');scene.world=world
    if not world.node_tree:world.use_nodes=True
    bg=world.node_tree.nodes['Background'];bg.inputs[0].default_value=(1,1,1,1);bg.inputs[1].default_value=.85
    sun=bpy.data.lights.new('Fixed soft key','SUN');sun.energy=1.25;sun.angle=.6
    lamp=bpy.data.objects.new('Fixed soft key',sun);scene.collection.objects.link(lamp);lamp.rotation_euler=Vector((-.4,.6,-1)).to_track_quat('-Z','Y').to_euler()
    cam=bpy.data.cameras.new('Registered orthographic');obj=bpy.data.objects.new(cam.name,cam);scene.collection.objects.link(obj);scene.camera=obj
    cam.type='ORTHO';cam.ortho_scale=a.size/scale;cam.clip_start=.001;cam.clip_end=1000
    o=Vector((lateral,-forward,up));dist=max(8.,8*cam.ortho_scale)
    result={};angles={'front':0} if a.fixture else {'front':0,'front-oblique':45,'rear-oblique':135,'back':180}
    for name,yaw in angles.items():
        ang=math.radians(yaw);obj.location=o+dist*Vector((math.sin(ang),-math.cos(ang),0));obj.rotation_euler=(o-obj.location).to_track_quat('-Z','Y').to_euler();bpy.context.view_layer.update()
        err=0.
        for xx,yy,zz in [(0,0,0),(.12,-.13,.22),(-.19,.21,-.14)]:
            pt=o+Vector((xx,-zz,yy));uv=world_to_camera_view(scene,obj,pt)
            actual=(uv.x*a.size,(1-uv.y)*a.size);expected=(a.size/2+scale*(math.cos(ang)*xx-math.sin(ang)*zz),a.size/2-scale*yy)
            err=max(err,math.dist(actual,expected))
        if err>.005:raise ValueError(f'Camera registration mismatch at {yaw}: {err}px')
        scene.render.filepath=str(out/(name+'.png'));bpy.ops.render.render(write_still=True);result[name]={'yaw':yaw,'max_camera_error_px':err}
    (out/'material-render.json').write_text(json.dumps({'gltf':a.mesh.name,'engine':'Blender Cycles CPU, actual imported glTF materials','blender':bpy.app.version_string,'samples':a.samples,'image_size':a.size,'cameras':result,'display_color0_preview':transfer},indent=2))
if __name__=='__main__': main()
