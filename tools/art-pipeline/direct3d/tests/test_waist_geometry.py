"""A known cloth aperture distinguishes a passing shaft from a real oversized cross-section."""
import unittest
import sys
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
from waist_geometry import unique_boundary, hole_test, compare, slice_segments

def tube(radius,zs,n=72):
    theta=np.arange(n)*2*np.pi/n
    v=np.vstack([np.column_stack((radius*np.cos(theta),radius*np.sin(theta),np.full(n,z))) for z in zs])
    f=[]
    for i in range(len(zs)-1):
        for k in range(n):
            a=i*n+k;b=i*n+(k+1)%n;f.extend(((a,b,b+n),(a,b+n,a+n)))
    return v,np.asarray(f)

class WaistTest(unittest.TestCase):
    def parts(self,r):
        cv,cf=tube(1.,[0.,-2.])
        rim,_=tube(1.04,[-.01,.01])
        return {'pants':(cv,cf,'bloomers'),'ring':(rim,cf,'rim'),'tail':(*tube(r,[-1.4,.4]),'tail')}
    def test_identifies_sewn_opening_instead_of_waist_hem(self):
        p=self.parts(.75);r=hole_test(p)
        self.assertEqual((r['allClosedClothBoundaryLoops'],r['nearTrimCandidateLoops'],r['raysWithBothCurves']),(2,1,128))
        self.assertEqual(r['skinOutsideProjectedOpening'],0)
        self.assertAlmostEqual(r['projectedClearanceMmQ0Q50Q100'][1],250,delta=1)
    def test_oversized_section_exceeds_hole_on_every_tested_direction(self):
        r=hole_test(self.parts(1.15));self.assertEqual(r['skinOutsideProjectedOpening'],128)
        self.assertAlmostEqual(r['projectedClearanceMmQ0Q50Q100'][1],-150,delta=1)
    def test_uv_seam_duplicates_do_not_create_extra_holes(self):
        p,f=tube(1,[-1,1]);v=p[f.ravel()];tri=np.arange(len(v)).reshape(-1,3)
        self.assertEqual(sorted(map(len,unique_boundary(v,tri))),[72,72])
        self.assertEqual(len(slice_segments(v,tri,[0,0,0],[0,0,1])),144)
    def test_same_total_intersection_can_move_to_other_faces(self):
        x=compare({'skirt':{'role':'outer','faces':{2,5}}},{'skirt':{'role':'outer','faces':{2,8}}})
        self.assertEqual(x['byLayer']['outer'],{'original':2,'working':2,'new':1,'cleared':1})
if __name__=='__main__':unittest.main()
