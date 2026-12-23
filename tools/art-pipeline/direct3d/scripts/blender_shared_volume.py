"""Build a private joined caudal working mesh from the four-view OBJ and the r18 Blender collar.
Run inside background Blender on the corresponding saved r18 scene; normal models are never updated.
"""
import argparse
import json
import math
import struct
import sys
from pathlib import Path
import bpy
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.kdtree import KDTree
from mathutils.bvhtree import BVHTree

REPO=Path(__file__).resolve().parents[4]
NAMES={"chibi":"Aqua Q reference caudal skin","mature":"Aqua Mature | Pelvis-to-flukes"}
GUIDE_VIEWS={"0","45","135","180"}
CUTS={"chibi":((.20,.29),(.18,.25),(.177,.23),(.175,.215),(.174,.26),(.168,.28),(.16,.30)),"mature":((.20,.32),(.19,.36),(.18,.40),(.17,.44),(.165,.46))}

def data_obj(path):
    pts=[]; faces=[]
    with path.open(encoding="utf8") as stream:
        for line in stream:
            if line.startswith("v "):pts.append([float(c) for c in line.split()[1:4]])
            elif line.startswith("f "):
                row=[int(c.split("/")[0])-1 for c in line.split()[1:]]
                if len(row)!=3:raise ValueError("expected guide triangles")
                faces.append(row)
    return np.asarray(pts),np.asarray(faces,dtype=np.int32)

def make_bm(v,faces,name):
    mesh=bpy.data.meshes.new(name);mesh.from_pydata(v.tolist(),[],faces.tolist() if hasattr(faces,'tolist') else faces)
    bm=bmesh.new();bm.from_mesh(mesh);bpy.data.meshes.remove(mesh)
    bmesh.ops.remove_doubles(bm,verts=list(bm.verts),dist=2.e-8)
    bmesh.ops.dissolve_degenerate(bm,edges=list(bm.edges),dist=1.e-8)
    bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces))
    if bm.calc_volume(signed=True)<0:bmesh.ops.reverse_faces(bm,faces=list(bm.faces))
    if any(not e.is_manifold or not e.is_contiguous for e in bm.edges):raise ValueError(name+": shell is not consistently closed")
    return bm

def cut(bm,z,keep_below):
    bmesh.ops.bisect_plane(bm,geom=[*bm.verts,*bm.edges,*bm.faces],dist=1e-9,plane_co=(0,0,z),plane_no=(0,0,1),clear_outer=keep_below,clear_inner=not keep_below)
    bm.verts.index_update();bm.verts.ensure_lookup_table();adj={}
    for edge in bm.edges:
        if edge.is_boundary:
            a,b=[v.index for v in edge.verts];adj.setdefault(a,[]).append(b);adj.setdefault(b,[]).append(a)
    if not adj or any(len(e)!=2 for e in adj.values()):raise ValueError("cut did not produce a simple rim")
    loop=[];i=min(adj);previous=-1
    while not loop or i!=loop[0]:
        if i in loop:raise ValueError("self-crossing rim")
        loop.append(i);j=adj[i][0] if adj[i][0]!=previous else adj[i][1];previous,i=i,j
    if len(loop)!=len(adj):raise ValueError("multiple loops: cut is outside the single shaft")
    pts=np.asarray([v.co[:] for v in bm.verts]);faces=[[v.index for v in f.verts] for f in bm.faces]
    if max(abs(pts[i,2]-z) for i in loop)>1e-6:raise ValueError("old shell already had a boundary")
    return pts,faces,np.asarray(loop)

def ring_order(v,loop):
    xy=v[loop,:2];center=(xy.max(0)+xy.min(0))/2
    ang=np.arctan2(xy[:,1]-center[1],xy[:,0]-center[0])%(2*math.pi)
    k=int(ang.argmin());inds=np.roll(loop,-k);a=np.roll(ang,-k)
    if np.median(np.diff(a))<0:
        inds=np.concatenate((inds[:1],inds[:0:-1]));a=np.concatenate((a[:1],a[:0:-1]))
    if np.min(np.diff(a))<-.003:raise ValueError("non radial cut ring; choose a different shaft section")
    # Small coincident angles near triangulation seams preserve their surface order.
    return inds,np.maximum.accumulate(a)

def radial_samples(v,orders,angle):
    ids,a=orders;qs=v[ids];period=2*math.pi
    return np.column_stack([np.interp(angle,np.r_[a[-1]-period,a,a[0]+period],np.r_[qs[-1,k],qs[:,k],qs[0,k]]) for k in range(3)])

