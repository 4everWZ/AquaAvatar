"""CPU garment review: use the effective draw weights before the measured joint transform."""
from pathlib import Path
import sys
import unittest

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "scripts"))
from runtime_review_skin import RuntimeSkin


class DrawSurfaceTest(unittest.TestCase):
    def setUp(self):
        # One triangle and sparse corrective. glTF vertex data can be interleaved,
        # while sparse override values are packed and may have no base buffer view.
        self.r = RuntimeSkin.__new__(RuntimeSkin)
        self.r.bin = bytearray()
        self.r.json = {"accessors": [], "bufferViews": []}
        self.views = self.r.json["bufferViews"]
        self.acc = self.r.json["accessors"]

        def view(data, **fields):
            self.r.bin.extend(b"\x00" * (-len(self.r.bin) % 4))
            self.views.append({"byteOffset": len(self.r.bin), "byteLength": len(data), **fields})
            self.r.bin.extend(data)
            return len(self.views) - 1

        def add(count, width, component=5126, **fields):
            self.acc.append({"count": count, "type": width, "componentType": component, **fields})
            return len(self.acc) - 1

        p = [[0, 0, 0, 77], [1, 0, 0, 77], [0, 1, 0, 77]]
        ia = add(3, "VEC3", bufferView=view(np.asarray(p,"<f4").tobytes(),byteStride=16))
        n = np.tile([0, 1, 0], (3, 1)).astype("<f4")
        na = add(3,"VEC3",bufferView=view(n.tobytes()))
        jt = add(3,"VEC4",5121,bufferView=view(bytes(12)))
        wa = add(3,"VEC4",5121,bufferView=view(bytes([255,0,0,0] * 3)),normalized=True)
        ib = add(1,"MAT4",bufferView=view(np.eye(4,dtype="<f4").tobytes()))
        ind = view(bytes([255,1])); val = view(np.asarray([0,0,2,0],"<f4").tobytes())
        self.sp = add(3, "VEC3", sparse={"count": 1, "indices": {"bufferView": ind,"byteOffset":1,"componentType":5121},
                                        "values":{"bufferView":val,"byteOffset":4}})
        self.zero = add(3, "VEC3")
        # A second accessor uses the interleaved POSITION base + the same override.
        self.over = add(3, "VEC3", bufferView=self.acc[ia]["bufferView"], sparse=self.acc[self.sp]["sparse"])
        nr = add(3,"VEC3",bufferView=view(np.tile([1,-1,0],(3,1)).astype("<f4").tobytes()))
        pr = {"attributes":{"POSITION":ia,"NORMAL":na,"JOINTS_0":jt,"WEIGHTS_0":wa},
              "targets":[{"POSITION":self.sp,"NORMAL":nr},{"POSITION":self.zero}]}
        self.r.json.update(nodes=[{"mesh":0,"skin":0},{"name":"bone"}],
                           meshes=[{"primitives":[pr]}], skins=[{"joints":[1],"inverseBindMatrices":ib}])
        m=np.array([[0,-1,0,5],[1,0,0,3],[0,0,1,2],[0,0,0,1.]])
        self.world=np.array([np.eye(4).T.ravel(),m.T.ravel()])

    def test_pose_before_skin_and_separate_normals(self):
        actual,normal=self.r.primitive_surface(0,0,self.world,weights=[.5,1],with_normals=True)
        np.testing.assert_allclose(actual,[[5,3,2],[4,4,2],[4,3,2]])
        np.testing.assert_allclose(normal,np.tile([-1,1,0],(3,1))/np.sqrt(2))
        # An uploaded value below the actual shader upload cutoff leaves its geometry alone.
        base,_=self.r.primitive_surface(0,0,self.world)
        tiny,_=self.r.primitive_surface(0,0,self.world,weights=[.0001,0])
        np.testing.assert_array_equal(tiny,base)
        self.assertGreater(np.linalg.norm(actual[1]-base[1]),.99)

    def test_surface_specific_palette_and_sparse_base(self):
        eye=np.eye(4).T.ravel()
        points,_=self.r.primitive_surface(0,0,self.world,weights=[.5,0],joint_palette=eye)
        np.testing.assert_allclose(points,[[0,0,0],[1,1,0],[0,1,0]])
        np.testing.assert_allclose(self.r.a(self.over),[[0,0,0],[0,2,0],[0,1,0]])
        self.acc[self.over]["sparse"]["indices"]["byteOffset"]=0
        with self.assertRaises(ValueError):self.r.a(self.over)

    def test_implicit_inverse_bind_is_identity(self):
        known,_=self.r.primitive_surface(0,0,self.world,weights=[1,0])
        self.r.json["skins"][0].pop("inverseBindMatrices")
        actual,_=self.r.primitive_surface(0,0,self.world,weights=[1,0])
        np.testing.assert_array_equal(actual,known)

    def test_unmatched_draw_rejected(self):
        for bad in ([.5],[0,float("nan")]):
            with self.assertRaises(ValueError):
                self.r.primitive_surface(0,0,self.world,weights=bad)


if __name__ == "__main__":
    unittest.main()
