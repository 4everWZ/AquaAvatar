"""Compare actual posed tail, garment triangles and rendered seat; all geometric measurements use metres."""
from collections import defaultdict
import math
import numpy as np

def tree(v,f):
    from mathutils.bvhtree import BVHTree
    return BVHTree.FromPolygons(v.tolist(),f.tolist(),all_triangles=True)

def unique_boundary(v,f):
    # Blender/glTF may split positions at UV seams. Weld only coincident positions (5 microns).
    q,first,remap=np.unique(np.rint(v/5e-6).astype(np.int64),axis=0,return_index=True,return_inverse=True)
    ff=remap[f];e=np.sort(np.vstack([ff[:,[0,1]],ff[:,[1,2]],ff[:,[2,0]]]),axis=1)
    es,count=np.unique(e,axis=0,return_counts=True);es=es[count==1];adj=defaultdict(list)
    for a,b in es:
        if a!=b:adj[int(a)].append(int(b));adj[int(b)].append(int(a))
    seen=set();loops=[]
    for a in adj:
        if a in seen:continue
        group=set();todo=[a]
        while todo:
            x=todo.pop()
            if x in group:continue
            group.add(x);todo.extend(adj[x])
        seen.update(group)
        if len(group)<9 or any(len(adj[x])!=2 for x in group):continue
        seq=[a];prev=-1;cur=a
        while True:
            nx=adj[cur][0] if adj[cur][0]!=prev else adj[cur][1]
            if nx==a:break
            seq.append(nx);prev,cur=cur,nx
        loops.append(v[first[seq]])
    return loops

def slice_segments(v,f,origin,normal):
    d=(v-origin)@normal;pts=v[f];d=d[f];ok=(d.max(1)>0)&(d.min(1)<=0);pts=pts[ok];d=d[ok]
    if not len(pts):return np.zeros((0,2,3))
    crossings=[]
    for a,b in ((0,1),(1,2),(2,0)):
        mask=(d[:,a]>0)!=(d[:,b]>0);ids=np.where(mask)[0];t=d[ids,a]/(d[ids,a]-d[ids,b])
        crossings.extend(zip(ids,pts[ids,a]+t[:,None]*(pts[ids,b]-pts[ids,a])))
    crossings.sort(key=lambda item:item[0]);return np.asarray([p[1] for p in crossings]).reshape(-1,2,3)

def loop_radius(loop,origin,u,v,angles):
    pts=np.column_stack(((loop-origin)@u,(loop-origin)@v))
    start=pts;edges=np.roll(pts,-1,axis=0)-pts;cross=lambda a,b:a[:,0]*b[:,1]-a[:,1]*b[:,0]
    radii=[]
    for theta in angles:
        ray=np.tile((math.cos(theta),math.sin(theta)),(len(start),1));den=cross(ray,edges);valid=np.abs(den)>1e-12
        den=np.where(valid,den,1);t=cross(start,edges)/den;s=cross(start,ray)/den
        hits=t[valid&(s>=-1e-8)&(s<=1+1e-8)&(t>0)];radii.append(min(hits) if len(hits) else np.nan)
    return np.asarray(radii)

def hole_test(parts):
    tail=next((v,f) for v,f,role in parts.values() if role=='tail')
    rim=next(v for v,f,role in parts.values() if role=='rim')
    bv,bf=next((v,f) for v,f,role in parts.values() if role=='bloomers')
    r0=(rim.max(0)+rim.min(0))/2;rr=float(np.quantile(np.linalg.norm(rim-r0,axis=1),.8))
    loops=unique_boundary(bv,bf);candidates=[]
    for loop in loops:
        center=(loop.max(0)+loop.min(0))/2
        radius=float(np.quantile(np.linalg.norm(loop-center,axis=1),.8))
        if .35*rr<radius<1.65*rr and np.linalg.norm(center-r0)<.55*rr:candidates.append((np.linalg.norm(center-r0),loop))
    result={'allClosedClothBoundaryLoops':len(loops),'nearTrimCandidateLoops':len(candidates)}
    if len(candidates)!=1:return result
    _,loop=candidates[0];origin=loop.mean(0);_,_,V=np.linalg.svd(loop-origin,full_matrices=False);u,v,n=V
    segs=slice_segments(*tail,origin,n);angles=np.linspace(0,2*math.pi,128,endpoint=False)
    hole=loop_radius(loop,origin,u,v,angles)
    # A ray from the physical opening centre hits the closest skin-section line; compare on 128 shared rays.
    a=(segs[:,0]-origin)@np.stack([u,v]).T;b=(segs[:,1]-origin)@np.stack([u,v]).T;ab=b-a
    def cross(x,y):return x[:,0]*y[:,1]-x[:,1]*y[:,0]
    skin=[]
    for th in angles:
        rays=np.tile((math.cos(th),math.sin(th)),(len(ab),1));den=cross(rays,ab);valid=np.abs(den)>1.e-15;den=np.where(valid,den,1)
        t=cross(a,ab)/den;s=cross(a,rays)/den;hits=t[valid&(s>=-1.e-8)&(s<=1+1.e-8)&(t>0)]
        skin.append(min(hits) if len(hits) else np.nan)
    skin=np.asarray(skin);valid=np.isfinite(hole)&np.isfinite(skin);clear=(hole[valid]-skin[valid])*1000
    result.update(clothBoundaryVertices=len(loop),clothBoundaryPlanarityRmsMm=round(float(np.sqrt(np.mean(((loop-origin)@n)**2))*1000),2),
                  raysWithBothCurves=int(valid.sum()),rays=128,skinOutsideProjectedOpening=int((clear<-.1).sum()),
                  projectedClearanceMmQ0Q50Q100=np.round(np.quantile(clear,[0,.5,1]),2).tolist() if len(clear) else [])
    return result

