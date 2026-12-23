"""Numerical regression fixtures for anatomical transfer and local sculpt safeguards."""
from pathlib import Path
import sys
import unittest
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
from caudal_pigment import PaintedFlukes, fit_fluke_displacement, pigment

class WaterSilk(unittest.TestCase):
    def paint(self):
        # Distinct pigments in each leaf, a saturated costume above, and a purple non-body shadow beneath.
        a=np.full((1536,1024,3),[248,248,250],np.uint8);a[1340:1488,:512]=[32,100,240]
        a[1340:1488,512:]=[35,140,232];a[1488:1501]=[100,90,161];a[1301:1340]=[210,20,25]
        return PaintedFlukes(a)
    def test_left_and_right_are_independent_and_cast_shadow_is_excluded(self):
        ref=self.paint();q=ref.sample(np.array([.55,.55,.97]),np.array([-1,1,1]),np.array([.5,.5,1]))
        np.testing.assert_allclose(q,[[32,100,240],[35,140,232],[35,140,232]],atol=.1)
    def test_fork_belly_and_leaf_dorsum_have_different_paint_at_equal_span(self):
        ref=self.paint()
        def sample(leaf,up,dorsal,side,u,t=.6):
            return pigment(np.array([[u,.5,leaf,dorsal,up,.70,.1,side,t]],float),ref)[0].astype(int)
        high=sample(1,1,1,1,.64);low=sample(1,-1,-1,1,.64);belly=sample(0,-1,-1,1,.1)
        self.assertGreater(belly[0]-low[0],100);self.assertGreater(high[1]-low[1],25)
        self.assertGreater(sample(1,1,1,1,.64)[1]-sample(1,1,1,-1,.64)[1],25)
    def test_fragile_faces_do_not_freeze_the_other_lobe(self):
        n=11;v=np.asarray([(x,y,0.) for y in range(n) for x in range(n)],float)
        f=np.asarray([t for y in range(n-1) for x in range(n-1) for t in ((y*n+x,y*n+x+1,(y+1)*n+x),((y+1)*n+x,y*n+x+1,(y+1)*n+x+1))])
        goal=v.copy();goal[:,2]+=.08*v[:,0];goal[2*n+3,0]+=2.25
        safe,report=fit_fluke_displacement(v,goal,f)
        self.assertGreater(report['minimumFaceCosine'],.2);self.assertGreater(report['dampedVertices'],0)
        self.assertLess(safe[2*n+3,0],goal[2*n+3,0]);np.testing.assert_array_equal(safe[-1],goal[-1])
    def test_wrong_reference_shape_is_rejected(self):
        with self.assertRaises(ValueError):PaintedFlukes(np.zeros((200,150,3),np.uint8))

if __name__=='__main__':unittest.main()
