"""Read the accepted standing Chibi .blend without saving it. Extract neutral evaluated shapes and retain real shader views."""
from pathlib import Path
import sys,json,math,argparse
import bpy,numpy as np
from mathutils import Matrix, Vector
args=argparse.ArgumentParser();args.add_argument('--out',type=Path,required=True);args.add_argument('--scripts',type=Path,default=Path(__file__).resolve().parent);args.add_argument('--render',action='store_true');args.add_argument('--local-sections',type=Path,help='Render additional registered tail-only views from the real Blender shader.')
a=args.parse_args(sys.argv[sys.argv.index('--')+1:]);O=a.out;O.mkdir(exist_ok=True,parents=True)
sys.path.insert(0,str(a.scripts));from write_colored_glb import write
sc=bpy.context.scene;tail=bpy.data.objects.get('Aqua Q reference caudal skin')
if tail is None:raise ValueError('The original independently named Q caudal skin was not found.')
rig=next(m.object for m in tail.modifiers if m.type=='ARMATURE')
sc.frame_set(1);bpy.context.view_layer.update()
def pure_transparent(mat):
    if not mat or not mat.node_tree:return False
    tree=mat.node_tree;out=tree.get_output_node('CYCLES')
    if not out or not out.inputs['Surface'].is_linked:return False
    def transparent(node):
        if node.type=='BSDF_TRANSPARENT':return True
        if node.type in ('MIX_SHADER','ADD_SHADER'):
            refs=[s.links[0].from_node for s in node.inputs if s.type=='SHADER' and s.is_linked]
            return len(refs)==2 and all(transparent(k) for k in refs)
        return False
    return transparent(out.inputs['Surface'].links[0].from_node)
hidden_slots=set()
def data(obj,faces=False,visible_faces=False):
    ob=obj.evaluated_get(bpy.context.evaluated_depsgraph_get());m=ob.to_mesh();x=np.empty(len(m.vertices)*3,'f4');m.vertices.foreach_get('co',x)
    T=np.array(ob.matrix_world);x=(x.reshape(-1,3)@T[:3,:3].T+T[:3,3]).astype('f4')
    f=None
    if faces:
        m.calc_loop_triangles();f=np.empty(len(m.loop_triangles)*3,np.int32);m.loop_triangles.foreach_get('vertices',f);f=f.reshape(-1,3)
        if visible_faces:
            slots=[i for i,mat in enumerate(m.materials) if pure_transparent(mat)]
            if slots:
                mi=np.empty(len(f),np.int32);m.loop_triangles.foreach_get('material_index',mi)
                hidden_slots.update(m.materials[i].name for i in slots)
                f=f[~np.isin(mi,slots)]
                ids,inv=np.unique(f,return_inverse=True);x=x[ids];f=inv.reshape(-1,3)
    ob.to_mesh_clear();return x,f
def G(v):return np.column_stack([v[:,0],v[:,2],-v[:,1]])
p0,_=data(tail);rig.data.pose_position='REST';bpy.context.view_layer.update();bounds=[]
for ob in sc.objects:
    if ob.type!='MESH' or ob.hide_render or not ob.visible_get() or not ob.visible_camera:continue
    x,f=data(ob,True,True)
    if not len(x) or not len(f):continue
    bounds.append((x.min(0),x.max(0)))
lo=np.min([b[0] for b in bounds],axis=0);hi=np.max([b[1] for b in bounds],axis=0)
H=float(hi[2]-lo[2]);center=(lo+hi)*.5
tv,tf=data(tail,True);attr=tail.data.color_attributes['Q direct pigment'];cv=np.empty(len(tv)*4,'f4');attr.data.foreach_get('color',cv);cv=cv.reshape(-1,4)
write(O/'old-tail-attribute.glb',G(tv),tf,cv[:,:3]);W=float(np.ptp(tv[:,0]))
anchors={}
for bone in ['Q fluke.L','Q fluke.R']:
 b=rig.data.bones[bone];head=np.array(rig.matrix_world@b.head_local);h=G(head[None])[0]
 sign=1 if h[0]>0 else -1;tip=tv[sign*tv[:,0]>=max(sign*tv[:,0])-.002*W]
 anchors['x_plus' if sign>0 else 'x_minus']={'bone':bone,'root_xyz':h.tolist(),'tip_xyz':G(tip).mean(0).tolist(),'tip_band_n':len(tip)}
rec={'file_bytes':Path(bpy.data.filepath).stat().st_size,'blender':bpy.app.version_string,'stance':'Actual evaluated full mesh in armature REST, source opened read-only; x right, y up, z towards front in exported coordinates.',
    'frame1_to_rest_max_caudal_vertex_shift_over_H':float(np.linalg.norm(tv-p0,axis=1).max()/H),'full_visible_height':H,
    'floor_y':float(lo[2]),'body_bbox_center_xyz':G(center[None])[0].tolist(),'tail_transverse_span':W,
    'fully_transparent_slots_excluded':sorted(hidden_slots),'visible_mesh_objects':len(bounds),'tail_vertices':len(tv),'tail_triangles':len(tf),'leaf_landmarks':anchors}
