"""A known cloth aperture distinguishes a passing shaft from a real oversized cross-section."""
import unittest
import sys
from pathlib import Path
import numpy as np
sys.path.insert(0,str(Path(__file__).resolve().parents[1]/'scripts'))
from waist_geometry import unique_boundary, hole_test, compare, slice_segments, fabric_bridges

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
    def test_actual_fabric_bridge_excludes_lower_side_hems(self):
        v=[];f=[]
        for x0,x1,y0,y1 in [(-1,-.5,-1,1),(-.5,.5,0,.6),(.5,1,-1,1)]:
            start=len(v);v.extend([[x0,y0,0],[x1,y0,0],[x1,y1,0],[x0,y1,0]]);f.extend([[start,start+1,start+2],[start,start+2,start+3]])
        rows=fabric_bridges(v,f,[[-.5,.6],[.5,.6],[.5,1.1],[-.5,1.1]])
        self.assertEqual([x['continuousBelowCutMm'] for x in rows],[600.0]*3)
        self.assertEqual([x['edgeToPatternMm'] for x in rows],[0]*3)
    def test_cut_changes_triangle_identities_only_on_that_object(self):
        old={'panel':{'role':'lining','faces':{9,10}},'hem':{'role':'lining','faces':{9}},'ring':{'role':'rim','faces':{3}}}
        new={'panel':{'role':'lining','faces':{9}},'hem':{'role':'lining','faces':set()},'ring':{'role':'rim','faces':{3}}}
        r=compare(old,new,['panel'])
        self.assertEqual(r['byLayer']['lining'],{'original':3,'working':1,'new':None,'cleared':None})
        self.assertEqual(r['byObject']['hem']['cleared'],1)
        self.assertEqual(r['byLayer']['rim']['new'],0)
    def test_authored_normals_follow_the_surface_delta(self):
        from study_outer_pivot import PivotStudy
        s=object.__new__(PivotStudy);s.idx=np.array([[0,1,2],[0,2,3]])
        p=np.array([[0.,0,0],[1.,0,0],[1.,1.,0],[0.,1.,0]])
        s.old_geonorm=s.surface_normals(p);s.old_norm=np.tile([.0,.6,.8],(4,1))
        np.testing.assert_allclose(s.normal_target(p),s.old_norm,atol=1e-12)
        rot=np.array([[1.,0,0],[0,0,-1],[0,1,0]])
        np.testing.assert_allclose(s.normal_target(p@rot.T+3),s.old_norm@rot.T,atol=1e-10)
    def test_glb_rest_translations_take_parent_rotation_into_account(self):
        from study_outer_pivot import bind_world
        s=np.sqrt(.5);j=[{'translation':[2.,3.,4.],'rotation':[0,0,s,s],'children':[1]}, {'translation':[1.,0,0],'children':[2]}, {'translation':[0,2.,0]}]
        w,parents=bind_world(j)
        self.assertEqual(parents,{1:0,2:1})
        np.testing.assert_allclose(w[:, :3,3],[[2,3,4],[2,4,4],[0,4,4]],atol=1e-10)
if __name__=='__main__':unittest.main()