def zip_rims(a,b):
    ia,ta=a;ib,tb=b;n=len(ia);m=len(ib);i=j=0;out=[]
    while i<n or j<m:
        qa=ta[(i+1)%n]+(2*math.pi if i+1>=n else 0) if i<n else math.inf
        qb=tb[(j+1)%m]+(2*math.pi if j+1>=m else 0) if j<m else math.inf
        if qa<=qb:out.append((int(ia[i%n]),int(ia[(i+1)%n]),int(ib[j%m])));i+=1
        else:out.append((int(ia[i%n]),int(ib[(j+1)%m]),int(ib[j%m])));j+=1
    return out

def cut_pair(bm,z,below):
    cp=bm.copy()
    try:return cut(cp,z,below)
    finally:cp.free()

def join(guide_body,old_body,lo,hi,H):
    gv,gf,gl=cut_pair(guide_body,lo,True);ov,of,ol=cut_pair(old_body,hi,False)
    go,oo=ring_order(gv,gl),ring_order(ov,ol)
    t=np.arange(128)*(2*math.pi/128);g=radial_samples(gv,go,t);o=radial_samples(ov,oo,t)
    ds=.012*H
    gv2,_,gl2=cut_pair(guide_body,lo-ds,True);ov2,_,ol2=cut_pair(old_body,hi+ds,False)
    g2=radial_samples(gv2,ring_order(gv2,gl2),t);o2=radial_samples(ov2,ring_order(ov2,ol2),t)
    dz=hi-lo;dg=(g-g2)*dz/ds;do=(o2-o)*dz/ds
    # Keep the *measured* tangents at both ends; capping them independently made a visible ring at the cut.
    # The midpoint samples and real garment checks below reject overly tight turns and cut crossings.
    def path(s):return (2*s**3-3*s*s+1)*g+(s**3-2*s*s+s)*dg+(-2*s**3+3*s*s)*o+(s**3-s*s)*do
    curve=np.stack([g2,*[path(s) for s in np.linspace(0,1,18)],o2]);step=np.diff(curve,axis=0)
    unit=step/np.maximum(np.linalg.norm(step,axis=2,keepdims=True),1.e-9);angle=np.arccos(np.clip(np.sum(unit[1:]*unit[:-1],axis=2),-1,1))
    # Compare angle per a fixed physical distance, not per ring (longer collars have longer steps).
    scale=(np.linalg.norm(step[1:],axis=2)+np.linalg.norm(step[:-1],axis=2))/2
    curvature=float(np.quantile(angle/np.maximum(scale,1.e-6),.95)*.01*H*180/math.pi)
    vblocks=[gv,ov];faces=list(gf)+[[idx+len(gv) for idx in f] for f in of]
    prev=go;nextidx=len(gv)+len(ov)
    for s in np.linspace(0,1,max(10,math.ceil(dz/(.006*H))+1))[1:-1]:
        r=path(s)
        r[:,2]=lo+s*dz
        rr=(np.arange(nextidx,nextidx+len(t)),t)
        faces.extend(zip_rims(prev,rr));prev=rr;nextidx+=len(r);vblocks.append(r)
    faces.extend(zip_rims(prev,(oo[0]+len(gv),oo[1])))
    return np.vstack(vblocks),faces,{'lowerRim':len(gl),'upperRim':len(ol),'lowerHeight':lo,'upperHeight':hi,'lowerRetained':len(gv),'upperRetained':len(ov),'joinCurvatureP95DegPerPctHeight':round(curvature,2)}

def weights_for(points,old_pts,old_obj,height,lo,hi):
    old_weights=[{group.group:group.weight for group in v.groups if group.weight>1e-7} for v in old_obj.data.vertices]
    tree=KDTree(len(old_pts))
    for i,p in enumerate(old_pts):tree.insert(p,i)
    tree.balance()
    zs=np.linspace(0,hi,92)
    def envelope(arr):
        out=[]
        for z in zs:
            d=np.abs(arr[:,2]-z);m=arr[d<=max(.009*height,float(np.partition(d,24)[24]))]
            out.append([m[:,0].min(),m[:,0].max(),m[:,1].min(),m[:,1].max()])
        return np.array(out)
    ge,oe=envelope(points),envelope(old_pts)
    out=[]
    for p in points:
        guess=p.copy()
        if p[2]<hi:
            a=np.array([np.interp(p[2],zs,ge[:,i]) for i in range(4)]);b=np.array([np.interp(p[2],zs,oe[:,i]) for i in range(4)])
            blend=1-min(1,max(0,(p[2]-lo)/(hi-lo)))
            for k in range(2):
                ia=2*k;u=(p[k]-a[ia])/max(1.e-7,a[ia+1]-a[ia]);guess[k]+=blend*(b[ia]+u*(b[ia+1]-b[ia])-p[k])
        hits=tree.find_n(guess,4)
        if hits[0][2]<2.e-7:q=old_weights[hits[0][1]]
        else:
            q={}
            for _,idx,d in hits:
                for g,w in old_weights[idx].items():q[g]=q.get(g,0)+w/(d*d+1e-10)
        q=sorted(q.items(),key=lambda e:-e[1])[:4];sm=sum(w for _,w in q)
        if sm<=0:raise ValueError("unweighted tail vertex")
        out.append([(i,w/sm) for i,w in q if w/sm>0])
    return out

