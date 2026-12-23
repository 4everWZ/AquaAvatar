"""Validate the seated-rear candidate from its actual GLB metadata and a recorded 60Hz sequence.

Run with Blender in background for BVHTree. The owner's mesh binary and default
bind are checked before replay. Contacts count unique garment faces.
"""
import argparse, json, sys
from pathlib import Path

import numpy as np
from mathutils.bvhtree import BVHTree

sys.path.insert(0,str(Path(__file__).resolve().parent))
from outer_sweep import by_mesh
from prepare_chibi_seated_pattern import BASE, ORNAMENTS, FIELD
from runtime_review_skin import RuntimeSkin

def mesh_tree(points,faces):
    return BVHTree.FromPolygons(points.tolist(),faces.tolist(),all_triangles=True)

def contacts(surface, barriers):
    return [len({i for i,_ in surface.overlap(t)}) for t in barriers]

def calibrate(source,candidate):
    a=RuntimeSkin(source);b=RuntimeSkin(candidate)
    profile=b.json["asset"].get("extras",{}).pop(FIELD)
    if not b.json["asset"]["extras"] and "extras" not in a.json["asset"]: b.json["asset"].pop("extras")
    if a.json!=b.json or a.bin!=b.bin:raise ValueError("Expected unchanged original glTF and binary except profile")
    allowed=BASE|ORNAMENTS; surfaces=profile["surfaces"]
    if len(surfaces)!=len(allowed) or {s["node"]:s["material"] for s in surfaces}!=allowed:raise ValueError("Invalid primitive scope")
    names=[n.get("name",f"Node_{i}") for i,n in enumerate(a.json["nodes"])]
    hip=names.index(profile["hip"]);joints=[names.index(row["name"]) for row in profile["joints"]]
    ref=np.array([row["hipLocal"] for row in profile["joints"]]).reshape(-1,4,4).transpose(0,2,1)
    return a,names,hip,joints,ref

def run(src,candidate,capture,out,stride):
    if stride<1 or out.exists():raise ValueError("Use a positive replay stride and a new report")
    a,names,hip,joints,ref=calibrate(src,candidate)
    m=json.loads(capture.read_text());s=m["sweep"]
    if m["nodeNames"]!=names or s["nodes"]!=len(names) or len(m["contacts"])!=s["frames"]:raise ValueError("Capture belongs to another rig")
    W=np.memmap(capture.parent/s["bin"],dtype="<f4",mode="r",shape=(s["frames"],s["nodes"],4,4)).transpose(0,1,3,2)
    # by_mesh concatenates primitives per node. Every corrected node here has one verified primitive.
    geom=by_mesh(a,W[0],all_layers=True,extra_roles={n:"ornament" for n in ORNAMENTS})
    G0=geom(W[0]); outer=next(n for n,(role,*_) in G0.items() if role=="overskirt")
    barriers=[next(n for n,(r,*_) in G0.items() if r==tag) for tag in ("bloomers","tail","rim")]
    active=tuple(BASE|ORNAMENTS); snapshots={0,45,100,195,315,375,len(W)-1}
    ii=sorted(set(range(0,len(W),stride))|{i for i in snapshots if i<len(W)})
    rows=[];last=None
    for k in ii:
        w=W[k];orig=geom(w);seat=float(m["contacts"][k]["seat"])
        t=np.clip((seat-.02)/.12,0,1);weight=t*t*(3-2*t)
        if weight>0:
            corr=w.copy();corr[joints]=(1-weight)*w[joints]+weight*(w[hip]@ref)
            result=geom(corr)
        else:result=orig
        bodies=[mesh_tree(*orig[n][1:]) for n in barriers]
        seats=[mesh_tree(np.array(z["vertices"]),np.arange(len(z["vertices"])).reshape(-1,3)) for z in m.get("seatMeshes",{}).get(str(k),[])]
        def outer_contact(g):
            tree=mesh_tree(*g[outer][1:])
            return tree,contacts(tree,bodies)+[sum(contacts(tree,seats))]
        oldt,old=outer_contact(orig);newt,new=outer_contact(result)
        row={"tick":k,"seat":seat,"weight":float(weight),"oldOuter":old,"newOuter":new,"seatPresent":bool(seats)}
        v=np.concatenate([result[n][1] for n in active]);o=np.concatenate([orig[n][1] for n in active])
        row["maxDisplacementMm"]=float(np.linalg.norm(v-o,axis=1).max()*1000)
        if last is not None:
            lastk,ov,oo=last
            row["previousTick"]=lastk
            row["stepMaxMm"]=[float(np.linalg.norm(x-y,axis=1).max()*1000) for x,y in ((o,oo),(v,ov))]
        if k in snapshots:
            row["otherLayerContacts"]={}
            for n in BASE:
                if n!=outer:
                    t0=mesh_tree(*result[n][1:]);row["otherLayerContacts"][n]=contacts(t0,bodies)+[sum(contacts(t0,seats))]
            # Distances along the actual decorative mesh are sampled on the vertices affected by back bones only.
            ornaments=[];ungated=[];limited=[]
            for n in ORNAMENTS:
                nn=next(x for x in a.json["nodes"] if x.get("name")==n)
                p=a.json["meshes"][nn["mesh"]]["primitives"][0];at=p["attributes"];skin=a.json["skins"][nn["skin"]]
                ids=np.asarray(skin["joints"])[a.a(at["JOINTS_0"])]; affected=np.any(np.isin(ids,joints)&(a.a(at["WEIGHTS_0"])>1e-6),axis=1)
                for group,tree,points in ((ornaments,oldt,orig[n][1]),(ungated,newt,orig[n][1]),(limited,newt,result[n][1])):
                    group.extend(tree.find_nearest(vv.tolist())[3]*1000 for vv in points[affected])
            row["goldDistanceMaxMmOriginalUncorrectedCorrected"]=[float(max(x)) for x in (ornaments,ungated,limited)]
            lining=orig.get("Q05 skirt lining")
            if lining:row["originalDeepLiningPants"]=contacts(mesh_tree(*lining[1:]),bodies[:1])[0]
        last=k,v,o;rows.append(row)
    summary={"scope":"24 verified clothing primitives; native full body, pants, tail, rim and seat remain original", "capture":str(capture),"sourceRateHz":s["tickRate"],"stride":stride,"obstructions":["bloomers","tail","tail hole","seat"],"rows":rows}
    out.parent.mkdir(exist_ok=True,parents=True);out.write_text(json.dumps(summary,indent=2))
    on=[r for r in rows if r["weight"]>0];off=[r for r in rows if r["weight"]==0]
    print("active",len(on),"peak exterior contacts before/after",[max(r["oldOuter"][i] for r in on) for i in range(4)],[max(r["newOuter"][i] for r in on) for i in range(4)],"inactive",len(off),"max displacement",max(r["maxDisplacementMm"] for r in off))

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--source",type=Path,required=True);p.add_argument("--candidate",type=Path,required=True);p.add_argument("--capture",type=Path,required=True);p.add_argument("--out",type=Path,required=True);p.add_argument("--stride",type=int,default=1)
    args=p.parse_args(sys.argv[sys.argv.index("--")+1:]);run(args.source,args.candidate,args.capture,args.out,args.stride)
