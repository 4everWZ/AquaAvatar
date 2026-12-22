"""Actual Blender linear armature probe on the isolated Chibi shaft. Three poses; no pelvis, flukes or runtime."""
from pathlib import Path
import argparse,json,math,sys

import bmesh,bpy,numpy as np
from mathutils import Vector,Quaternion
from mathutils.bvhtree import BVHTree
sys.path.insert(0,str(Path(__file__).resolve().parent))
from write_colored_glb import write

def main(out):
    a=np.load(out/'shaft-array.npz');V=a['positions'];F=a['faces'];C=a['colour'];ts=a['ts'];n=int(a['nside'])
    # Source glTF +Y up and +Z dorsal -> Blender +Z up and -Y dorsal. Rotation maintains winding.
    B=lambda v:np.column_stack([v[:,0],-v[:,2],v[:,1]])
    G=lambda v:np.column_stack([v[:,0],v[:,2],-v[:,1]])
    v=B(V);xyz=v[:-2].reshape(len(ts),n,3);centres=xyz.mean(1);u=np.r_[np.repeat(ts,n),ts[0],ts[-1]]
    bpy.ops.wm.read_factory_settings(use_empty=True)
    me=bpy.data.meshes.new('Q_MeasuredShaft');me.from_pydata(v.tolist(),[],F.tolist());me.update()
    if me.validate(clean_customdata=False): raise RuntimeError('Unexpected mesh validation repair')
    ob=bpy.data.objects.new('Q_IsolatedShaft',me);bpy.context.collection.objects.link(ob)
    for f in me.polygons: f.use_smooth=True
    attr=me.color_attributes.new(name='COLOR_0',type='FLOAT_COLOR',domain='POINT')
    attr.data.foreach_set('color',np.column_stack([C,np.ones(len(C))]).astype('f4').ravel())
    mat=bpy.data.materials.new('Q_ReferenceColour');mat.use_nodes=True;nodes=mat.node_tree.nodes;nodes.clear()
    vert=nodes.new('ShaderNodeVertexColor');vert.layer_name='COLOR_0';sh=nodes.new('ShaderNodeEmission');ot=nodes.new('ShaderNodeOutputMaterial')
    mat.node_tree.links.new(vert.outputs['Color'],sh.inputs['Color']);mat.node_tree.links.new(sh.outputs['Emission'],ot.inputs['Surface']);ob.data.materials.append(mat)
    bm=bmesh.new();bm.from_mesh(me);bad=int(sum(not e.is_manifold for e in bm.edges));wind=int(sum(not e.is_contiguous for e in bm.edges));bm.free()
    arm=bpy.data.armatures.new('Q_ShaftFixture');rig=bpy.data.objects.new('Q_ShaftFixture',arm);bpy.context.collection.objects.link(rig)
    bpy.context.view_layer.objects.active=rig;rig.select_set(True);bpy.ops.object.mode_set(mode='EDIT')
    landmarks=(.08,.24,.40,.56);names=('Root','Mid','End')
    for j,key in enumerate(names):
        b=arm.edit_bones.new(key);b.head=Vector(centres[np.argmin(abs(ts-landmarks[j]))]);b.tail=Vector(centres[np.argmin(abs(ts-landmarks[j+1]))])
        if j:b.parent=arm.edit_bones[names[j-1]];b.use_connect=True
    bpy.ops.object.mode_set(mode='OBJECT')
    sm=lambda x:np.clip(x,0,1)**2*(3-2*np.clip(x,0,1))
    s1=sm((u-.12)/.22);s2=sm((u-.34)/.19)
    w=np.column_stack([1-s1,s1*(1-s2),s1*s2])
    if np.max(abs(w.sum(1)-1))>1e-6:raise RuntimeError('Weight sum mismatch')
    for j,key in enumerate(names):
        group=ob.vertex_groups.new(name=key)
        for i in np.flatnonzero(w[:,j]>1e-7):group.add([int(i)],float(w[i,j]),'REPLACE')
    mod=ob.modifiers.new('Q_ShaftFixture','ARMATURE');mod.object=rig
    # Save a private research fixture, not the user-facing rig or a runtime export.
    bpy.context.scene.view_settings.view_transform='Standard';bpy.context.preferences.filepaths.save_version=0
    blend=out/'chibi-shaft-fixture.blend';bpy.ops.wm.save_as_mainfile(filepath=str(blend));bpy.ops.wm.open_mainfile(filepath=str(blend))
    ob=bpy.data.objects['Q_IsolatedShaft'];rig=bpy.data.objects['Q_ShaftFixture']
    def tri_norm(q):q=q[F];return np.cross(q[:,1]-q[:,0],q[:,2]-q[:,0])
    def signed_volume(q):q=q[F];return float(np.einsum('ij,ij->i',q[:,0],np.cross(q[:,1],q[:,2])).sum()/6)
    def section_areas(q):
        rings=q[:-2].reshape(len(ts),n,3);ring=rings-rings.mean(1,keepdims=True)
        return .5*np.linalg.norm(np.cross(ring,np.roll(ring,-1,axis=1)).sum(1),axis=1)
    neutral=tri_norm(v);areas=np.linalg.norm(neutral,axis=1);vol=signed_volume(v);cross0=section_areas(v)
    if vol<=0 or areas.min()<=1.e-12:raise RuntimeError('Wrong winding, volume or degenerate neutral triangles')
    poses={'neutral':None,'sway_left':((0,1,0),-7.,-5.),'sway_right':((0,1,0),7.,5.),'lift':((1,0,0),7.,5.)}
    receipt={'blender':bpy.app.version_string,'fixture':'Three real connected bones and Blender linear skinning; root fixed, cumulative 12 degree mild probes only.',
       'H':'Full neutral specimen, not the cropped shaft length. Artificial cut caps are included in all checks.',
       'nonmanifold_edges':bad,'inconsistent_edges':wind,'positive_neutral_signed_volume_H3':vol,
       'influences_max':int(np.max(np.count_nonzero(w>1e-7,axis=1))),'weight_sum_max_error':float(np.max(abs(w.sum(1)-1))),'poses':{}}
    for name,settings in poses.items():
        for bone in rig.pose.bones:bone.rotation_mode='QUATERNION';bone.rotation_quaternion=Quaternion()
        if settings:
            axis=Vector(settings[0])
            for k,deg in zip(names[1:],settings[1:]):
                b=rig.pose.bones[k];b.rotation_quaternion=Quaternion(b.bone.matrix_local.to_quaternion().inverted()@axis,math.radians(deg))
        bpy.context.view_layer.update();obj=ob.evaluated_get(bpy.context.evaluated_depsgraph_get());mesh=obj.to_mesh()
        q=np.asarray([tuple(p.co) for p in mesh.vertices]);obj.to_mesh_clear()
        nq=tri_norm(q);ar=np.linalg.norm(nq,axis=1)/areas;sect=section_areas(q)/cross0
        tree=BVHTree.FromPolygons(q.tolist(),F.tolist(),all_triangles=True)
        hits=sum(1 for i,j in tree.overlap(tree) if i<j and not np.isin(F[i],F[j]).any())
        R=q[:-2].reshape(len(ts),n,3).mean(1);motion=np.linalg.norm(R-centres,axis=1)
        receipt['poses'][name]={'nonneighbor_BVH_self_intersections':hits,'normal_dot_reversed_vs_neutral':int(np.sum(np.sum(nq*neutral,axis=1)<0)),
            'smallest_triangle_area_H2':float(np.min(np.linalg.norm(nq,axis=1))*.5),
            'triangle_area_ratio_min_p01_p99_max':np.round(np.percentile(ar,[0,1,99,100]),5).tolist(),
            'signed_volume_ratio':round(signed_volume(q)/vol,5),'ring_area_ratio_min_max':np.round([sect.min(),sect.max()],5).tolist(),
            'root_ring_max_motion_H':round(float(np.linalg.norm(q[:n]-v[:n],axis=1).max()),7),
            'center_motion_20_32_46_56pct_H':np.round(motion[[int(np.argmin(abs(ts-t))) for t in (.20,.32,.46,.56)]],5).tolist()}
        if settings:write(out/('shaft-'+name+'.glb'),G(q),F,C)
    (out/'shaft-deformation.json').write_text(json.dumps(receipt,indent=2)+'\n');print(json.dumps(receipt))
if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('out',type=Path);main(p.parse_args(sys.argv[sys.argv.index('--')+1:]).out)