def install_tail_glb(src,dest,form,v,f,smooth_normals,weights,group_names):
    blob=src.read_bytes();jl,jtype=struct.unpack_from('<I4s',blob,12);j=json.loads(blob[20:20+jl])
    n,typ=struct.unpack_from('<I4s',blob,20+jl)
    if jtype!=b'JSON' or typ!=b'BIN\0' or len(j['buffers'])!=1:raise ValueError("not the packed source GLB")
    binary=bytearray(blob[28+jl:28+jl+n]);binary=binary[:j['buffers'][0]['byteLength']]
    nodes=[node for node in j['nodes'] if node.get('name')==NAMES[form]]
    if len(nodes)!=1:raise ValueError("source has no unique owned tail")
    node=nodes[0];old=j['meshes'][node['mesh']]['primitives']
    if len(old)!=1 or old[0].get('targets') or any(k in node for k in ('matrix','scale','translation','rotation')):raise ValueError("source tail binding format changed")
    skin=j['skins'][node['skin']];palette=[j['nodes'][n]['name'] for n in skin['joints']]
    m={k:palette.index(n) for k,n in enumerate(group_names)}
    joints=np.zeros((len(v),4),dtype='<u2');ws=np.zeros((len(v),4),dtype='<f4')
    for i,groups in enumerate(weights):
        for k,(bone,w) in enumerate(groups):joints[i,k]=m[bone];ws[i,k]=w
    if np.abs(ws.sum(axis=1)-1).max()>2e-6:raise ValueError("unnormalized export")
    def add(a,ctype,kind,target,bb=False):
        a=np.ascontiguousarray(a);num=len(a);binary.extend(b'\0'*(-len(binary)%4));idx=len(j['bufferViews'])
        j['bufferViews'].append({'buffer':0,'byteOffset':len(binary),'byteLength':a.nbytes,'target':target})
        binary.extend(a.tobytes());acc={'bufferView':idx,'componentType':ctype,'count':num,'type':kind}
        if bb:acc.update(min=a.min(axis=0).tolist(),max=a.max(axis=0).tolist())
        j['accessors'].append(acc);return len(j['accessors'])-1
    cv=lambda p:np.column_stack((p[:,0],p[:,2],-p[:,1])).astype('<f4')
    mi=len(j['materials']);j['materials'].append({'name':'Aqua / sculpt-review matte','pbrMetallicRoughness':{'baseColorFactor':[.23,.55,.65,1],'metallicFactor':0,'roughnessFactor':.82},'doubleSided':False})
    p={'attributes':{'POSITION':add(cv(v),5126,'VEC3',34962,True),'NORMAL':add(cv(smooth_normals),5126,'VEC3',34962),'JOINTS_0':add(joints,5123,'VEC4',34962),'WEIGHTS_0':add(ws,5126,'VEC4',34962)},
       'indices':add(f.reshape(-1).astype('<u4'),5125,'SCALAR',34963),'material':mi,'mode':4}
    j['meshes'][node['mesh']]['primitives']=[p];j['buffers'][0]['byteLength']=len(binary)
    js=json.dumps(j,separators=(',',':'),ensure_ascii=False).encode();js+=b' '*(-len(js)%4);binary.extend(b'\0'*(-len(binary)%4))
    dest.write_bytes(struct.pack('<4sII',b'glTF',2,28+len(js)+len(binary))+struct.pack('<I4s',len(js),b'JSON')+js+struct.pack('<I4s',len(binary),b'BIN\0')+binary)
    return {'fileBytes':dest.stat().st_size,'sourceNode':NAMES[form],'activeGroups':[n for n,g in zip(group_names,range(len(group_names))) if np.any(joints[ws>0]==m[g])],'maxWeightSumError':float(np.abs(ws.sum(axis=1)-1).max())}

