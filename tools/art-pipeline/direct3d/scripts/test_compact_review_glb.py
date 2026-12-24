import unittest
import json
import struct
from compact_review_glb import compact, read_glb

def encode(j, data):
    j = json.dumps(j).encode()
    j += b" "*((-len(j))%4)
    return struct.pack("<4sII", b"glTF",2,28+len(j)+len(data))+struct.pack("<I4s",len(j),b"JSON")+j+struct.pack("<I4s",len(data),b"BIN\0")+data

def sample():
    data = bytes(range(64))
    j = {"asset":{"version":"2.0"}, "buffers":[{"byteLength":64}],
         "bufferViews":[{"buffer":0,"byteOffset":s,"byteLength":n} for s,n in [(0,8),(12,16),(20,12),(40,4),(45,4)]],
         "accessors":[{"bufferView":i,"count":1,"type":"SCALAR","componentType":5126} for i in range(4)],
         "meshes":[{"primitives":[{"attributes":{"POSITION":1},"indices":2,"targets":[{"POSITION":3}]}]}],
         "images":[{"bufferView":4,"mimeType":"image/png"}]}
    j["accessors"][3].update(sparse={"count":1,"indices":{"bufferView":3,"componentType":5121},"values":{"bufferView":2}})
    return j,data

class CompactTest(unittest.TestCase):
    def test_overlap_sparse_and_alignment(self):
        j,d=sample()
        b,r=compact(encode(j,d))
        n,bin=read_glb(b)
        self.assertEqual((r["accessorsRemoved"],r["viewsRemoved"]),(1,1))
        self.assertEqual(n["meshes"][0]["primitives"][0]["attributes"]["POSITION"],0)
        self.assertEqual(n["accessors"][2]["sparse"]["values"]["bufferView"],1)
        v=n["bufferViews"]
        self.assertEqual(v[1]["byteOffset"]-v[0]["byteOffset"],8)
        for old,new in zip(j["bufferViews"][1:],v):
            self.assertEqual(old["byteOffset"]%4,new["byteOffset"]%4)
            self.assertEqual(d[old["byteOffset"]:old["byteOffset"]+old["byteLength"]],bin[new["byteOffset"]:new["byteOffset"]+new["byteLength"]])
        self.assertIsNone(compact(b)[0])

    def test_unknown_external_and_out_of_range(self):
        for change in (
            lambda j:j.update(extensionsUsed=["UNKNOWN"]),
            lambda j:j["asset"].update(extras={"privateAccessor":0}),
            lambda j:j["images"][0].update(uri="other.png"),
            lambda j:j["meshes"][0]["primitives"][0].update(indices=99),
            lambda j:j["bufferViews"][1].update(byteLength=100),
            lambda j:j["accessors"][1].update(max=[{"bufferView":0}])):
            j,d=sample()
            change(j)
            with self.assertRaises(ValueError):
                compact(encode(j,d))

if __name__ == "__main__":
    unittest.main()
