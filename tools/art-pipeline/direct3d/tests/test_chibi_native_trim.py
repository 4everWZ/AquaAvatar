import sys
from pathlib import Path
import unittest
import numpy as np

sys.path.insert(0,str(Path(__file__).resolve().parents[1]/"scripts"))
from export_chibi_skirt_native_grid import bind_trim, material_frame, native_quads


class NativeTrimTests(unittest.TestCase):
    def test_full_section_reconstructed_on_parent_column(self):
        c = np.linspace(-1,1,9)
        grid = np.array([np.column_stack((c, .3*c*c+row, .2*c*row)) for row in (0.,.3,.8)])
        theta = np.arange(8)*np.pi/4
        for lo,hi,alpha in ((1,2,np.linspace(.1,.9,len(c))),(2,2,np.zeros(len(c)))):
            p, frame = material_frame(grid,lo,hi,alpha)
            local = np.broadcast_to(np.stack((0*theta,.006*np.cos(theta),.005*np.sin(theta)),axis=1),(len(c),8,3)).copy()
            local[:,:,2] += .013
            rings = p[:,None]+np.einsum("nij,nkj->nki",frame,local)
            data = bind_trim(grid,lo,hi,rings)
            q, m = material_frame(grid,lo,hi,data["alpha"])
            restored = q[:,None]+np.einsum("nij,nkj->nki",m,data["offset"][:,None]+data["section"])
            np.testing.assert_allclose(restored,rings,atol=1e-13)
            self.assertGreater(np.linalg.norm(restored[-1].mean(0)-restored[0].mean(0)),1.9)

    def test_tube_closes_each_section_but_not_tail_passage(self):
        q = native_quads(355,8,True)
        self.assertEqual(q.shape,(354*8,4))
        np.testing.assert_array_equal(q[7],[7,15,8,0])
        self.assertTrue(np.all(np.ptp(q//8,axis=1)==1))
        self.assertEqual(native_quads(11,355).shape,(10*354,4))

    def test_collapsed_parent_rejected(self):
        grid = np.zeros((3,6,3))
        with self.assertRaisesRegex(ValueError,"Collapsed strip"):
            bind_trim(grid,1,2,np.zeros((6,8,3)))
        with self.assertRaisesRegex(ValueError,"Collapsed or non-finite"):
            bind_trim(grid,2,2,np.zeros((6,8,3)))


if __name__=="__main__":
    unittest.main()