def contacts(parts,support):
    tv,tf=next((v,f) for v,f,type_ in parts.values() if type_=='tail');t=tree(tv,tf)
    hits={}
    for name,(v,f,role) in parts.items():
        if role=='tail':continue
        overlap=t.overlap(tree(v,f));hits[name]={'role':role,'faces':{j for _,j in overlap}}
    seated={}
    if support:
        # Separate contact with rendered cushion from garment intersections; merge surface faces across its four drawn layers.
        sv=np.vstack([s['vertices'] for s in support]);sf=np.arange(len(sv)).reshape(-1,3);su=tree(sv,sf)
        for name,(v,f,role) in parts.items():
            if role not in ('tail','bloomers','rim','overskirt') :continue
            pair=su.overlap(tree(v,f));seated[name]={'role':role,'touchedMeshTriangles':len({i for _,i in pair})}
    return hits,seated

def fabric_bridges(vertices,faces,outline):
    """Vertical cloth sections across the actual cut: report connected material below the U, not a global bounding-box height."""
    vertices=np.asarray(vertices);outline=np.asarray(outline);f=vertices[np.asarray(faces),:2];result=[]
    for frac in (.25,.5,.75):
        probe=outline[:,0].min()+frac*np.ptp(outline[:,0]);cuts=[]
        for p,q in zip(outline,np.roll(outline,-1,axis=0)):
            if min(p[0],q[0])<=probe<max(p[0],q[0]):cuts.append(float(p[1]+(probe-p[0])/(q[0]-p[0])*(q[1]-p[1])))
        if len(cuts)!=2:raise ValueError('expected a single open-notch profile')
        expected=min(cuts);sample=f[(f[:,:,0].min(1)<=probe)&(f[:,:,0].max(1)>=probe)];segments=[]
        for tri in sample:
            val=[]
            for p,q in zip(tri,np.roll(tri,-1,axis=0)):
                if min(p[0],q[0])<=probe<max(p[0],q[0]):val.append(float(p[1]+(probe-p[0])/(q[0]-p[0])*(q[1]-p[1])))
            if len(val)>=2:segments.append((min(val),max(val)))
        merged=[]
        for lo,hi in sorted(segments):
            if not merged or lo>merged[-1][1]+2e-5:merged.append([lo,hi])
            else:merged[-1][1]=max(merged[-1][1],hi)
        cand=[(abs(hi-expected),lo,hi) for lo,hi in merged if lo<expected]
        if not cand:raise ValueError('no contiguous material beneath the intended notch')
        error,lo,hi=min(cand)
        if error>.004:raise ValueError(f'fabric bridge does not meet pattern at {frac}: error {error*1000:.3f} mm')
        result.append({'slotWidthFraction':frac,'xMm':round(float(probe)*1000,2),'continuousBelowCutMm':round((hi-lo)*1000,2),'edgeToPatternMm':round(error*1000,3)})
    return result

def compare(before,after,retopologized=()):
    if before.keys()!=after.keys():raise ValueError('garment identities changed')
    rows={};agg=defaultdict(lambda:{k:0 for k in ('original','working','new','cleared')})
    for k,x in before.items():
        a=x['faces'];b=after[k]['faces'];row=dict(role=x['role'],original=len(a),working=len(b),new=len(b-a),cleared=len(a-b));rows[k]=row
        if k in retopologized:row.update(new=None,cleared=None)
        for key in agg[x['role']]:
            old=agg[x['role']][key];val=row[key];agg[x['role']][key]=None if old is None or val is None else old+val
    return {'byLayer':dict(agg),'byObject':rows}
