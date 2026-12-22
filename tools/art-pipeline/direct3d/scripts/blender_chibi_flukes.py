"""Blender CPU fixture for the rejected/accepted-by-projection isolated fluke-pair hypothesis. Does not join a body, edit a prior or imply motion-art approval."""
import sys,json,math
from pathlib import Path
import bpy,bmesh,numpy as np
from mathutils import Vector,Quaternion
from mathutils.bvhtree import BVHTree
sys.path.insert(0,str(Path(__file__).resolve().parent))
from write_colored_glb import write

def run(out):
    data=np.load(out/'fluke-array.npz');V,F,C=(data[k] for k in ('positions','faces','colour'));rec=json.loads((out/'construction.json').read_text());ids=rec['landmark_ids'];W=rec['full_transverse_span']
    B=lambda v:np.column_stack([v[:,0],-v[:,2],v[:,1]])
    G=lambda v:np.column_stack([v[:,0],v[:,2],-v[:,1]])
    pts=B(V);bpy.ops.wm.read_factory_settings(use_empty=True)
    me=bpy.data.meshes.new('Q_New_Distal_Flukes');me.from_pydata(pts.tolist(),[],F.tolist());me.update()
    if me.validate(clean_customdata=False):raise RuntimeError('Neutral geometry required non-explicit repairs')
    obj=bpy.data.objects.new('Q_New_Distal_Flukes',me);bpy.context.collection.objects.link(obj)
    for f in me.polygons:f.use_smooth=True
    bm=bmesh.new();bm.from_mesh(me);err=[sum(not e.is_manifold for e in bm.edges),sum(not e.is_contiguous for e in bm.edges)];bm.free()
    if err!=[0,0]:raise ValueError('Fixture requires a closed consistent surface')
    arm=bpy.data.armatures.new('Q_Fluke_Sections');rig=bpy.data.objects.new('Q_Fluke_Sections',arm);bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active=rig;rig.select_set(True);bpy.ops.object.mode_set(mode='EDIT')
    base=arm.edit_bones.new('Fork_fixed');lmid=np.mean([pts[d['root_vertex']] for d in ids.values()],axis=0)
    base.head=Vector(lmid+np.array([0,0,.1]));base.tail=Vector(lmid)
    ends={};axes={}
    for tag,n in ids.items():
        h=pts[n['root_vertex']];t=pts[n['tip_vertices']].mean(0);ends[tag]=(h,t)
        mid=h+.52*(t-h);a=arm.edit_bones.new(tag+'_base');a.head=Vector(h);a.tail=Vector(mid);a.parent=base
        b=arm.edit_bones.new(tag+'_end');b.head=Vector(mid);b.tail=Vector(t);b.parent=a;b.use_connect=True
        # Rotate each wing toward specimen dorsal -Y BLENDER, not opposite world signs from left/right.
        axes[tag]=Vector(t-h).cross(Vector((0,-1,0))).normalized()
    bpy.ops.object.mode_set(mode='OBJECT')
    smo=lambda u:np.clip(u,0,1)**2*(3-2*np.clip(u,0,1))
    gs={key:obj.vertex_groups.new(name=key) for key in ['Fork_fixed']+[tag+'_'+kind for tag in ids for kind in ('base','end')]}
    allw={k:np.zeros(len(pts)) for k in gs};allw['Fork_fixed'][:]=1.
    for tag,(h,t) in ends.items():
        u=(pts[:,0]-h[0])/(t[0]-h[0]);w=smo((u+.05)/.37);bend=smo((u-.35)/.40)
        allw[tag+'_base']=w*(1-bend);allw[tag+'_end']=w*bend;allw['Fork_fixed']-=w
    mat=np.stack(list(allw.values()),axis=1)
    if np.abs(mat.sum(1)-1).max()>1e-6 or mat.min()<-1e-6:raise ValueError('Invalid signed weight overlap')
    for k,x in allw.items():
        for i in np.flatnonzero(x>1e-8):gs[k].add([int(i)],float(x[i]),'REPLACE')
    md=obj.modifiers.new('Fluke_fixture','ARMATURE');md.object=rig
    neutral=np.cross(pts[F[:,1]]-pts[F[:,0]],pts[F[:,2]]-pts[F[:,0]]);area=np.linalg.norm(neutral,axis=1)
    if area.min()<=1e-12:raise ValueError('Degenerate surface')
    vol=lambda v:float(np.einsum('ij,ij->i',v[F[:,0]],np.cross(v[F[:,1]],v[F[:,2]])).sum()/6)
    v0=vol(pts)
    if v0<=0:raise ValueError('Invalid signed volume')
    central=np.abs(pts[:,0])<.07*W
    report={'blender':bpy.app.version_string,'closed_nonmanifold_inconsistent_edges':err,'neutral_signed_volume_H3':v0,
       'fixture':'One fixed fork and two connected independently weighted 7+5-degree bones per side. Pose deltas around each blade chord crossed with the specimen dorsal axis; no dynamics or pelvis.',
       'poses':{}}
    for pose,sg in [('neutral',(0,0)),('both_dorsal',(1,1)),('both_ventral',(-1,-1)),('opposed',(1,-1))]:
        for pb in rig.pose.bones:pb.rotation_mode='QUATERNION';pb.rotation_quaternion=Quaternion()
        for tag,sign in zip(('x_plus','x_minus'),sg):
            for end,a in [('base',7),('end',5)]:
                pb=rig.pose.bones[tag+'_'+end];pb.rotation_quaternion=Quaternion(pb.bone.matrix_local.to_quaternion().inverted()@axes[tag],math.radians(sign*a))
        bpy.context.view_layer.update();ob=obj.evaluated_get(bpy.context.evaluated_depsgraph_get());m=ob.to_mesh()
        arr=np.asarray([tuple(v.co) for v in m.vertices],dtype='f4');ob.to_mesh_clear();cur=G(arr)
        n=np.cross(arr[F[:,1]]-arr[F[:,0]],arr[F[:,2]]-arr[F[:,0]]);rat=np.linalg.norm(n,axis=1)/area
        tree=BVHTree.FromPolygons(arr.tolist(),F.tolist(),all_triangles=True);hits=[]
        for i,j in tree.overlap(tree):
            if i<j and not np.isin(F[i],F[j]).any():hits.append([int(i),int(j)])
        anchors={};deltas={}
        for tag,k in ids.items():
            h=cur[k['root_vertex']];t=cur[k['tip_vertices']].mean(0);d=t-V[k['tip_vertices']].mean(0)
            anchors[tag]={'root_xyz':h.tolist(),'tip_xyz':t.tolist()};deltas[tag]=np.round(d,5).tolist()
        report['poses'][pose]={'nonadjacent_self_intersection_pairs':len(hits),'first_two_pairs':hits[:2],'faces_reversed_against_rest':int(np.sum((n*neutral).sum(1)<0)),
           'area_ratio_min_p01_p99_max':np.round(np.percentile(rat,[0,1,99,100]),5).tolist(),'volume_ratio':round(vol(arr)/v0,5),
           'central_anchor_max_displacement_H':round(float(np.linalg.norm(arr[central]-pts[central],axis=1).max()),8),'tip_delta_xyz_H':deltas}
        if pose!='neutral':
            write(out/('flukes-'+pose+'.glb'),cur,F,C)
            (out/(pose+'-landmarks.json')).write_text(json.dumps({'source':'December_Q_hypothesis_pair','leaf_landmarks':anchors,
                'neutral_full_transverse_span':W,'dorsal_axis':[0,0,1]},indent=2)+chr(10))
    (out/'leaf-deformation.json').write_text(json.dumps(report,indent=2)+chr(10));print(json.dumps(report['poses']))
if __name__=='__main__':run(Path(sys.argv[sys.argv.index('--')+1]))
