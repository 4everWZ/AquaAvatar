"""Fit a single five-edge sidewall to the original generated return; do not flatten the blades."""
from pathlib import Path
import argparse
import json

import numpy as np
import trimesh
from read_glb import arrays
from write_colored_glb import write
from trace_tail_return import boundary_chain, slab_mesh, xy_rays


def smooth(q):
    s=np.clip(q,0,1)
    return s*s*(3-2*s)


def oriented_front_and_chain(f,n,chain):
    front=f[(f<n).all(1)]
    oriented={}
    for a,b,c in front:
        for x,y in [(a,b),(b,c),(c,a)]:
            oriented[tuple(sorted((int(x),int(y))))]=(int(x),int(y))
    return {edge:oriented[edge] for edge in chain}


def build(args):
    d=args.out;d.mkdir(parents=True,exist_ok=True)
    src=np.load(args.baseline/'candidate-array.npz')
    v,f,col,_=arrays(args.pigment)
    v,f,col=np.array(v,'f8'),np.array(f,'i4'),np.array(col,'f8')[:,:3]
    if not np.array_equal(v,src['positions']) or not np.array_equal(f,src['faces']):
        raise ValueError('Pigment GLB must have the corrected, unchanged geometry.')
    u,dx=src['u'],src['dx'];H=np.ptp(v[:,1]);n=len(v)//2
    chain,peak,_=boundary_chain(src);selected=set(chain)
    direction=oriented_front_and_chain(f,n,chain)
    stations={}
    for e in chain:
        for i in e: stations[i]=stations.get(i,0)+1
    raw_v,raw_faces,_,_=arrays(args.raw)
    ys=v[list(stations),1]
    raw=slab_mesh(raw_v,raw_faces,ys.min()-.002*H,ys.max()+.002*H)
    V=list(v);C=list(col);U=list(u);X=list(dx);segments={};fit=[]
    for i,degree in stations.items():
        top,bottom=v[i],v[i+n];levels=[(0.,i)]
        if degree==2:
            for t in (1/6,2/6,3/6,4/6,5/6):
                p=(1-t)*top+t*bottom
                hits=xy_rays(raw,p[[2,1]],plane=(2,1),depth=0)
                if not hits: raise ValueError('No opposite-side source return; do not bridge unseen geometry.')
                raw_x=min(x for x,_ in hits)
                offset=(raw_x-p[0])/H
                # Guard against jumping to the other blade. A divergent signed return is not a fit target.
                if not -.012 < offset < .09: raise ValueError(f'Ambiguous return at vertex {i}, t={t:.3f}: {offset:.3f} H')
                depth_ramp=smooth(t/.24)*smooth((1-t)/.24)
                p[0]+=depth_ramp*(raw_x-p[0])
                idx=len(V);V.append(p);C.append((1-t)*col[i]+t*col[i+n]);U.append(u[i]);X.append(dx[i]+(p[0]-top[0])/H)
                levels.append((t,idx));fit.append([int(i),round(t,4),round(offset,5)])
        levels.append((1.,i+n));segments[i]=levels
    # The old front and back points, all dorsal / ventral faces and every unselected rim triangle are immutable.
    mask=np.ones(len(f),bool)
    for j,tri in enumerate(f):
        if np.all(tri<n) or np.all(tri>=n): continue
        ids=tuple(sorted(set(int(i)%n for i in tri)))
        if ids in selected:mask[j]=False
    assert (~mask).sum()==2*len(chain)
    added=[];seams=[]
    for edge in chain:
        i,j=direction[edge]
        a,b=segments[i],segments[j];k=m=0
        seams.extend([tuple(sorted((i,j))),tuple(sorted((i+n,j+n)))])
        while k<len(a)-1 or m<len(b)-1:
            if m==len(b)-1 or (k<len(a)-1 and a[k+1][0]<=b[m+1][0]):
                added.append([b[m][1],a[k][1],a[k+1][1]]);k+=1
            else:
                added.append([b[m][1],a[k][1],b[m+1][1]]);m+=1
    V=np.asarray(V,dtype='f4');A=np.vstack([f[mask],np.asarray(added,'i4')]);C=np.asarray(C,dtype='f4')
    test=trimesh.Trimesh(vertices=V,faces=A,process=False)
    assert test.is_watertight and test.is_winding_consistent and test.euler_number==2 and test.volume>0
    assert np.array_equal(V[:len(v)],v)
    assert np.array_equal(C[:len(col)],col)
    write(d/'return-trial.glb',V,A,C)
    np.savez(d/'candidate-array.npz',positions=V,faces=A,colour=C,u=U,dx=X)
    o={'scope':'Replace only ten sidewall triangles spanning five adjoining boundary segments on the original near-side-negative-X return. All original vertices, colours, projected lip edges and original dorsal/ventral faces are unchanged.',
       'baseline_vertices':len(v),'candidate_vertices':len(V),'baseline_faces':len(f),'candidate_faces':len(A),
       'unchanged_original_faces':int(mask.sum()),'replaced_sidewall_faces':int((~mask).sum()),'new_sidewall_faces':len(added),
       'fit_station_vertex_and_depth_t_and_signed_source_offset_H':fit,'unchanged_seam_edges':seams,
       'new_face_interval':[int(mask.sum()),len(A)],'original_position_difference_max':float(abs(V[:len(v)]-v).max())}
    (d/'return-build.json').write_text(json.dumps(o,indent=2)+'\n')
    print({k:o[k] for k in ['baseline_vertices','candidate_vertices','baseline_faces','candidate_faces','unchanged_original_faces','new_sidewall_faces']})
    return o


if __name__=='__main__':
    p=argparse.ArgumentParser(description=__doc__);p.add_argument('--baseline',required=True,type=Path)
    p.add_argument('--pigment',required=True,type=Path);p.add_argument('--raw',required=True,type=Path)
    p.add_argument('--out',required=True,type=Path);build(p.parse_args())