def garment_overlaps(old_pts,old_faces,v,f,lo,hi,rig):
    # Compare garment polygon identities (unchanged geometry), not triangle-pair counts at unequal tail density.
    old=BVHTree.FromPolygons(old_pts.tolist(),old_faces);new=BVHTree.FromPolygons(v.tolist(),f.tolist() if hasattr(f,'tolist') else f)
    result={};parts=0
    for obj in bpy.context.scene.objects:
        if obj.type!='MESH' or obj.name in NAMES.values() or obj.hide_render:continue
        parent=obj.parent
        while parent and parent!=rig:parent=parent.parent
        if obj.find_armature()!=rig and parent!=rig:continue
        vs=[obj.matrix_world @ p.co for p in obj.data.vertices];fs=[];ids=[]
        for p in obj.data.polygons:
            q=list(p.vertices);zs=[vs[x].z for x in q]
            if min(zs)>hi or max(zs)<lo:continue
            fs.append(q);ids.append(p.index)
        if not fs:continue
        parts+=1;t=BVHTree.FromPolygons(vs,fs)
        prior={ids[k] for _,k in old.overlap(t)};after={ids[k] for _,k in new.overlap(t)}
        if prior or after:result[obj.name]={'old':len(prior),'new':len(after),'newlyIntersected':len(after-prior),'cleared':len(prior-after)}
    return {'scope':'rest orientation; all render-visible rig-attached meshes in the same height range for every proposed collar','objectsTested':parts,'byObject':result}

def pose_test(arm,obj,v,weights,names):
    axes=[n for n in names if 'FoxTail' in n or 'caudal_' in n]
    blades=[n for n in names if 'fluke.' in n.lower()]
    base={b.name:b.matrix_basis.copy() for b in arm.pose.bones if b.name in names}
    def evaluated():
        dg=bpy.context.evaluated_depsgraph_get();o=obj.evaluated_get(dg);mesh=o.to_mesh()
        try:return np.asarray([(o.matrix_world@p.co)[:] for p in mesh.vertices])
        finally:o.to_mesh_clear()
    rest=evaluated();rows=[]
    for mode in ('shaft bend','one fluke'):
        for n,mat in base.items():arm.pose.bones[n].matrix_basis=mat
        chosen=axes[2:5] if mode=='shaft bend' else blades[:1]
        for n in chosen:
            bone=arm.pose.bones[n];bone.rotation_mode='XYZ';bone.rotation_euler.x+=math.radians(8 if mode=='shaft bend' else 19)
        bpy.context.view_layer.update();posed=evaluated();delta=np.linalg.norm(posed-rest,axis=1)
        sides={name:round(float(delta[[sum(w for j,w in weight if names[j]==name)>.45 for weight in weights]].mean()*1000),2) for name in blades}
        rows.append({'test':mode,'driven':chosen,'maxDisplacementMm':round(float(delta.max()*1000),2),'weightedFlukeMeanMm':sides})
    for n,mat in base.items():arm.pose.bones[n].matrix_basis=mat
    bpy.context.view_layer.update()
    if not all(math.isfinite(x) for r in rows for x in r['weightedFlukeMeanMm'].values()) or any(r['maxDisplacementMm']<20 for r in rows):raise ValueError("tail did not follow the real armature stress poses")
    return rows

