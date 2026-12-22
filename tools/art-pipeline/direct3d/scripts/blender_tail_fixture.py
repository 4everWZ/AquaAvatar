"""Save the bare localized tail in Blender; reopen it and stress-test a disposable five-bone fixture."""
from pathlib import Path
import sys,json,math,argparse
import bpy,bmesh
from mathutils import Vector,Quaternion
from mathutils.bvhtree import BVHTree
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parent));from write_colored_glb import write
opts=argparse.ArgumentParser();opts.add_argument('out',type=Path);opts.add_argument('--weights',choices=('legacy','right_span'),default='legacy');opts.add_argument('--probe-dir',type=Path);opts.add_argument('--reuse-saved-static',action='store_true');opts.add_argument('--rest-bones-from',type=Path,help='Read an earlier measured fixture to keep rest-bone endpoints fixed across topology changes.')
opts.add_argument('--record-collision-examples',action='store_true',help='Record at most four crossed non-neighbour face index pairs for a failed mesh.')
args=opts.parse_args(sys.argv[sys.argv.index('--')+1:]);out=args.out;probe=args.probe_dir or out;probe.mkdir(exist_ok=True,parents=True);a=np.load(out/'candidate-array.npz');vg=a['positions'];fc=a['faces'];clr=a['colour'];u=a['u'];dx=a['dx'];H=float(vg[:,1].max()-vg[:,1].min())
B=lambda v:np.stack([v[:,0],-v[:,2],v[:,1]],1)
G=lambda v:np.stack([v[:,0],v[:,2],-v[:,1]],1)
v=B(vg);bpy.ops.wm.read_factory_settings(use_empty=True)
me=bpy.data.meshes.new('AquaTailExterior');me.from_pydata(v.tolist(),[],fc.tolist());me.update()
changed=me.validate(clean_customdata=False);assert not changed,'Blender changed mesh on validate'
ob=bpy.data.objects.new('Mature_Tail_Retopo',me);bpy.context.collection.objects.link(ob)
for f in me.polygons:f.use_smooth=True
att=me.color_attributes.new(name='COLOR_0',type='FLOAT_COLOR',domain='POINT');rgba=np.column_stack([clr,np.ones(len(clr))]).astype('f4');att.data.foreach_set('color',rgba.ravel())
mat=bpy.data.materials.new('AquaTail_Reference_Dorsum');mat.use_nodes=True;nodes=mat.node_tree.nodes;nodes.clear();vert=nodes.new('ShaderNodeVertexColor');vert.layer_name='COLOR_0';sh=nodes.new('ShaderNodeEmission');sh.inputs['Strength'].default_value=1.;ot=nodes.new('ShaderNodeOutputMaterial');mat.node_tree.links.new(vert.outputs['Color'],sh.inputs['Color']);mat.node_tree.links.new(sh.outputs['Emission'],ot.inputs['Surface']);ob.data.materials.append(mat)
bpy.context.view_layer.objects.active=ob;ob.select_set(True);bpy.context.scene.view_settings.view_transform='Standard'
blend=out/'Aqua-Mature-Tail.blend';bpy.context.preferences.filepaths.save_version=0
if not args.reuse_saved_static:bpy.ops.wm.save_as_mainfile(filepath=str(blend))
bpy.ops.wm.open_mainfile(filepath=str(blend));ob=bpy.data.objects['Mature_Tail_Retopo'];me=ob.data;assert len(me.vertices)==len(v) and not ob.modifiers
bm=bmesh.new();bm.from_mesh(me);bad_edges=sum(not e.is_manifold for e in bm.edges);bad_wind=sum(not e.is_contiguous for e in bm.edges);bm.free()
def self_cross(vertices):
 tree=BVHTree.FromPolygons(vertices.tolist(),fc.tolist(),all_triangles=True,epsilon=0.0)
 pairs=sorted((int(i),int(j)) for i,j in tree.overlap(tree) if i<j and not np.isin(fc[i],fc[j]).any())
 self_cross.examples=pairs[:4]
 return len(pairs)
def measure(vv,orig):
 q=vv[fc];q0=orig[fc];n=np.cross(q[:,1]-q[:,0],q[:,2]-q[:,0]);n0=np.cross(q0[:,1]-q0[:,0],q0[:,2]-q0[:,0]);A=np.linalg.norm(n,axis=1);A0=np.linalg.norm(n0,axis=1);rr=A/np.maximum(A0,1.e-20);dist=np.linalg.norm(vv-orig,axis=1)/H
 def reg(mask):return round(float(np.max(dist[mask])),5) if mask.any() else None
 return {'nonadjacent_BVH_pairs':self_cross(vv),'min_triangle_area_over_H2':float(A.min()/2/H**2),'area_ratio_min_p01_p99_max':[round(float(x),5) for x in np.percentile(rr,[0,1,99,100])],'relative_normal_dot_below_zero':int((np.sum(n*n0,axis=1)<0).sum()),'max_displacement_over_H':round(float(dist.max()),5),'upper_root_max_motion':reg(u<.15),'left_distal_max_motion':reg((u>.85)&(dx<-.2)),'right_distal_max_motion':reg((u>.85)&(dx>.2))}
