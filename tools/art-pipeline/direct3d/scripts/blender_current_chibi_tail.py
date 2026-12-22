"""Local skinned caudal-only Blender fixture; eight posed mesh readbacks and geometric support against a plane."""
import sys,math,json
from pathlib import Path
import bpy,numpy as np
from mathutils import Vector,Quaternion
from mathutils.bvhtree import BVHTree
sys.path.insert(0,str(Path(__file__).resolve().parent))
from write_colored_glb import write
from measure_chibi_leaf_prior import sections,ring_stats

def B(v):return np.stack((v[...,0],-v[...,2],v[...,1]),axis=-1)
def G(v):return np.stack((v[...,0],v[...,2],-v[...,1]),axis=-1)
def smooth(x):x=np.clip(x,0,1);return x*x*(3-2*x)
def volume(v,f):return float(np.einsum('ij,ij->i',v[f[:,0]],np.cross(v[f[:,1]],v[f[:,2]])).sum()/6)
def surface_check(v,f):
    directed=np.vstack((f[:,[0,1]],f[:,[1,2]],f[:,[2,0]]))
    e,i,n=np.unique(np.sort(directed,axis=1),axis=0,return_inverse=True,return_counts=True)
    winding=np.zeros(len(e),'i4');np.add.at(winding,i,np.where(directed[:,0]<directed[:,1],1,-1))
    parent=list(range(len(v)))
    def root(k):
        while parent[k]!=k:parent[k]=parent[parent[k]];k=parent[k]
        return k
    for a,b in e:
        a=root(a);b=root(b)
        if a!=b:parent[b]=a
    return {'vertices':len(v),'triangles':len(f),'edges':len(e),'bad_incidence_edges':int(np.sum(n!=2)),'bad_winding_edges':int(np.sum(winding!=0)),'connected_components':len({root(k) for k in range(len(v))}),'euler':len(v)-len(e)+len(f)}
def transverse(v,f,V,ids):
    # Plane follows the corresponding deformed root and tip, all quantities in neutral full span.
    records={}
    for tag,(root,tip) in ids.items():
        a=v[root].mean(0);b=v[tip].mean(0);nn=(b-a)/np.linalg.norm(b-a)
        rows=[]
        for s in (.25,.50,.75):
            pt=a+s*(b-a);cuts=sections(v,f,pt,nn,1.)
            # There can also be a section of the shaft high over the requested leaf. Match only
            # components below the measured gap from the mid-shaft; prefer nearest physical loop.
            ranked=sorted([c for c in cuts if c['span']>.015],key=lambda c:np.linalg.norm(c['q'].mean(0)-pt))
            row={'t':s,'all_substantial_components':len(ranked),'valid':False,'paired_mid_depth_W':None}
            rows.append(row)
            if not ranked:continue
            c=ranked[0];row['index_closed']=bool(c['closed']);row['distance_to_landmark_W']=round(float(np.linalg.norm(c['q'].mean(0)-pt)),4)
            if (not c['closed']) or np.linalg.norm(c['q'].mean(0)-pt)>.30:continue
            rr,reason=ring_stats(c['q'],pt,nn,1.,np.array((0.,1.,0.)))
            if not rr:row['why']=reason;continue
            q=rr['paired_chord_depths'];row.update(paired_mid_depth_W=q[1]['paired_depth_over_span'],three_ray_depths_W=[u['paired_depth_over_span'] for u in q],chord_W=rr['leading_trailing_size_over_span'],valid=all(x['hits']==2 for x in q))
        records[tag]=rows
    return records