(O/'prior-frame.json').write_text(json.dumps(rec,indent=2)+'\n');print('PRIOR FRAME',json.dumps(rec))
if not a.render:sys.exit(0)
initial_hidden={ob.name:ob.hide_render for ob in sc.objects if ob.type=='MESH'}
# Neutral materials from their own node trees, including packed textures. Do not substitute Q direct pigment for the final material.
sc.render.engine='CYCLES';sc.cycles.device='CPU';sc.cycles.samples=4;sc.cycles.use_denoising=False;sc.render.threads_mode='FIXED';sc.render.threads=4
sc.render.resolution_x=sc.render.resolution_y=512;sc.render.resolution_percentage=100;sc.render.film_transparent=True
sc.render.image_settings.file_format='PNG';sc.render.image_settings.color_mode='RGBA';sc.render.image_settings.color_depth='8'
sc.view_settings.view_transform='Standard';sc.view_settings.look='None';sc.view_settings.exposure=0;sc.view_settings.gamma=1
sc.render.use_compositing=False;sc.render.use_sequencer=False
if sc.world is None:sc.world=bpy.data.worlds.new('Reference QA studio')
sc.world.use_nodes=True
bg=sc.world.node_tree.nodes.get('Background')
if bg:bg.inputs['Color'].default_value=(.8,.8,.8,1);bg.inputs['Strength'].default_value=.5
for old in sc.objects:
 if old.type=='LIGHT':old.hide_render=True
camdat=bpy.data.cameras.new('Bounded QA camera');cam=bpy.data.objects.new('Bounded QA camera',camdat);sc.collection.objects.link(cam);sc.camera=cam;camdat.type='ORTHO';camdat.clip_start=.005;camdat.clip_end=50
def light(name,xyz,power,size):
 d=bpy.data.lights.new(name,'AREA');d.energy=power;d.shape='DISK';d.size=size*H;o=bpy.data.objects.new(name,d);sc.collection.objects.link(o)
 o.location=Vector(center)+Vector(xyz)*H;o.rotation_euler=(Vector(center)-o.location).to_track_quat('-Z','Y').to_euler()
light('QA broad key',(-1.7,-2.,2.4),85*H**2,2.2);light('QA broad fill',(1.3,1.4,1.5),52*H**2,2.5)
def shot(name,az,el,focus,span,dirname):
 az,el=np.deg2rad([az,el]);unit=np.array([np.sin(az)*np.cos(el),-np.cos(az)*np.cos(el),np.sin(el)])
 target=Vector(focus);cam.location=target+Vector(unit)*3*H;cam.rotation_euler=(target-cam.location).to_track_quat('-Z','Y').to_euler();camdat.ortho_scale=float(span)
 d=O/dirname;d.mkdir(exist_ok=True);sc.render.filepath=str((d/(name+'.png')).resolve());bpy.ops.render.render(write_still=True)
for name,az,el in [('side',90,0),('rear3q',135,0),('under',135,-28)]:shot(name,az,el,center,H/.86,'old-body-original-material')
for ob in sc.objects:
 if ob.type=='MESH' and ob!=tail:ob.hide_render=True

if a.local_sections:
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    from review_chibi_prior import axes, LEAF_CAMERAS
    spec=json.loads(a.local_sections.read_text())
    if spec['source']!='accepted_standing_C2' or not np.isclose(float(spec['full_fluke_span_source_units']),W):
        raise ValueError('Need the accepted source’s OWN physical fluke-section receipt.')
    b=np.array(spec['orthonormal_frame_xyz_columns']);g=np.array(spec['local_focus'])
    def to_bl(q):return np.array([q[0],-q[2],q[1]])
    focus=Vector(to_bl(g));camdat.ortho_scale=W/.76
    d=O/'old-tail-local-material';d.mkdir(exist_ok=True)
    for name,az,el in LEAF_CAMERAS:
        r,u,f=[to_bl(b@q) for q in axes(az,el)]
        cam.location=focus+Vector(f)*(3*H)
        cam.rotation_euler=Matrix((r,u,f)).transposed().to_euler()
        sc.render.filepath=str((d/(name+'.png')).resolve());bpy.ops.render.render(write_still=True)

# A Blender scene may contain texture-cut hair cards. Keep each original transparency mix in the
# neutral material pass; flat GLB clay alone would make holes/cards artificially opaque.
for ob in sc.objects:
    if ob.type=='MESH':ob.hide_render=initial_hidden[ob.name]
def clay_materials():
    mats={s.material for ob in sc.objects if ob.type=='MESH' and not ob.hide_render and ob.visible_get() for s in ob.material_slots if s.material}
    for m in mats:
        if not m.node_tree:continue
        tree=m.node_tree;out=tree.get_output_node('CYCLES')
        if out is None or not out.inputs['Surface'].links:continue
        d=tree.nodes.new('ShaderNodeBsdfDiffuse');d.inputs['Color'].default_value=(.63,.62,.58,1.);d.inputs['Roughness'].default_value=.6
        def replace(sock):
            if not sock.links:return
            frm=sock.links[0].from_node
            if frm.type in ('MIX_SHADER','ADD_SHADER'):
                for inp in frm.inputs:
                    if inp.type=='SHADER':replace(inp)
            elif frm.type=='BSDF_TRANSPARENT':return
            elif frm.type in ('EMISSION','BSDF_PRINCIPLED'):
                if frm.type=='BSDF_PRINCIPLED' and (frm.inputs['Alpha'].links or frm.inputs['Alpha'].default_value<.999):
                    raise ValueError('Handle conditional Principled alpha in this material before using the neutral pass: '+m.name)
                tree.links.new(d.outputs[0],sock)
            else:raise ValueError('Unknown material closure: '+frm.type)
        replace(out.inputs['Surface'])
clay_materials()
for name,az,el in [('side',90,0),('rear3q',135,0),('under',135,-28)]:shot(name,az,el,center,H/.86,'old-body-opacity-clay')
