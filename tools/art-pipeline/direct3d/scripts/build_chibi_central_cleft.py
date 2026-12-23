"""Private, verified Chibi medial-cleft recipe. Run in Blender 5.3 Python.

Only the specified existing opposed-paint Q tail is modified. Existing input
GLB and original assets are read-only; all new outputs must not exist.
The 50×70×180 mm rounded negative volume is the accepted experimental cut,
not a free artist parameter. Do not apply to Mature or other topology variants.
"""
import argparse
import json
import struct
import sys
from pathlib import Path

import bpy
import bmesh
import numpy as np
from mathutils import Vector
from mathutils.bvhtree import BVHTree
from mathutils.kdtree import KDTree


def parse():
    parser = argparse.ArgumentParser(description=__doc__)
    for arg in ("source", "poses", "output"):
        parser.add_argument("--" + arg, type=Path, required=True)
    parser.add_argument("--repo", type=Path, default=Path(__file__).resolve().parents[4])
    parser.add_argument("--report", type=Path)
    args = parser.parse_args(sys.argv[sys.argv.index("--")+1:])
    for key in ("source", "poses", "output", "repo", "report"):
        q = getattr(args, key)
        if q is not None:
            setattr(args, key, q.resolve())
    for q in [args.source, args.poses]:
        if not q.is_file():
            raise FileNotFoundError(q)
    if args.source.suffix.lower() != ".glb" or args.output.suffix.lower() != ".glb":
        raise ValueError("only explicit GLB input and output")
    targets = [args.output] + ([args.report] if args.report else [])
    if len(set(targets)) != len(targets):
        raise ValueError("candidate and report must be separate")
    for q in targets:
        if q.exists() or q in (args.source, args.poses):
            raise FileExistsError(q)
        if not q.parent.is_dir():
            raise FileNotFoundError(q.parent)
    return args


def source_tail(runtime, source, poses):
    skin = runtime(source)
    j = skin.json
    names = [n.get("name", "") for n in j["nodes"]]
    nodes = [n for n in j["nodes"] if n.get("name") == "Aqua Q reference caudal skin"]
    if len(nodes) != 1 or "skin" not in nodes[0] or "mesh" not in nodes[0]:
        raise ValueError("expected one actual Q caudal skin")
    node = nodes[0]
    ps = j["meshes"][node["mesh"]]["primitives"]
    if len(ps) != 1:
        raise ValueError("expected one Q tail primitive")
    pr = ps[0]
    if "caudal cobalt" not in j["materials"][pr["material"]].get("name", ""):
        raise ValueError("unexpected Q material")
    attrs = pr["attributes"]
    if set(attrs) != {"POSITION","NORMAL","TEXCOORD_0","COLOR_0","JOINTS_0","WEIGHTS_0"} or pr.get("targets"):
        raise ValueError("unexpected source primitive semantics")
    meta = json.loads(poses.read_text(encoding="utf-8"))
    if meta.get("form") != "chibi" or meta.get("nodeNames") != names:
        raise ValueError("Q pose and GLB identities differ")
    W = np.asarray(meta["poses"]["neutral"]["world"], dtype=np.float64).reshape(-1,4,4).transpose(0,2,1)
    if len(W) != len(names) or not np.isfinite(W).all():
        raise ValueError("invalid neutral pose")
    old = {k:skin.a(a) for k,a in attrs.items()}
    F = skin.a(pr["indices"]).reshape(-1,3)
    rig = j["skins"][node["skin"]]
    pal = W[rig["joints"]] @ skin.a(rig["inverseBindMatrices"]).reshape(-1,4,4).transpose(0,2,1)
    weights = old["WEIGHTS_0"] / old["WEIGHTS_0"].sum(1)[:,None]
    if not np.isfinite(weights).all() or (weights < 0).any():
        raise ValueError("invalid original weights")
    M = np.einsum("nk,nkij->nij", weights, pal[old["JOINTS_0"]])
    P = np.einsum("nij,nj->ni", M[:,:3,:3], old["POSITION"]) + M[:,:3,3]
    if not np.isfinite(P).all():
        raise ValueError("non-finite source geometry")
    key = np.rint(P*1e7).astype(np.int64)
    _, idx, im = np.unique(key,axis=0,return_index=True,return_inverse=True)
    V = P[idx]
    # Geometry identity guards restrict the local recipe to this real Q shape,
    # rather than silently changing a different avatar carrying the same name.
    if len(V)!=36204 or len(F)!=72404 or not .635 < np.ptp(P[:,0]) < .642 or not .020 < P[:,1].min() < .023:
        raise ValueError("input does not match the reviewed organic-Y geometry")
    return skin, node, pr, old, P, F, pal, V, im