def run(out):
    d=np.load(out/'source-array.npz');V,F,C,h,x=(d[k] for k in ['positions','faces','colour','rear_h','abs_lateral']);F=np.asarray(F,dtype=int)
    window=np.array([0.,.27,.52,.71,.84,.91]);body=[]
    for t in window:
        kernel=(np.abs(V[:,0])<.08)&(np.abs(h-t)<.035)
        if not kernel.any():
            target=np.abs(h-t)+np.abs(V[:,0]);ix=np.argsort(target)[:11];samples=V[ix]
        else:samples=V[kernel]
        body.append([0.,V[:,1].max()-t*float(d['rear_height_in_W']),.5*(np.max(samples[:,2])+np.min(samples[:,2]))])
    body=np.array(body);ids={}
    # Material patches at fixed neutral material coordinates (stable in all Blender poses).
    for tag,sign in [('left',-1),('right',1)]:
        fsign=sign*V[:,0];tip=np.flatnonzero(fsign>=fsign.max()-.008)
        dist=(fsign-.095)**2+((h-.80)*.82)**2;root=np.argsort(dist)[:14]
        ids[tag]=(root,tip)
    pts=B(V);bpy.ops.wm.read_factory_settings(use_empty=True)
    mesh=bpy.data.meshes.new('Single_shared_closed_tail');mesh.from_pydata(pts.tolist(),[],F.tolist());mesh.update()
    ob=bpy.data.objects.new('Current Chibi · local tail only',mesh);bpy.context.collection.objects.link(ob)
    for poly in mesh.polygons:poly.use_smooth=True
    ca=mesh.color_attributes.new(name='Pigment',type='FLOAT_COLOR',domain='POINT');ca.data.foreach_set('color',np.column_stack((C,np.ones(len(C)))).astype('f4').ravel())
    mat=bpy.data.materials.new('Current source pigment');mat.use_nodes=True;nodes=mat.node_tree.nodes;shader=nodes.get('Principled BSDF');attribute=nodes.new('ShaderNodeVertexColor');attribute.layer_name='Pigment';mat.node_tree.links.new(attribute.outputs['Color'],shader.inputs['Base Color']);shader.inputs['Roughness'].default_value=.55;mesh.materials.append(mat)
    arm=bpy.data.armatures.new('Caudal fixture');rig=bpy.data.objects.new('Independent caudal rig',arm);bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active=rig;rig.select_set(True);bpy.ops.object.mode_set(mode='EDIT')
    labels=['root','upper','lower','ankle','fork'];eb=[];bb=B(body)
    for i,name in enumerate(labels):
        b=arm.edit_bones.new(name);b.head=bb[i];b.tail=bb[i+1]
        if i:b.parent=eb[-1];b.use_connect=True
        eb.append(b)
    for tag,(ir,it) in ids.items():
        a=bb[-1];z=pts[it].mean(0);m=.45*a+.55*z
        b=arm.edit_bones.new(tag+'_root');b.head=a;b.tail=m;b.parent=eb[-1];b.use_connect=True
        c=arm.edit_bones.new(tag+'_tip');c.head=m;c.tail=z;c.parent=b;c.use_connect=True
    bpy.ops.object.mode_set(mode='OBJECT')
    bind=(window[1:]+window[:-1])/2;sigma=.105
    ws=np.exp(-.5*((h[:,None]-bind)/sigma)**2);ws/=ws.sum(1)[:,None]
    wing=smooth((x-.095)/.52)*smooth((h-.61)/.19)
    weights={tag:ws[:,i]*(1-wing) for i,tag in enumerate(labels)}
    for tag,s in [('left',-1),('right',1)]:
        w=wing*(np.sign(V[:,0])==s);end=smooth((x-.48)/.37)
        weights[tag+'_root']=w*(1-end);weights[tag+'_tip']=w*end
    assert np.max(np.abs(np.sum(list(weights.values()),axis=0)-1))<1e-5
    for key,w in weights.items():
        g=ob.vertex_groups.new(name=key)
        for i in np.flatnonzero(w>1e-7):g.add([int(i)],float(w[i]),'REPLACE')
    md=ob.modifiers.new('For actual pose tests','ARMATURE');md.object=rig;md.use_deform_preserve_volume=True
    normal=lambda p:np.cross(p[F[:,1]]-p[F[:,0]],p[F[:,2]]-p[F[:,0]])
    N0=normal(V);a0=np.linalg.norm(N0,axis=1);topology=surface_check(V,F)
    if topology['bad_incidence_edges'] or topology['bad_winding_edges'] or topology['connected_components']!=1 or topology['euler']!=2 or a0.min()<1e-13:raise ValueError(('Invalid topology',topology,float(a0.min())))
    def clear():
        for b in rig.pose.bones:b.rotation_mode='QUATERNION';b.rotation_quaternion=Quaternion();b.location=(0,0,0)
    def rot(k,a,axis):
        b=rig.pose.bones[k];q=Quaternion(b.bone.matrix_local.to_quaternion().inverted()@Vector(axis),math.radians(a));b.rotation_quaternion=q@b.rotation_quaternion
    def eva():
        bpy.context.view_layer.update();dep=bpy.context.evaluated_depsgraph_get();e=ob.evaluated_get(dep);m=e.to_mesh()
        a=np.empty(len(m.vertices)*3,'f4');m.vertices.foreach_get('co',a);e.to_mesh_clear();return G(a.reshape(-1,3)).astype(float)
    def pose(name,degree=1.):
        clear();target=None
        def move(k,val,ax):rot(k,val*degree,ax)
        if name=='stretch_back':
            move('upper',7,(1,0,0));move('lower',5,(1,0,0));move('fork',-15,(1,0,0))
        if name=='lift':
            move('upper',8,(1,0,0));move('lower',12,(1,0,0));move('ankle',14,(1,0,0));move('fork',4,(1,0,0))
        if name.startswith(('balance_','grounded_')):
            s=-1 if name.endswith('_left') else 1
            move('upper',s*5,(0,0,1));move('lower',s*10,(0,0,1));move('ankle',s*8,(0,0,1))
            move('left_root',s*8,(0,1,0));move('right_root',s*8,(0,1,0))
        if name=='soft_support' or name.startswith('grounded_'):
            drop=.027*degree if name=='soft_support' else 0.
            b=rig.pose.bones['root'];b.location=b.bone.matrix_local.to_quaternion().inverted()@Vector((0,0,-drop))
            hard=float(eva()[:,1].min()-V[:,1].min())
            q0={k:rig.pose.bones[k].rotation_quaternion.copy() for k in ('lower','ankle')}
            def check(a):
                for k in q0:rig.pose.bones[k].rotation_quaternion=q0[k].copy()
                rot('lower',a,(1,0,0));rot('ankle',a*.50,(1,0,0))
                return float(eva()[:,1].min()-V[:,1].min())
            left,right=-18.,26.;ql,qr=check(left),check(right)
            if ql*qr>0:raise ValueError(('No support solution',ql,qr))
            for _ in range(15):
                mid=(left+right)/2
                if check(mid)*ql<=0:right=mid
                else:left=mid
            mid=(left+right)/2;gap=check(mid)
            target={'root_drop_W':drop,'before_contact_solve_min_height_W':round(hard,7),'floor_restoration_gap_W':round(gap,7),'lower_bone_degrees':round(mid,4),'ankle_bone_degrees':round(mid/2,4),'constraint':'The same primary pose; two bone rotations solve minimum height against an available plane. No vertex clamp or applied forces.'}
        return eva(),target
    v0=volume(V,F);d0=V[:,1].min();r={'blender':bpy.app.version_string,'geometry_topology':topology,'neutral_signed_volume_W3':v0,'fixture':'9 real Blender bones; dual quaternion skinning, no leg, pelvis, spring or runtime','poses':{}}
    for name in ['neutral','stretch_back','lift','balance_left','balance_right','soft_support','grounded_left','grounded_right']:
        p,contact=pose(name);n=normal(p);rat=np.linalg.norm(n,axis=1)/a0
        tree=BVHTree.FromPolygons(p.tolist(),F.tolist(),all_triangles=True);hits=[]
        for i,j in tree.overlap(tree):
            if i<j and not set(F[i]).intersection(F[j]):hits.append([i,j])
        gap=p[:,1]-d0;tipdelta={tag:np.round((p[it]-V[it]).mean(0),5).tolist() for tag,(_,it) in ids.items()}
        rec={'nonadjacent_self_intersection_pairs':len(hits),'area_ratio_min_p01_p99_max':np.round(np.percentile(rat,[0,1,99,100]),5).tolist(),
             'volume_ratio':round(volume(p,F)/v0,5),'min_height_above_neutral_plane_W':round(float(gap.min()),6),'contact_vertices_within_0p003W':int(np.sum(np.abs(gap)<=.003)),
             'tip_delta_xyz_W':tipdelta,'leaf_sections':transverse(p,F,V,ids)}
        if contact:rec['support_solution']=contact
        r['poses'][name]=rec;write(out/(name+'.glb'),p,F,C)
    sweep=[]
    for value in np.linspace(-1,1,17):
        p,con=pose('grounded_left' if value<0 else 'grounded_right',abs(value))
        sweep.append((value,float(p[:,1].min()-d0),np.array([p[it].mean(0) for _,it in ids.values()])))
    tip=np.array([s[2] for s in sweep]);r['grounded_left_to_right_sweep']={'samples':17,'control_step':.125,'largest_absolute_floor_error_W':round(float(max(abs(s[1]) for s in sweep)),7),
        'maximum_adjacent_tip_step_W':round(float(np.linalg.norm(np.diff(tip,axis=0),axis=2).max()),6),'maximum_second_tip_difference_W':round(float(np.linalg.norm(np.diff(tip,n=2,axis=0),axis=2).max()),6),
        'scope':'17 Blender evaluations along the chosen kinematic interpolation, not continuous-time collision proof.'}
    clear();bpy.context.view_layer.update();bpy.context.preferences.filepaths.save_version=0;bpy.ops.wm.save_as_mainfile(filepath=str(out/'current-chibi-tail.blend'))
    (out/'pose-receipt.json').write_text(json.dumps(r,indent=2)+'\n',encoding='utf-8')
    print(json.dumps({k:[v['nonadjacent_self_intersection_pairs'],v['volume_ratio'],v['min_height_above_neutral_plane_W']] for k,v in r['poses'].items()}))
if __name__=='__main__':run(Path(sys.argv[sys.argv.index('--')+1]).resolve())
