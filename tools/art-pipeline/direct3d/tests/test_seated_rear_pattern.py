"""The seated correction must not change a default pose, a byte of skin data, or any body material."""
import json
import struct
import sys
import tempfile
import unittest
from pathlib import Path

import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"scripts"))
from prepare_chibi_seated_pattern import BASE,ORNAMENTS,FIELD,annotate
from runtime_review_skin import RuntimeSkin


def fixture(root):
    nodes=[{"name":"J_Bip_C_Hips","children":[1,2]},{"name":"J_Bip_L_UpperLeg","children":[]},{"name":"J_Bip_R_UpperLeg","children":[]}]
    for thigh,side in enumerate("LR",1):
        for number in range(1,5):
            idx=len(nodes);nodes[thigh]["children"].append(idx)
            nodes.extend([{"name":f"J_Sec_{side}_SkirtBack1_0{number}","children":[idx+1]},{"name":f"J_Sec_{side}_SkirtBack2_0{number}"}])
    skin_count=len(nodes);nodes.extend([{"name":"Q05 skirt lining"},{"name":"Aqua Q reference caudal skin"}])
    raw=bytearray();bv=[];acc=[]
    def add(data,kind,typ):
        data=np.ascontiguousarray(data);off=len(raw);raw.extend(data.tobytes());raw.extend(bytes(-len(raw)%4))
        bv.append({"buffer":0,"byteOffset":off,"byteLength":data.nbytes});acc.append({"bufferView":len(bv)-1,"componentType":kind,"type":typ,"count":len(data)})
        return len(acc)-1
    pos=add(np.float32([[0,0,0],[0,1,0],[1,0,0]]),5126,"VEC3")
    joints=add(np.tile(np.uint16([[3,0,0,0]]),(3,1)),5123,"VEC4");weights=add(np.tile(np.float32([[1,0,0,0]]),(3,1)),5126,"VEC4")
    ibm=add(np.tile(np.eye(4,dtype="<f4").flatten(),(skin_count,1)),5126,"MAT4");mats=[];meshes=[]
    for node,mat in (BASE|ORNAMENTS|{"unrelated source body":"Trim | drawn warm gold cord"}).items():
        if mat not in mats:mats.append(mat)
        nodes.append({"name":node,"mesh":len(meshes),"skin":0});meshes.append({"primitives":[{"material":mats.index(mat),"attributes":{"POSITION":pos,"JOINTS_0":joints,"WEIGHTS_0":weights}}]})
    obj={"asset":{"version":"2.0","extras":{"existing":"keep"}},"nodes":nodes,"materials":[{"name":s} for s in mats],"meshes":meshes,"skins":[{"joints":list(range(skin_count)),"inverseBindMatrices":ibm}],"buffers":[{"byteLength":len(raw)}],"bufferViews":bv,"accessors":acc}
    blob=json.dumps(obj).encode();blob+=b" "*(-len(blob)%4);source=root/"source.glb"
    source.write_bytes(struct.pack("<4sIII4s",b"glTF",2,28+len(blob)+len(raw),len(blob),b"JSON")+blob+struct.pack("<I4s",len(raw),b"BIN\0")+raw)
    world=np.tile(np.eye(4,dtype="<f4"),(len(nodes),1,1));world[:,0,3]=2;world[3,1,3]=.25
    world.transpose(0,2,1).astype("<f4").tofile(root/"pose.bin")
    meta={"nodeNames":[n["name"] for n in nodes],"sweep":{"bin":"pose.bin","nodes":len(nodes),"frames":1},"contacts":[{"seat":0,"rootVelocity":[0,0,0]}]};capture=root/"pose.json";capture.write_text(json.dumps(meta))
    return source,capture,meta


class SeatedPatternTests(unittest.TestCase):
    def test_preserves_every_original_field_and_binary_and_targets_only_reviewed_surfaces(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);source,capture,meta=fixture(root);out=root/"candidate.glb"
            annotate(source,capture,out,root/"not-the-checkout")
            old=RuntimeSkin(source);new=RuntimeSkin(out);profile=new.json["asset"]["extras"].pop(FIELD)
            self.assertEqual(old.json,new.json);self.assertEqual(old.bin,new.bin)
            self.assertEqual(len(profile["joints"]),16);self.assertEqual(len(profile["surfaces"]),24)
            self.assertNotIn("unrelated source body",[v["node"] for v in profile["surfaces"]])
            first=next(v for v in profile["joints"] if v["name"]=="J_Sec_L_SkirtBack1_01")
            self.assertEqual(first["hipLocal"][12:15],[0,.25,0])
            with self.assertRaisesRegex(ValueError,"new private"):annotate(source,capture,out)
            with self.assertRaisesRegex(ValueError,"already carries"):annotate(out,capture,root/"second.glb")

    def test_refuses_captured_seat_wrong_rig_and_missing_measurement(self):
        with tempfile.TemporaryDirectory() as d:
            root=Path(d);source,capture,meta=fixture(root);out=root/"candidate.glb"
            for field,value,reason in (("seat",.8,"unseated"),("rootVelocity",[.1,0,0],"moving")):
                original=meta["contacts"][0][field];meta["contacts"][0][field]=value;capture.write_text(json.dumps(meta))
                with self.assertRaisesRegex(ValueError,reason):annotate(source,capture,out)
                self.assertFalse(out.exists());meta["contacts"][0][field]=original
            meta["nodeNames"][3]="wrong";capture.write_text(json.dumps(meta))
            with self.assertRaisesRegex(ValueError,"different rigs"):annotate(source,capture,out)

if __name__=="__main__":unittest.main()
