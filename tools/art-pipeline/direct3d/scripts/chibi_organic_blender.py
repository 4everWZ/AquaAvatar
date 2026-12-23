"""Blender worker for the private, neutral Chibi tail reconstruction.

Run through chibi_organic_rebuild.py. Performs the original exact local bmesh
contraction, one connected closed surface, UV charts and actual nearest source
triangle barycentric binding. The temporary data products stay in a scratch
directory selected by the caller. No GLB or artwork is modified.
"""
import argparse
import sys
from pathlib import Path
import bpy
import bmesh
import numpy as np
from mathutils.bvhtree import BVHTree


def close_surface(P,Q):
    bm=bmesh.new();vv=[bm.verts.new(p) for p in P]
    for f in Q:bm.faces.new([vv[int(i)] for i in f])
    bm.verts.index_update();bm.edges.index_update()
    bad=[e for e in bm.edges if len(e.link_faces)!=2]
    print('before',len(bad),[(e.calc_length()*1000,len(e.link_faces)) for e in bad],flush=True)
    if len(bad)>10 or any(e.calc_length()>.0007 for e in bad):raise ValueError('ambiguous topology exceeds local correction; inspect explicitly')
    for edge in list(bad):
     if edge.is_valid:
      a,b=edge.verts;co=(a.co+b.co)*.5;bmesh.ops.pointmerge(bm,verts=[a,b],merge_co=co)
    # Drop only degenerate faces produced by this exact local contraction; do not global merge/smooth.
    bm.normal_update();bm.verts.index_update();bm.faces.index_update();bm.edges.index_update()
    badE=[e for e in bm.edges if not e.is_manifold];badV=[v for v in bm.verts if not v.is_manifold]
    print('after edge defects',len(badE),'vertex defects',len(badV),'Euler',len(bm.verts)-len(bm.edges)+len(bm.faces),'faces',len(bm.faces),flush=True)
    if badE or badV:raise ValueError('local ambiguous-cell contraction did not create closed manifold')
    v=np.asarray([tuple(x.co) for x in bm.verts]);n=np.asarray([tuple(x.normal) for x in bm.verts]);faces=[list(fv.index for fv in f.verts) for f in bm.faces]

    # A connected closed sphere-like Y surface must have Euler characteristic 2.
    if len(bm.verts)-len(bm.edges)+len(bm.faces)!=2:
        raise ValueError("unexpected tail topology")
    visited=set(); stack=[next(iter(bm.verts))]
    while stack:
        vertex=stack.pop()
        if vertex in visited:
            continue
        visited.add(vertex)
        stack.extend(e.other_vert(vertex) for e in vertex.link_edges)
    if len(visited)!=len(bm.verts):
        raise ValueError("tail contains disconnected shells")
    bm.free()
    quads=np.asarray([f for f in faces if len(f)==4],dtype=np.int64).reshape(-1,4)
    tri=np.asarray([f for f in faces if len(f)==3],dtype=np.int64).reshape(-1,3)
    if len(quads)+len(tri)!=len(faces):
        raise ValueError("unexpected polygon size")
    return v,n,quads,tri


def unwrap_and_bind(P,Q,tri,S,SF):
    ff=[a for a in [Q[:,[0,1,2]],Q[:,[0,2,3]],tri] if len(a)]
    F=np.vstack(ff)
    b=BVHTree.FromPolygons(S.tolist(),SF.tolist(),all_triangles=True)
    pts=[];faces=[];dist=[]
    for p in P:
     r,n,i,d=b.find_nearest(p); pts.append(tuple(r)); faces.append(i); dist.append(d)
    pts=np.asarray(pts);faces=np.asarray(faces);T=S[SF[faces]];v0=T[:,1]-T[:,0];v1=T[:,2]-T[:,0];v2=pts-T[:,0]
    dot=lambda a,b:np.einsum('ij,ij->i',a,b)
    aa=dot(v0,v0); bb=dot(v0,v1); cc=dot(v1,v1); dd=dot(v2,v0);ee=dot(v2,v1)
    den=np.maximum(aa*cc-bb*bb,1e-28); y=(cc*dd-bb*ee)/den; z=(aa*ee-bb*dd)/den
    bw=np.clip(np.c_[1-y-z,y,z],0,1);bw/=bw.sum(1)[:,None]
    # Use one smooth manifold, one unwrap; charts have no influence on render geometry or shared shade normals.
    me=bpy.data.meshes.new('Chibi closed Y skin');me.from_pydata(P.tolist(),[],F.tolist());me.update()
    obj=bpy.data.objects.new('Whale skin',me);bpy.context.collection.objects.link(obj);bpy.context.view_layer.objects.active=obj;obj.select_set(True)
    for other in bpy.context.selected_objects:
     if other!=obj:other.select_set(False)
    bpy.ops.object.mode_set(mode='EDIT');bpy.ops.mesh.select_all(action='SELECT')
    bpy.ops.uv.smart_project(angle_limit=1.08,island_margin=.007,scale_to_bounds=True)
    bpy.ops.object.mode_set(mode='OBJECT'); data=me.uv_layers.active.data;uv=np.empty((len(me.loops),2),np.float32); data.foreach_get('uv',uv.ravel());uv=uv.reshape(-1,3,2);uv[:,:,1]=1-uv[:,:,1]
    if len(uv)!=len(F) or not np.isfinite(uv).all() or np.ptp(uv[:,:,[0,1]])<.5:raise ValueError('invalid UV charts')

    return F,uv,bw,SF[faces],np.asarray(dist),float(np.linalg.norm(np.einsum('ni,nij->nj',bw,T)-pts,axis=1).max()*1000)


def main():
    parser=argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--surface',type=Path,required=True)
    parser.add_argument('--mesh',type=Path,required=True)
    args=parser.parse_args(sys.argv[sys.argv.index('--')+1:])
    with np.load(args.surface) as data:
        P,N,Q,tri=close_surface(data['points'],data['quads'])
        F,uv,bary,sourceTri,dist,error=unwrap_and_bind(P,Q,tri,data['source'],data['sourceFaces'])
    if error>0.02:
        raise ValueError(f"barycentric correspondence residual {error:.6f} mm")
    np.savez_compressed(args.mesh,points=P,normal=N,faces=F,uv=uv,bary=bary,sourceTri=sourceTri,dist=dist)
    print(f"closed surface {len(P)} vertices, {len(F)} triangles, barycentric max {error:.6f}mm",flush=True)


if __name__=='__main__':
    main()