def center(fr):
 ii=np.argsort(abs(u-fr))[:max(22,int(len(v)*.012))];q=v[ii];return Vector(((q.min(0)+q.max(0))/2).tolist())
def endpoint(r):
 i=np.argmax((1 if r else -1)*dx-.4*abs(u-.91));return Vector(v[i])
arm=bpy.data.armatures.new('Temporary_Fixture');rig=bpy.data.objects.new('Temporary_Fixture',arm);bpy.context.collection.objects.link(rig);bpy.context.view_layer.objects.active=rig;rig.select_set(True);bpy.ops.object.mode_set(mode='EDIT')
fixed_bones=json.loads(args.rest_bones_from.read_text())['same_reference_rest_bones'] if args.rest_bones_from else None
for name,h,t,parent in [('Upper',center(.03),center(.39),None),('Mid',center(.39),center(.62),'Upper'),('Peduncle',center(.62),center(.765),'Mid'),('Fluke_L',center(.765),endpoint(False),'Peduncle'),('Fluke_R',center(.765),endpoint(True),'Peduncle')]:
 if fixed_bones: h,t=(Vector(q) for q in fixed_bones[name])
 b=arm.edit_bones.new(name);b.head=h;b.tail=t
 if parent:b.parent=arm.edit_bones[parent]
bpy.ops.object.mode_set(mode='OBJECT')
sm=lambda x:np.clip(x,0,1)**2*(3-2*np.clip(x,0,1))
f=sm((u-.70)/.14)*sm((abs(dx)-.01)/.18);prior=f.copy()
if args.weights=='right_span':
 # The outer blade sweeps *up* into a smaller axial u: legacy height gating leaves its outer crest only half attached.
 # Blend by lateral fluke span beyond the observed half-neck width (.07H); far-right blade joins the same rigid target.
 span=sm((dx-.07)/.16)*sm((u-.67)/.08);f=f+(1-f)*span
s1=sm((u-.22)/.24);s2=sm((u-.47)/.20)
w=np.column_stack([(1-s1)*(1-f),s1*(1-s2)*(1-f),s1*s2*(1-f),f*(dx<0),f*(dx>=0)]);assert abs(w.sum(1)-1).max()<1e-6
for j,name in enumerate(['Upper','Mid','Peduncle','Fluke_L','Fluke_R']):
 grp=ob.vertex_groups.new(name=name)
 for i in np.flatnonzero(w[:,j]>1e-7):grp.add([int(i)],float(w[i,j]),'REPLACE')
mod=ob.modifiers.new('Temporary_Fixture','ARMATURE');mod.object=rig
axisX=Vector((1,0,0));axisY=Vector((0,1,0))
probes={'neutral':{},'shaft_bend':{'Mid':(axisX,14),'Peduncle':(axisX,-8)},'right_leaf':{'Fluke_R':(axisY,-12)}}
result={'weights_policy':args.weights,'active_leaf_weight_only_increases':bool(np.min(f-prior)>=-1e-7),'left_weight_maxdelta':float(np.max(abs(f-prior)[dx<=0])),'fully_attached_tip_weight_maxdelta':float(np.max(abs(f-prior)[(dx>.20)&(prior>.999)])),'same_reference_rest_bones':{b.name:[list(b.head_local),list(b.tail_local)] for b in arm.bones},'blender':bpy.app.version_string,'saved_blend_mesh_only':True,'saved_glb_separately_checked':True,'mesh_vertices':len(v),'triangles':len(fc),'blender_nonmanifold_edges':bad_edges,'blender_inconsistent_edges':bad_wind,'weight_sum_max_error':float(abs(w.sum(1)-1).max()),'fixture':'Temporary only; isolated linear blend skinning, no pelvis, production weights or runtime.','poses':{}}
for pname,rots in probes.items():
 for pb in rig.pose.bones:
  pb.rotation_mode='QUATERNION';pb.rotation_quaternion=Quaternion()
 for name,(axis,deg) in rots.items():
  pb=rig.pose.bones[name];local_axis=pb.bone.matrix_local.to_quaternion().inverted()@axis
  pb.rotation_quaternion=Quaternion(local_axis,math.radians(deg))
 bpy.context.view_layer.update();eo=ob.evaluated_get(bpy.context.evaluated_depsgraph_get());mm=eo.to_mesh();vv=np.array([tuple(x.co) for x in mm.vertices]);eo.to_mesh_clear()
 result['poses'][pname]=measure(vv,v)
 if args.record_collision_examples:result['poses'][pname]['example_nonadjacent_face_pairs']=self_cross.examples
 if pname!='neutral':write(probe/('fixture-'+pname+'.glb'),G(vv),fc,clr)
(probe/'blender-audit.json').write_text(json.dumps(result,indent=2)+'\n');print(json.dumps(result))
