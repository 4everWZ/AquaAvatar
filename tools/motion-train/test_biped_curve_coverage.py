import unittest
import numpy as np
import importlib.util

HAS_SCIPY=importlib.util.find_spec('scipy') is not None
if HAS_SCIPY:
    from fit_biped_curve_coverage import fit_curves, predictions


@unittest.skipUnless(HAS_SCIPY,'Optional CPU fitting requires SciPy; run with existing research environment')
class ConstrainedBipedFit(unittest.TestCase):
    def test_endpoints_monotonic_and_positive_interior(self):
        u=np.linspace(0,1,33)
        # Deliberately non-monotone and negative synthetic data should still
        # result in a monotonic horizontal path with positive clearance.
        rows=[dict(group=7,horizontal=u+0.35*np.sin(4*np.pi*u),vertical=np.sin(np.pi*u)),
              dict(group=16,horizontal=u-0.3*np.sin(3*np.pi*u),vertical=np.sin(np.pi*u)*(1-.5*u)),
              dict(group=91,horizontal=u,vertical=np.maximum(0,np.sin(2*np.pi*u)))]
        coeff=fit_curves(rows)
        h,z=predictions(coeff)
        self.assertAlmostEqual(h[0],0.)
        self.assertAlmostEqual(h[-1],1.)
        self.assertGreaterEqual(float(np.diff(h).min()),-1e-9)
        self.assertAlmostEqual(z[0],0.)
        self.assertAlmostEqual(z[-1],0.,places=10)
        self.assertTrue((z[1:-1]>0).all())
        self.assertLessEqual(float(z.max()),1.0001)

if __name__ == '__main__':
    unittest.main()