def main():
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--form',choices=NAMES,required=True);p.add_argument('--guides',type=Path,required=True)
    args=p.parse_args(sys.argv[sys.argv.index('--')+1:]);form=args.form
    src=(REPO/'.local/models'/f'{form}_milestones/r18_flow').resolve()
    if Path(bpy.data.filepath).resolve()!=src/f'aqua_{form}_r18_flow.blend':raise ValueError("load the matching r18 scene, never an active work file")
    dest=REPO/'.local/reviews/volume-graft'/form;dest.mkdir(parents=True,exist_ok=True)
    obj=bpy.data.objects[NAMES[form]];rig=obj.find_armature();names=[g.name for g in obj.vertex_groups]
    meta=json.loads((args.guides/f'{form}-fit.json').read_text(encoding='utf8'));assert set(meta['camera'])==GUIDE_VIEWS
    anchors=json.loads((src/'metrics.json').read_text(encoding='utf8'))['body_anchors'];H=anchors['crown_z_m'];heel=anchors['heel_back_y_m']
    old=np.asarray([(obj.matrix_world @ p.co)[:] for p in obj.data.vertices]);of=[list(p.vertices) for p in obj.data.polygons]
    raw,gf=data_obj(args.guides/f'{form}-caudal-volume.obj');points=np.column_stack((raw[:,0]*H,heel+raw[:,2]*H,raw[:,1]*H))
    shift=float(old[:,2].min()-points[:,2].min());points[:,2]+=shift
    a=make_bm(points,gf,'guide');b=make_bm(old,of,'current body collar')
    gm={'vertices':len(a.verts),'faces':len(a.faces),'signedVolumeM3':a.calc_volume(signed=True)}
    options=[];fixed_ceiling=old[:,2].max()+1e-4
    for z0,z1 in CUTS[form]:
        lo,hi=z0*H,z1*H
        resulting,faces,graft=join(a,b,lo,hi,H)
        garment=garment_overlaps(old,of,resulting,[list(f) for f in faces],-.01,fixed_ceiling,rig)
        fresh=sum(g['newlyIntersected'] for g in garment['byObject'].values());options.append((fresh,graft['joinCurvatureP95DegPerPctHeight'],lo,hi,garment,graft))
    fresh,_,lo,hi,garment,graft=min(options,key=lambda r:r[:2]);resulting,faces,graft=join(a,b,lo,hi,H);a.free();b.free()
    graft['comparison']=[{'loFraction':round(x[2]/H,3),'hiFraction':round(x[3]/H,3),'newlyIntersectedSameBodyPolygons':x[0],'joinCurvatureP95DegPerPctHeight':x[1]} for x in options]
    bm=make_bm(resulting,faces,'grafted volume');bmesh.ops.triangulate(bm,faces=list(bm.faces));bm.normal_update()
    if any(not e.is_manifold or not e.is_contiguous for e in bm.edges) or len(bm.verts)-len(bm.edges)+len(bm.faces)!=2:raise ValueError("stitched surface failed topology")
    mesh=bpy.data.meshes.new(f'Aqua {form} / shared volume graft');bm.to_mesh(mesh);gm['graftedVolumeM3']=bm.calc_volume(signed=True);bm.free();mesh.update()
    v=np.asarray([p.co[:] for p in mesh.vertices]);f=np.asarray([p.vertices[:] for p in mesh.polygons]);n=np.asarray([p.normal[:] for p in mesh.vertices]);ww=weights_for(v,old,obj,H,lo,hi)
    upper=old[old[:,2]>hi+1e-6];tree=KDTree(len(v))
    for i,pt in enumerate(v):tree.insert(pt,i)
    tree.balance();graft['upperOriginalVertices']=len(upper);graft['maxUpperRestOffsetMm']=round(float(max(tree.find(pt)[2] for pt in upper))*1000,6)
    lower=points[points[:,2]<lo-1e-6];graft['maxLowerGuideOffsetMm']=round(float(max(tree.find(pt)[2] for pt in lower))*1000,6)
    if max(graft['maxUpperRestOffsetMm'],graft['maxLowerGuideOffsetMm'])>.01:raise ValueError("fixed collar or source lower surface changed unexpectedly")
    export=install_tail_glb(src/f'aqua_{form}_r18_flow.glb',dest/'Aqua.glb',form,v,f,n,ww,names)
    mat=bpy.data.materials.new('Aqua / sculpt-review matte');mat.diffuse_color=(.23,.55,.65,1);mesh.materials.append(mat);mesh.polygons.foreach_set('use_smooth',[True]*len(mesh.polygons))
    mesh.transform(obj.matrix_world.inverted());obj.data=mesh;obj.vertex_groups.clear()
    groups=[obj.vertex_groups.new(name=n) for n in names]
    for i,entry in enumerate(ww):
        for idx,weight in entry:groups[idx].add([i],weight,'REPLACE')
    bpy.context.view_layer.update();pose=pose_test(rig,obj,v,ww,names)
    bpy.context.preferences.filepaths.save_version=0
    bpy.ops.wm.save_as_mainfile(filepath=str(dest/'Aqua.blend'),copy=True,compress=True)
    report={'form':form,'inputViews':[0,45,135,180],'base':'r18_flow','finish':'matte geometry only','anchors':{'crownM':H,'heelBackM':heel,'floorRegistrationMm':round(1000*shift,2)},'guide':gm,'graft':graft,'mesh':{'vertices':len(v),'triangles':len(f),'closedSingleShellEuler':2},'weights':export,'rigTests':pose,'garmentOverlap':garment}
    (dest/'fit-report.json').write_text(json.dumps(report,indent=2,ensure_ascii=False)+'\n',encoding='utf8');print('AQUA_GUIDE_RESULT',json.dumps(report,ensure_ascii=False))
if __name__=='__main__':main()
