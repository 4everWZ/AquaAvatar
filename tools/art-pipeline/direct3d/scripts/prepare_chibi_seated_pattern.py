"""Annotate a private Chibi GLB with a seated rear-pattern calibration.

The actual visible standing pose supplies the pelvis-relative targets. The source
glTF poses, weights, materials and binary buffer are carried over unchanged.
"""
import argparse
import json
import re
import struct
from pathlib import Path

import numpy as np

from runtime_review_skin import RuntimeSkin

HERE = Path(__file__).resolve().parent
ROOT = HERE.parents[3]
HIP = "J_Bip_C_Hips"
FIELD = "aquaSeatedRear"
GOLD = "Trim | drawn warm gold cord"
BACK_NAME = re.compile(r"J_Sec_([LR])_SkirtBack([12])_(0[1-4])")
BASE = {
    "Continuous hem border": "Binding | indigo silk",
    "Continuous hem border.001": GOLD, "Continuous hem border.002": GOLD,
    "Pleated navy overskirt • rear caudal opening": "Skirt | deep indigo wool satin",
    "Rounded ruffle piping 1": "Pale lilac cloth turn 1",
    "Rounded ruffle piping 2": "Pale lilac cloth turn 2",
    "Ruffled gathered petticoat tier 1": "Petticoat | warm ivory.001",
    "Ruffled gathered petticoat tier 2": "Petticoat | shadow lavender",
}
ORNAMENTS = {
    f"{group} {suffix}": GOLD
    for group, suffixes in {
        "Crossed gold stems": ("00", "11"),
        "Fine linking arch": ("00", "00.001", "01", "10.001", "11", "11.001"),
        "Gold petal embroidery": ("00", "00.001", "01", "10.001", "11", "11.001"),
        "Tiny gold cross": ("00", "11"),
    }.items()
    for suffix in suffixes
}

def relative_joints(nodes, world):
    names = [n.get("name",f"Node_{i}") for i,n in enumerate(nodes)]
    targets = sorted(name for name in names if BACK_NAME.fullmatch(name))
    expected = {f"J_Sec_{side}_SkirtBack{level}_0{i}" for side in "LR" for level in (1,2) for i in range(1,5)}
    if len(targets) != 16 or set(targets) != expected or names.count(HIP) != 1:
        raise ValueError("Expected the measured Chibi pelvis and 16 rear skirt bones")
    parents = {child: i for i, node in enumerate(nodes) for child in node.get("children",[])}
    inverse_hip = np.linalg.inv(world[names.index(HIP)])
    rows = []
    for name in targets:
        i = names.index(name); side,level,num=BACK_NAME.fullmatch(name).groups()
        parent_name = f"J_Bip_{side}_UpperLeg" if level=="1" else f"J_Sec_{side}_SkirtBack1_{num}"
        if parents.get(i) is None or names[parents[i]]!=parent_name:
            raise ValueError(f"Unexpected source hierarchy: {name}")
        rel = inverse_hip @ world[i]
        if (not np.all(np.isfinite(rel)) or not np.allclose(rel[3],[0,0,0,1],atol=1e-5)
            or abs(np.linalg.det(rel[:3,:3])) < 1e-6):
            raise ValueError(f"Invalid reference matrix: {name}")
        rows.append({"name":name, "hipLocal":rel.T.flatten().tolist()})  # WebGL column-major
    return rows

def standing_reference(capture,names):
    meta=json.loads(capture.read_text(encoding="utf-8"))
    if meta.get("nodeNames")!=names:raise ValueError("Capture and source use different rigs")
    contacts=meta.get("contacts") or []
    if not contacts or not np.isfinite(contacts[0].get("seat",np.nan)) or not 0 <= contacts[0]["seat"] < .01:
        raise ValueError("Reference must be an actual unseated standing frame")
    speed=np.asarray(contacts[0].get("rootVelocity",[]),dtype=float)
    if speed.shape!=(3,) or not np.all(np.isfinite(speed)) or np.linalg.norm(speed)>.005:
        raise ValueError("Standing reference is moving or has no root velocity")
    s=meta["sweep"];filename=s["bin"]
    if Path(filename).name!=filename or s["nodes"]!=len(names) or s["frames"]<1:
        raise ValueError("Invalid capture matrix buffer")
    path=capture.parent/filename
    if path.stat().st_size!=s["frames"]*len(names)*64:raise ValueError("Incomplete capture")
    return np.fromfile(path,dtype="<f4",count=len(names)*16).reshape(-1,4,4).transpose(0,2,1).astype(float)