def cut_medial(P,F,V,im):
    T=im[F]
    valid=np.array([len(set(s))==3 for s in T])
    T=T[valid]
    cx=float((P[:,0].max()+P[:,0].min())/2)
    me=bpy.data.meshes.new("private existing tail")
    me.from_pydata(V.tolist(),[],T.tolist())
    me.update()
    obj=bpy.data.objects.new("private tail",me)
    bpy.context.collection.objects.link(obj)
    bpy.ops.mesh.primitive_uv_sphere_add(segments=48,ring_count=24,location=(cx,-.015,-.35))
    cutter=bpy.context.object
    cutter.scale=(.050,.070,.180)
    mod=obj.modifiers.new("single local medial Boolean","BOOLEAN")
    mod.operation="DIFFERENCE"
    mod.solver="EXACT"
    mod.object=cutter
    dg=bpy.context.evaluated_depsgraph_get()
    ev=obj.evaluated_get(dg)
    mm=ev.to_mesh()
    vv=np.array([tuple(v.co)for v in mm.vertices])
    mm.calc_loop_triangles()
    ff=np.array([tuple(t.vertices)for t in mm.loop_triangles])
    ev.to_mesh_clear()
    if len(vv)==0:
        raise ValueError("empty Boolean")
    bm=bmesh.new()
    try:
        vs=[bm.verts.new(x)for x in vv]
        for f in ff:
            bm.faces.new([vs[int(i)]for i in f])
        bm.verts.index_update()
        bm.edges.index_update()
        bm.faces.index_update()
        bad=sum(not e.is_manifold for e in bm.edges)
        badv=sum(not v.is_manifold for v in bm.verts)
        euler=len(bm.verts)-len(bm.edges)+len(bm.faces)
        volume=bm.calc_volume(signed=True)
        if bad or badv or euler!=2 or volume<=0:
            raise ValueError(f"Boolean topology unsafe {bad} {badv} {euler} {volume}")
    finally:
        bm.free()
    oldvol=float(np.einsum('ij,ij->i',V[T[:,0]],np.cross(V[T[:,1]],V[T[:,2]])).sum()/6)
    report={"sourceVertexCount":len(V),"resultVertexCount":len(vv),"faces":len(ff),
        "manifold":True,"Euler":euler,"oldVolumeL":oldvol*1000,
        "newVolumeL":volume*1000,"volumeLossPct":(oldvol-volume)/oldvol*100,
        "cutCx":cx,"cutRadii":[.050,.070,.180]}
    if not 0 < report["volumeLossPct"] < 1:
        raise ValueError("unexpected removed volume")
    return vv, ff, report


