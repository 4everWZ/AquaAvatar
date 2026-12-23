"""Tailor a top-opening notch in each existing rear lining while retaining both side panels, UVs and a lower bridge."""
import argparse
from collections import Counter
import json
import math
from pathlib import Path
import sys

import bpy
import bmesh
import numpy as np
from mathutils import Vector, geometry

HERE=Path(__file__).resolve().parent
sys.path.insert(0,str(HERE))
from study_outer_pivot import ROOT,FORMS,matrices,norm,write_glb,capture
from runtime_review_skin import RuntimeSkin
from waist_geometry import tree, fabric_bridges

NAMES={'chibi':'Q05 skirt lining','mature':'06 | Pleated rear lining'}

def ease_chibi_turn_opening(r,j,buf,rest):
    """Ease both side lips of the existing outer-skirt opening for the Chibi turning stride."""
    from caudal_pigment import transferred_normals
    from study_outer_pivot import replace,skin_matrices
    names=[n.get('name','') for n in j['nodes']]
    node=next(n for n in j['nodes'] if n.get('name','').startswith('Pleated navy overskirt'))
    prim,=j['meshes'][node['mesh']]['primitives'];a=prim['attributes'];sk=j['skins'][node['skin']]
    for attr in ('POSITION','NORMAL'):
        if sum(q['attributes'].get(attr)==a[attr] for m in j['meshes'] for q in m['primitives'])!=1:raise ValueError('shared skirt stream')
    ids=r.a(a['JOINTS_0']);ww=r.a(a['WEIGHTS_0']).astype(float);ww/=np.maximum(ww.sum(1,keepdims=True),1.e-12)
    m=skin_matrices(rest[np.array(sk['joints'])]@r.a(sk['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1),ids,ww)
    mat=m[:,:,:3];inv=np.linalg.inv(mat);xyz=r.a(a['POSITION']);p=np.einsum('nij,nj->ni',mat,xyz)+m[:,:,3];f=r.a(prim['indices']).reshape(-1,3)
    hip=rest[names.index('J_Bip_C_Hips'),:3,3];tail=rest[names.index('J_Opt_C_FoxTail1_01'),:3,3]
    # Turn/reversal contacts straddle the two welded skins of one lip. Keep the rest of the waist and all folds unchanged.
    region=np.c_[np.abs(p[:,0]-hip[0])-.073,p[:,1]-(hip[1]-.0074),p[:,2]-(tail[2]+.0175)]/np.array([.025,.032,.034])
    w=np.maximum(0,1-(region*region).sum(1))**2
    d=np.zeros_like(p);d[:,0]=.002*w*np.sign(p[:,0]-hip[0]);q=p+d
    faces=np.any(w[f]>0,axis=1);old=np.cross(p[f[faces,1]]-p[f[faces,0]],p[f[faces,2]]-p[f[faces,0]]);new=np.cross(q[f[faces,1]]-q[f[faces,0]],q[f[faces,2]]-q[f[faces,0]])
    good=np.linalg.norm(old,axis=1)>1.e-10;cos=(norm(old[good])*norm(new[good])).sum(1)
    if w.max()<.75 or not good.any() or cos.min()<.94:raise ValueError('unexpected skirt patch or folded front')
    orig=r.a(a['NORMAL']);world_n=norm(np.einsum('nij,nj->ni',mat,orig));world_after,_=transferred_normals(p,q,f,world_n)
    norm_after=np.array(orig);active=w>0
    norm_after[active]=norm(np.einsum('nij,nj->ni',inv[active],world_after[active]))
    replace(j,buf,a['POSITION'],xyz+np.einsum('nij,nj->ni',inv,d));replace(j,buf,a['NORMAL'],norm_after)
    return {'maxMm':round(float(np.linalg.norm(d,axis=1).max())*1000,3),'vertices':int(active.sum()),'triangles':int(faces.sum()),'minFaceDot':round(float(cos.min()),5)}

def convex_hull(points):
    pts=sorted(set(tuple(v) for v in np.round(points,9)))
    def cross(o,a,b):return (a[0]-o[0])*(b[1]-o[1])-(a[1]-o[1])*(b[0]-o[0])
    def half(seq):
        q=[]
        for p in seq:
            while len(q)>1 and cross(q[-2],q[-1],p)<=0:q.pop()
            q.append(p)
        return q
    if len(pts)<3:raise ValueError('missing cut contour')
    return np.asarray(half(pts)[:-1]+half(reversed(pts))[:-1])

def pattern(points,margin,top):
    # A convex U with a radiused lower edge, open beyond the textile's upper edge. Offset measured crossings rather than deleting hit triangles.
    ring=np.c_[np.cos(np.arange(24)*math.tau/24),np.sin(np.arange(24)*math.tau/24)]*margin
    h=convex_hull(points[:,:2]);h=convex_hull((h[:,None,:]+ring[None,:,:]).reshape(-1,2))
    h=convex_hull(np.vstack((h,[[h[:,0].min(),top],[h[:,0].max(),top]])))
    while len(h)>9:
        prev=np.roll(h,1,axis=0);nxt=np.roll(h,-1,axis=0);line=nxt-prev
        dev=abs(line[:,0]*(prev-h)[:,1]-line[:,1]*(prev-h)[:,0])/np.linalg.norm(line,axis=1)
        k=int(dev.argmin())
        if dev[k]>.00025:break
        h=np.delete(h,k,axis=0)
    return h

def crossings(a,fa,b,fb):
    at=tree(a,fa);bt=tree(b,fb);hits=at.overlap(bt);out=[];miss=0
    for ti,fi in hits:
        q=[Vector(p) for p in a[fa[ti]]];r=[Vector(p) for p in b[fb[fi]]];found=[]
        for src,tri in ((q,r),(r,q)):
            for i in range(3):
                p=src[i];d=src[(i+1)%3]-p
                if d.length<1e-8:continue
                hit=geometry.intersect_ray_tri(*tri,d,p,True)
                if hit is not None and (hit-p).dot(d)>=-1e-9 and (hit-p).length<=d.length+1e-7:found.append(hit[:])
        if found:out+=found
        else:miss+=1
    if not out or miss>max(3,.06*len(hits)):raise ValueError(f'cannot locate reliable 3D cut witnesses: pairs={len(hits)}, unlocated={miss}')
    return np.array(out),{'trianglePairs':len(hits),'unlocated':miss,'intersections':len(out)}

def topology(v,f):
    _,idx=np.unique(np.rint(v/5e-6).astype('int64'),axis=0,return_inverse=True);ff=idx[f];nv=int(idx.max()+1)
    e,n=np.unique(np.sort(np.vstack([ff[:,[0,1]],ff[:,[1,2]],ff[:,[2,0]]]),axis=1),axis=0,return_counts=True)
    graph={i:[] for i in range(nv)}
    for a,b in e:
        graph[int(a)].append(int(b));graph[int(b)].append(int(a))
    components=0;seen=set()
    for i in graph:
        if i in seen:continue
        components+=1;stack=[i]
        while stack:
            k=stack.pop()
            if k in seen:continue
            seen.add(k);stack.extend(n for n in graph[k] if n not in seen)
    return {'vertices':nv,'triangles':len(f),'boundaryEdges':int((n==1).sum()),'nonmanifoldEdges':int((n>2).sum()),'components':components,'euler':nv-len(e)+len(f)}

def obj(name,v,faces,materials,labels):
    m=bpy.data.meshes.new(name);m.from_pydata(v,[],faces);m.update();o=bpy.data.objects.new(name,m);bpy.context.scene.collection.objects.link(o)
    for mat in materials:m.materials.append(mat)
    for p,label in zip(m.polygons,labels):p.material_index=int(label)
    return o

def cut_open_sheet(v,faces,border):
    # Clip the actual sheet at one signed pattern level. Each shared source edge has one crossing, so neighbouring pleats keep the same seam. The shape is piecewise linear on the authored mesh.
    direction=np.roll(border,-1,axis=0)-border
    offset=v[:,None,:2]-border
    distance=((direction[:,0]*offset[...,1]-direction[:,1]*offset[...,0])/np.linalg.norm(direction,axis=1)).min(1)
    fdist=distance[faces];vv=v.tolist();owners=np.flatnonzero((fdist<=0).all(1)).tolist();ff=faces[owners].tolist();edge={}
    for i in np.flatnonzero((fdist>0).any(1)&(fdist<0).any(1)):
        face=faces[i];row=[]
        for k,j in enumerate(face):
            a=face[k-1];sa,sb=distance[a],distance[j]
            if (sa<0 and sb>0) or (sa>0 and sb<0):
                key=tuple(sorted((int(a),int(j))))
                if key not in edge:
                    u,w=key;h=distance[u]/(distance[u]-distance[w]);edge[key]=len(vv);vv.append((v[u]+h*(v[w]-v[u])).tolist())
                row.append(edge[key])
            if sb<=0:row.append(int(j))
        for k in range(1,len(row)-1):ff.append([row[0],row[k],row[k+1]]);owners.append(i)
    if not len(ff):raise ValueError('notch removed complete panel')
    return np.asarray(vv),np.asarray(ff),np.zeros(len(ff),dtype=int),{'authored fabric':len(ff),'patternCrossings':len(edge)},np.asarray(owners)

def cut_mesh(v,faces,form,outline):
    if form=='mature':return cut_open_sheet(v,faces,outline)
    bpy.ops.wm.read_factory_settings(use_empty=True)
    # Weld glitch-free UV splits only for geometric boolean. UVs are restored per face corner from the unchanged original material.
    _,uni,inv=np.unique(np.rint(v/5e-6).astype('int64'),axis=0,return_index=True,return_inverse=True);points=v[uni].copy();f=inv[faces].tolist()
    labels=[0]*len(f)
    mats=[bpy.data.materials.new(n) for n in ('authored fabric','unused slot','cut edge')]
    fabric=obj('fabric',points.tolist(),f,mats,labels)
    z0,z1=v[:,2].min()-.04,v[:,2].max()+.04;n=len(outline)
    cutv=np.vstack((np.c_[outline,np.full(n,z0)],np.c_[outline,np.full(n,z1)]));cap=list(range(n))
    cutf=[cap[::-1],[k+n for k in cap]]+[[i,(i+1)%n,(i+1)%n+n,i+n] for i in cap]
    cutter=obj('slit cutter',cutv.tolist(),cutf,mats,[2]*len(cutf))
    for o in (fabric,cutter):
        bm=bmesh.new();bm.from_mesh(o.data);bmesh.ops.recalc_face_normals(bm,faces=list(bm.faces));bm.to_mesh(o.data);bm.free()
    mod=fabric.modifiers.new('physical rear slot','BOOLEAN');mod.operation='DIFFERENCE';mod.solver='EXACT';mod.object=cutter;mod.material_mode='INDEX'
    deps=bpy.context.evaluated_depsgraph_get();evaluated=fabric.evaluated_get(deps);mesh=evaluated.to_mesh();mesh.calc_loop_triangles()
    newv=np.array([a.co[:] for a in mesh.vertices]);newf=[];newids=[]
    for ti in mesh.loop_triangles:
        typ=mesh.polygons[ti.polygon_index].material_index
        newf.append(ti.vertices[:]);newids.append(typ)
    evaluated.to_mesh_clear()
    if not newf or (form=='chibi' and 2 not in newids):raise ValueError(f'cut failed to produce the required exposed edge: {Counter(newids)}')
    ff=np.asarray(newf);role=np.asarray(newids);_,unique,index=np.unique(np.rint(newv/5e-6).astype('int64'),axis=0,return_index=True,return_inverse=True)
    # Exact solid output can include collapsed triangles at an existing pleat corner. Weld the split UV representation at the same 5 micron tolerance used to audit both original meshes.
    welded=index[ff];order=np.sort(welded,axis=1);keep=(order[:,0]!=order[:,1])&(order[:,1]!=order[:,2]);ff=welded[keep];role=role[keep]
    _,first=np.unique(np.sort(ff,axis=1),axis=0,return_index=True);ff=ff[first];role=role[first]
    used,rr=np.unique(ff,return_inverse=True);return newv[unique[used]],rr.reshape(-1,3),role,{str(k):int(v) for k,v in Counter(role).items()},None

def weld_cut(v,faces,roles,owners):
    # Adjacent source triangles compute identical cut crossings in their own local charts. Snap only numerical duplicates (3 microns) before reintroducing material seams.
    from mathutils.kdtree import KDTree
    used,inv=np.unique(faces,return_inverse=True);p=v[used];ft=inv.reshape(-1,3);kd=KDTree(len(p))
    for i,row in enumerate(p):kd.insert(Vector(row),i)
    kd.balance();remap=np.arange(len(p));maxsnap=0.
    for i,row in enumerate(p):
        if remap[i]!=i:continue
        for _,j,d in kd.find_range(Vector(row),.000003):
            if i<j and remap[j]==j:remap[j]=i;maxsnap=max(maxsnap,d)
    welded=remap[ft];keys=np.sort(welded,axis=1);ok=(keys[:,0]!=keys[:,1])&(keys[:,1]!=keys[:,2])
    f=welded[ok];rr=roles[ok];_,first=np.unique(np.sort(f,axis=1),axis=0,return_index=True);f=f[first];rr=rr[first];verts,inv=np.unique(f,return_inverse=True)
    return p[verts],inv.reshape(-1,3),rr,{'maxDuplicateSnapMm':round(1000*maxsnap,6),'removedCollapsed':int((~ok).sum()),'removedDuplicate':int(ok.sum()-len(f))},(None if owners is None else owners[ok][first])

def bary(p,tri):
    a,b,c=tri;v=b-a;w=c-a;d=p-a;m=np.array([[v@v,v@w],[v@w,w@w]])
    if abs(np.linalg.det(m))<1e-21:
        weights=np.zeros(3);weights[int(np.linalg.norm(tri-p,axis=1).argmin())]=1;return weights
    k=np.linalg.solve(m,np.array([d@v,d@w]));return np.array([1-k.sum(),*k])

def add(j,b,arr,typ,kind,target,bounds=False):
    arr=np.ascontiguousarray(arr);b.extend(bytes((-len(b))%4));idx=len(j['bufferViews'])
    j['bufferViews'].append({'buffer':0,'byteOffset':len(b),'byteLength':arr.nbytes,'target':target});b.extend(arr.tobytes())
    a={'bufferView':idx,'componentType':typ,'count':len(arr),'type':kind}
    if bounds:a.update(min=arr.min(0).tolist(),max=arr.max(0).tolist())
    j['accessors'].append(a);return len(j['accessors'])-1

def attrs_for_cut(oldv,oldf,srcattrs,world,newv,faces,labels,owners):
    source=tree(oldv,oldf);lin=world[:3,:3];inv=np.linalg.inv(lin);p=(newv-world[:3,3])@inv.T;result=[];flipped=0;unmatched=0
    uv=srcattrs['TEXCOORD_0'];nr=srcattrs['NORMAL']
    for fi,(face,label) in enumerate(zip(faces,labels)):
        face=face.copy();pv=newv[face];cent=pv.mean(0)
        if owners is not None:oid=int(owners[fi])
        else:
            closest=source.find_nearest(Vector(cent));oid=int(closest[2])
            if label==0 and closest[3]>.00005:unmatched+=1
        base=oldv[oldf[oid]]
        # Reproduce source winding on each retained fabric triangle for the single-sided glTF material. Closed-cut walls retain boolean winding.
        if label==0 and np.dot(np.cross(pv[1]-pv[0],pv[2]-pv[0]),np.cross(base[1]-base[0],base[2]-base[0]))<0:
            face=face[[0,2,1]];pv=newv[face];flipped+=1
        capn=norm(np.cross(p[face[1]]-p[face[0]],p[face[2]]-p[face[0]]))
        for i,point in zip(face,pv):
            src=oid;a=bary(point,base)
            near_corner=int(np.linalg.norm(base-point,axis=1).argmin())
            if owners is not None and np.linalg.norm(base[near_corner]-point)<3.1e-6:a=np.eye(3)[near_corner]
            if owners is None and (label==2 or a.min()<-.002):
                # At a UV seam prefer the cloth triangle on this face's side, rather than the other side of the seam.
                near=source.find_nearest(Vector(point+(cent-point)*.0001));src=int(near[2]);a=bary(point,oldv[oldf[src]])
            a=np.clip(a,0,1);a/=max(a.sum(),1e-12);ii=oldf[src]
            uvn=a@uv[ii];nn=capn if label==2 else norm(a@nr[ii]);result.append(np.r_[p[i],nn,uvn])
    if unmatched:raise ValueError(f'{unmatched} alleged source triangles are not on the original fabric')
    arr=np.array(result);key=np.c_[np.rint(arr[:,:3]/1e-7),np.rint(arr[:,3:6]/.00002),np.rint(arr[:,6:]/.000002)].astype('int64')
    _,keep,ix=np.unique(key,axis=0,return_index=True,return_inverse=True);return arr[keep],ix.reshape(-1,3),flipped

def protected_uv(oldv,olduv,newv,newuv,outline):
    pad=.004;protected=(oldv[:,0]<outline[:,0].min()-pad)|(oldv[:,0]>outline[:,0].max()+pad)|(oldv[:,1]<outline[:,1].min()-pad)
    # The nearest original UV duplicate on that exact surface position must survive; use neighbours of the quantization grid to avoid ties.
    buckets={}
    for i,v in enumerate(newv):
        key=tuple(np.floor(v/.00001).astype(int));buckets.setdefault(key,[]).append(i)
    missing=0;worst=0.;n=int(protected.sum())
    from itertools import product
    for i in np.flatnonzero(protected):
        key=np.floor(oldv[i]/.00001).astype(int);found=[]
        for step in product((-1,0,1),repeat=3):found+=buckets.get(tuple(key+step),[])
        found=[k for k in found if np.linalg.norm(newv[k]-oldv[i])<.000012]
        if not found:missing+=1;continue
        worst=max(worst,float(np.linalg.norm(newuv[found]-olduv[i],axis=1).min()))
    return {'sourceVertices':n,'unmatchedPosition':missing,'maximumUVError':round(worst,7)}

def run(form,margin):
    base=ROOT/form/'outer-flex';out=ROOT/form/'lining-fit';out.mkdir(exist_ok=True);r=RuntimeSkin(base/'Aqua.glb');j=r.json
    states=json.loads((base/'guide-review-poses.json').read_text());names=states['nodeNames'];cloth=NAMES[form];tail,hip,_=FORMS[form];hi=names.index(hip);ci=names.index(cloth)
    node=j['nodes'][ci];prim=j['meshes'][node['mesh']]['primitives']
    if len(prim)!=1:raise ValueError('expected one existing garment material')
    pr=prim[0];at=pr['attributes'];sattrs={k:r.a(idx) for k,idx in at.items()};ff=r.a(pr['indices']).reshape(-1,3)
    home=matrices(states['poses']['neutral']);rig=home[hi];points=[];evidence={};source=None
    for mode in ('neutral','seated'):
        st=states['poses'][mode];w=matrices(st);parts=r.project(st['world']);gv,gf,_=parts[cloth];tv,tf,_=parts[tail]
        samples,evidence[mode]=crossings(tv,tf,gv,gf);M=rig@np.linalg.inv(w[hi]);points.extend(samples@M[:3,:3].T+M[:3,3])
        if mode=='neutral':source=gv
    if 'skin' in node:
        sk=j['skins'][node['skin']];ids=sattrs['JOINTS_0'];weight=sattrs['WEIGHTS_0'];target=sk['joints'].index(hi)
        if np.max(abs((weight*(ids==target)).sum(1)-1))>1e-6:raise ValueError('cloth no longer rigidly follows its source hip')
        ib=r.a(sk['inverseBindMatrices']).reshape(-1,4,4).transpose(0,2,1);M=home[hi]@ib[target]
    else:M=home[ci]
    outline=pattern(np.array(points),margin*.001,source[:,1].max()+.025)
    cv,cf,labels,counts,owners=cut_mesh(source,ff,form,outline)
    cv,cf,labels,weld,owners=weld_cut(cv,cf,labels,owners)
    ab,newf,flips=attrs_for_cut(source,ff,sattrs,M,cv,cf,labels,owners);actual=ab[:,:3]@M[:3,:3].T+M[:3,3];pre=topology(source,ff);post=topology(actual,newf)
    if post['components']!=1 or post['euler']!=pre['euler'] or post['nonmanifoldEdges'] or (form=='chibi' and post['boundaryEdges']):raise ValueError(f'cut did not preserve fabric topology {pre} -> {post}')
    puv=protected_uv(source,sattrs['TEXCOORD_0'],actual,ab[:,6:8],outline)
    if puv['unmatchedPosition'] or puv['maximumUVError']>.001:raise ValueError('protected fabric/UV changed '+str(puv))
    surface=lambda v,f:np.cross(v[f[:,1]]-v[f[:,0]],v[f[:,2]]-v[f[:,0]])
    area0=np.linalg.norm(surface(source,ff),axis=1).sum();area1=np.linalg.norm(surface(actual,newf),axis=1).sum()
    b=bytearray(r.bin[:j['buffers'][0]['byteLength']]);arr={'POSITION':add(j,b,ab[:,:3].astype('<f4'),5126,'VEC3',34962,True),'NORMAL':add(j,b,ab[:,3:6].astype('<f4'),5126,'VEC3',34962),'TEXCOORD_0':add(j,b,ab[:,6:8].astype('<f4'),5126,'VEC2',34962)}
    if 'skin' in node:
        ids=np.zeros((len(ab),4),dtype='<u2');ids[:,0]=target;weights=np.zeros((len(ab),4),dtype='<f4');weights[:,0]=1
        arr.update(JOINTS_0=add(j,b,ids,5123,'VEC4',34962),WEIGHTS_0=add(j,b,weights,5126,'VEC4',34962))
    if set(arr)!=set(at):raise ValueError('unsupported attributes would be dropped')
    pr['attributes']=arr;pr['indices']=add(j,b,newf.astype('<u4').reshape(-1),5125,'SCALAR',34963)
    j['buffers'][0]['byteLength']=len(b);write_glb(out/'Aqua.glb',j,b)
    raw={'form':form,'sourceMesh':cloth,'material':j['materials'][pr['material']]['name'],'designPoses':evidence,'radialSafetyAllowanceMm':margin,
         'slotPolygonNeutralXYm':outline.tolist(),'croppedClothWidthMm':round(float(np.ptp(outline[:,0]))*1000,2),'bridgeBelowCutMm':round(float(outline[:,1].min()-source[:,1].min())*1000,2),
         'actualVerticalClothSections':fabric_bridges(actual,newf,outline),'minimumUnaffectedSideSpanMm':round(min(float(outline[:,0].min()-source[:,0].min()),float(source[:,0].max()-outline[:,0].max()))*1000,2),
         'surfaceAreaRetainedPercent':round(100*float(area1/area0),2),'topology':{'before':pre,'after':post},'protectedSurface':puv,'sourceWindingRestoredTriangles':flips,'facesByConstructionRole':counts,'geometricWeld':weld}
    (out/'cut.json').write_text(json.dumps(raw,indent=2)+'\n',encoding='utf8')
    tick=states['poses']['midlift']['liftSample']['tick60Hz'];capture(base/'Aqua.glb',form,tick,out/'original-review-poses.json',sweep=True)
    capture(out/'Aqua.glb',form,tick,out/'guide-review-poses.json',sweep=True)
    print('AQUA_SLOT',form,raw,flush=True)

if __name__=='__main__':
    p=argparse.ArgumentParser();p.add_argument('--form',choices=tuple(NAMES),required=True);p.add_argument('--margin-mm',type=float,default=4.)
    args=p.parse_args(sys.argv[sys.argv.index('--')+1:]);run(args.form,args.margin_mm)