def annotate(source,capture,out,repo=ROOT):
    source=source.resolve(strict=True);out=out.resolve();repo=repo.resolve()
    if out.suffix.lower()!=".glb" or out.exists() or out==source:
        raise ValueError("Choose a new private .glb output; never replace the source")
    if out.is_relative_to(repo) and not out.is_relative_to(repo/".local"):
        raise ValueError("A generated candidate belongs in .local, outside tracked source assets")
    s=RuntimeSkin(source);j=s.json;nodes=j["nodes"]
    names=[n.get("name",f"Node_{i}") for i,n in enumerate(nodes)]
    if "Aqua Q reference caudal skin" not in names or "Q05 skirt lining" not in names:
        raise ValueError("This calibration only supports the measured Chibi asset")
    extras=j["asset"].setdefault("extras",{})
    if FIELD in extras:raise ValueError("Source already carries a rear-pattern recipe")
    joints=relative_joints(nodes,standing_reference(capture,names))
    joint_ids={names.index(row["name"]) for row in joints};surfaces=[]
    for name,material in (BASE|ORNAMENTS).items():
        if names.count(name)!=1:raise ValueError(f"Expected one verified separated garment node: {name}")
        n=nodes[names.index(name)];skin=j["skins"][n["skin"]];mesh=j["meshes"][n["mesh"]]
        target=[pr for pr in mesh["primitives"] if "material" in pr and j["materials"][pr["material"]].get("name")==material]
        if len(mesh["primitives"])!=1 or len(target)!=1:raise ValueError(f"Expected one verified garment primitive: {name}/{material}")
        attr=target[0]["attributes"];ix=s.a(attr["JOINTS_0"]);wt=s.a(attr["WEIGHTS_0"])
        if not np.any(np.isin(np.asarray(skin["joints"])[ix],list(joint_ids)) & (wt>1e-8)):
            raise ValueError(f"Missing actual rear-skeleton weights on {name}")
        surfaces.append({"node":name,"material":material})
    extras[FIELD]={"version":1,"hip":HIP,"reference":"captured-standing-hips-local","joints":joints,"surfaces":surfaces}
    # Re-encode only the JSON header. The complete original BIN chunk (including padding) follows verbatim.
    header=json.dumps(j,ensure_ascii=False,separators=(",",":"),allow_nan=False).encode()
    header+=b" "*(-len(header)%4)
    out.parent.mkdir(parents=True,exist_ok=True)
    with source.open("rb") as f:
        magic,ver,total,oldlen,tag=struct.unpack("<4sIII4s",f.read(20))
        if magic!=b"glTF" or ver!=2 or tag!=b"JSON" or total!=source.stat().st_size:
            raise ValueError("Expected complete GLB v2")
        f.seek(20+oldlen);tail=f.read()
    if len(tail)<8 or tail[4:8]!=b"BIN\0":raise ValueError("Missing original binary chunk")
    with out.open("xb") as f:
        f.write(struct.pack("<4sIII4s",b"glTF",2,20+len(header)+len(tail),len(header),b"JSON"));f.write(header);f.write(tail)
    return extras[FIELD]

if __name__=="__main__":
    p=argparse.ArgumentParser(description=__doc__);p.add_argument("--source",type=Path,required=True);p.add_argument("--capture",type=Path,required=True);p.add_argument("--out",type=Path,required=True)
    a=p.parse_args();r=annotate(a.source,a.capture,a.out);print(f"{len(r['surfaces'])} clothing primitives, {len(r['joints'])} hip-relative joints; original binary and bind unchanged.")