def rebind_and_write(s,node,pr,old,P,F,pal,V,T,im,output):
    J=s.json
    attrs=pr["attributes"]
    rig=J["skins"][node["skin"]]
    kd=KDTree(len(P))
    for i,q in enumerate(P):
        kd.insert(Vector(q),i)
    kd.balance()
    near=np.array([(kd.find(Vector(q))[1],kd.find(Vector(q))[2])for q in V])
    mapV=near[:,0].astype(int)
    real=near[:,1]<1e-6
    faces={tuple(sorted(im[f])):f for f in F}
    bvh=BVHTree.FromPolygons(P.tolist(),F.tolist(),all_triangles=True)
    vn=np.zeros_like(V)
    fn=np.cross(V[T[:,1]]-V[T[:,0]],V[T[:,2]]-V[T[:,0]])
    for i in range(3):
        np.add.at(vn,T[:,i],fn)
    vn/=np.maximum(np.linalg.norm(vn,axis=1,keepdims=True),1e-15)
    new=[]
    idx=[]
    lookup={}
    changed=0
    for tri in T:
        oldFace=faces.get(tuple(sorted(im[mapV[tri]]))) if real[tri].all() else None
        for vi in tri:
            q=V[vi]
            if oldFace is not None:
                oi=next(int(i)for i in oldFace if im[i]==im[mapV[vi]])
                key=("old",oi)
                if key not in lookup:
                    lookup[key]=len(new)
                    new.append([old[k][oi]for k in attrs])
            else:
                key=("new",int(vi))
                if key not in lookup:
                    hit,no,fi,dist=bvh.find_nearest(Vector(q))
                    fp=F[fi]
                    t=P[fp]
                    e=t[1:]-t[0]
                    bc=np.linalg.lstsq(e.T,np.asarray(hit)-t[0],rcond=None)[0]
                    b=np.maximum(np.r_[1-bc.sum(),bc],0)
                    b/=b.sum()
                    weights=np.zeros(len(rig["joints"]))
                    for i in range(3):
                        np.add.at(weights,old["JOINTS_0"][fp[i]],b[i]*old["WEIGHTS_0"][fp[i]])
                    ids=np.argsort(weights)[-4:][::-1]
                    w=weights[ids]
                    w/=w.sum()
                    M=np.einsum("k,kij->ij",w,pal[ids])
                    inv=np.linalg.inv(M[:3,:3])
                    pos=inv@(q-M[:3,3])
                    norm=inv@vn[vi]
                    norm/=max(1e-15,np.linalg.norm(norm))
                    rec={"POSITION":pos,"NORMAL":norm,
                        "TEXCOORD_0":b@old["TEXCOORD_0"][fp],
                        "COLOR_0":b@old["COLOR_0"][fp],
                        "JOINTS_0":ids,"WEIGHTS_0":w}
                    lookup[key]=len(new)
                    new.append([rec[k] for k in attrs])
                    changed+=1
            idx.append(lookup[key])
    bb=bytearray(s.bin[:J["buffers"][0]["byteLength"]])
    def put(arr,ty,dt,ctype,target):
        arr=np.ascontiguousarray(arr,dtype=dt)
        bb.extend(b'\0'*(-len(bb)%4))
        v=len(J["bufferViews"])
        J["bufferViews"].append({"buffer":0,"byteOffset":len(bb),"byteLength":arr.nbytes,"target":target})
        bb.extend(arr.tobytes())
        a={"bufferView":v,"componentType":ctype,"count":len(arr),"type":ty}
        J["accessors"].append(a)
        return len(J["accessors"])-1
    for i,(k,a)in enumerate(attrs.items()):
        shape=J["accessors"][a]["type"]
        ctype=J["accessors"][a]["componentType"]
        if ctype not in (5126,5123):
            raise ValueError("unexpected source accessor type")
        dt="<f4" if ctype==5126 else "<u2"
        attrs[k]=put([x[i]for x in new],shape,dt,ctype,34962)
        if k=="POSITION":
            a1=J["accessors"][attrs[k]]
            arr=np.array([x[i]for x in new])
            a1.update(min=arr.min(0).tolist(),max=arr.max(0).tolist())
    pr["indices"]=put(np.array(idx),"SCALAR","<u4",5125,34963)
    J["buffers"]=[{"byteLength":len(bb)}]
    h=json.dumps(J,separators=(",",":"),ensure_ascii=False).encode()
    h+=b" "*(-len(h)%4)
    bb.extend(b'\0'*(-len(bb)%4))
    # Exclusive creation; never overwrite installed/daily files.
    with output.open("xb") as out:
        out.write(struct.pack("<4sII",b"glTF",2,28+len(h)+len(bb))+struct.pack("<I4s",len(h),b"JSON")+h+struct.pack("<I4s",len(bb),b"BIN\0")+bb)
    return {"newMappedCorners":changed,"preservedOriginalCorners":len(new)-changed,"triangles":len(T),"outputBytes":output.stat().st_size}


def main():
    args=parse()
    sys.path.insert(0,str(args.repo/"tools/art-pipeline/direct3d/scripts"))
    from runtime_review_skin import RuntimeSkin
    s,node,pr,old,P,F,pal,V,im=source_tail(RuntimeSkin,args.source,args.poses)
    Q,T,report=cut_medial(P,F,V,im)
    report.update(rebind_and_write(s,node,pr,old,P,F,pal,Q,T,im,args.output))
    if args.report:
        with args.report.open("x",encoding="utf-8")as stream:
            json.dump(report,stream,indent=2)
    print(json.dumps(report,indent=2),flush=True)


if __name__=="__main__":
    main()
