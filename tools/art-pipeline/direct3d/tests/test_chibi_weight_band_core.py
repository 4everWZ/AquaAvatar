from pathlib import Path
import sys, unittest,numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
from chibi_weight_band_core import c1_flat_gradient,side_fraction,SHOULDERS
class BandTests(unittest.TestCase):
 def test_monotonic_and_bounded(self):
  x=np.linspace(-.5,1.5,2001);y=c1_flat_gradient(x)
  self.assertTrue((np.diff(y)>=-1e-12).all());self.assertEqual(y[0],0);self.assertEqual(y[-1],1)
  self.assertLessEqual(np.max(np.diff(y)/np.diff(x)),1/.85+1e-9)
 def test_continuous_shoulders(self):
  e=1e-6
  self.assertLess(abs((c1_flat_gradient(e)-c1_flat_gradient(0))/e),1e-4)
  self.assertLess(abs((c1_flat_gradient(1)-c1_flat_gradient(1-e))/e),1e-4)
 def test_measured_left_right_sides(self):
  self.assertEqual(side_fraction(0,'R'),0);self.assertEqual(side_fraction(130,'R'),1)
  self.assertEqual(side_fraction(224,'L'),1);self.assertEqual(side_fraction(354,'L'),0)
  for side in ('R','L'):
   lo,hi=SHOULDERS[side];self.assertAlmostEqual(side_fraction((lo+hi)/2,side),.5)
if __name__=='__main__':unittest.main()
