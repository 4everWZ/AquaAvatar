import hashlib
import io
import json
from contextlib import redirect_stdout
from pathlib import Path
from tempfile import TemporaryDirectory
import unittest
from unittest.mock import patch
import numpy as np
from motion_acquisition import (
    camera_for, capture_height, contact_flags, patch_match, project, trace_between,
    triangulate, verify_capture_pair, video_observations, sparse_material_picks,
)


class AcquisitionGeometryTests(unittest.TestCase):
    def test_two_view_reconstruction_and_unknown_depth(self):
        a=camera_for(.5,1.17,[-100,20,900,410],54,394)
        b=camera_for(1.7,1.17,[20,330,900,341],455,328)
        point=np.array([.10,.35,-.22])
        p,q=project(a,point),project(b,point)
        np.testing.assert_allclose(triangulate([a,b],[p,q]),point,rtol=0,atol=1e-10)
        self.assertIsNone(triangulate([a,b],[p,None]))
        self.assertIsNone(triangulate([a,b],[p,[np.nan,np.nan]]))
        self.assertIsNone(triangulate([a,a],[p,p]))

    def test_patch_motion_and_flat_rejection(self):
        rng=np.random.default_rng(19)
        image=rng.integers(0,256,(100,100),dtype=np.uint8)
        moved=np.roll(image,(2,3),axis=(0,1))
        p,_,_=patch_match(image,moved,[50,50])
        self.assertEqual(p,[53.,52.])
        self.assertIsNone(patch_match(np.zeros_like(image),moved,[50,50]))
        self.assertIsNone(patch_match(image,moved,[0,0]))
        allframes=np.array([image,moved,np.roll(moved,(2,3),axis=(0,1))])
        result=trace_between(allframes,0,2,[50,50])
        np.testing.assert_array_equal(result[2][0],[56,54])

    def test_timestamp_units_and_camera_view_shape(self):
        # Known geometry only: projected coordinates do not determine visibility.
        P=camera_for(1,1.5,[0,0,800,800],0,800,800,800)
        pts=np.array([[[0.,.2,0.],[.1,.2,0.]],[[0.,.25,0.],[.1,.25,0.]]])
        self.assertEqual(project(P,pts).shape,(2,2,2))
        self.assertTrue(np.isfinite(project(P,pts)).all())


class AcquisitionReceiptTests(unittest.TestCase):
    def test_same_revision_same_rig_opposite_response_is_not_the_same_take(self):
        event=[{"tick":35,"action":"touch the same near leaf"}]
        identity={"asset":"same rig", "runtime":"same renderer"}
        common=dict(form="chibi",source="same-revision",events=event,identity=identity)
        meta=dict(common, version="organic-y", stimulus="local-press", response="on")
        camera=dict(yaw=1.0,crop=[5,10,800,350])
        rec=dict(common,candidate="organic-y",mode="matched-material-only-press",
                 response="on",width=864,height=1152,cameras=[camera]*3)
        verify_capture_pair(meta,rec)
        for change in ({"response":"off"}, {"candidate":"other rig"}, {"events":[]},
                       {"width":640}, {"cameras":[dict(camera,crop=[0,0,0,2])]*3}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                verify_capture_pair(meta,dict(rec,**change))

    def test_contact_unknown_does_not_become_no_contact(self):
        foot,tail=contact_flags([{"established":None,"footContacts":None},
            {"established":False,"footContacts":{"L":{"planted":True},"R":{"planted":False}}},
            {"established":"false","footContacts":{"L":{"planted":0},"R":None}},
            {"established":True}])
        np.testing.assert_array_equal(foot,[[-1,-1],[1,0],[-1,-1],[-1,-1]])
        np.testing.assert_array_equal(tail,[-1,0,-1,1])

    def test_camera_height_is_the_original_mesh_bounds_not_a_fitted_tuning_knob(self):
        g={"meshes":[{"primitives":[{"attributes":{"POSITION":1}},{"attributes":{"POSITION":0}}]}],
           "accessors":[{"type":"VEC3","min":[0,-.12,0],"max":[1,.90,1]},
                        {"type":"VEC3","min":[0,0,0],"max":[1,1.48,1]}]}
        self.assertAlmostEqual(capture_height(g),1.60)
        with self.assertRaises(ValueError): capture_height(g,1.2)

    def test_depth_winner_is_the_prior_input_pose_not_the_stimulus_result(self):
        with TemporaryDirectory() as tmp:
            folder=Path(tmp); glb=folder/"known.glb"; glb.write_bytes(b"synthetic identity")
            height=1.0; yaw=1.2; cam=camera_for(yaw,height,[0,0,800,800],0,800,800,800)
            pixel=np.array([420.5,670.5]); point=np.linalg.solve(cam[:,:3],np.r_[pixel*2,2]-cam[:,3])
            w={"site":"test leaf","mesh":2,"primitive":0,"triangle":7,"visibleTriangle":7,
               "visibleBarycentric":[.2,.5,.3],"indices":[9,5,1],"visiblePoint":point.tolist(),
               "screen":((pixel+[.25,-.25])/800).tolist(),"inputYaw":float(np.rad2deg(yaw)),
               "tick":2,"applied":False}
            identity={"asset":hashlib.sha256(glb.read_bytes()).hexdigest()}
            meta={"contactProtocol":2,"response":"off","hitWitnesses":[w]}
            rec={"contactProtocol":2,"mode":"matched-material-only-press","identity":identity,"hitWitnesses":[w]}
            args=(glb,folder/"daily-review-poses.json",{"nodes":[{"mesh":2}]},meta,rec,np.array([7.,7.04,7.10]),height)
            def evaluate(_cmd,input):
                query=json.loads(input)
                self.assertEqual(query["ticks"],[1])
                self.assertEqual(query["parts"][0]["barycentric"],[[.2,.5,.3]])
                self.assertEqual(query["parts"][0]["indices"],[[9,5,1]])
                return point.astype("<f4").tobytes()
            with patch("motion_acquisition.subprocess.check_output",side_effect=evaluate):
                hit=sparse_material_picks(*args)[0]
                self.assertTrue(hit["visibleInInputCamera"])
                self.assertFalse(hit["responseApplied"]); self.assertIsNone(hit["force"])
                self.assertAlmostEqual(hit["poseTimeSeconds"],.04); self.assertAlmostEqual(hit["eventTimeSeconds"],.10)
                self.assertLess(hit["pixelReprojectionError"],1e-8)
                self.assertLess(hit["skinnedMaterialErrorMm"],.001)
                w["visibleTriangle"]=8
                with self.assertRaisesRegex(ValueError,"Unregistered"): sparse_material_picks(*args)
                w["visibleTriangle"]=7; w["screen"]=[.2,.5]
                with self.assertRaisesRegex(ValueError,"reproject"): sparse_material_picks(*args)

    def test_video_only_keeps_observed_times_masks_and_no_metric_depth(self):
        with TemporaryDirectory() as tmp:
            d=Path(tmp); labels=d/"labels.json"; out=d/"output.json"
            media=d/"fixture.mp4"; media.write_bytes(b"decoded PTS supplied by fixture")
            labels.write_text(json.dumps({"character":"synthetic","action":"look","provenance":"unit fixture",
                "camera":"uncalibrated","dimensions":[20,12],"frameCount":4,
                "events":[{"event":"look","frames":[1,3],"evidence":"visible"}],
                "tracks":{"wrist":{"kind":"marker","anchors":[{"frame":0,"xy":[12,6],"confidence":.8},
                    {"frame":2,"xy":None,"visibility":"occluded","confidence":0},
                    {"frame":3,"xy":None,"confidence":0}]}}}),encoding="utf-8")
            with patch("motion_acquisition.probe_video",return_value=(20,12,np.array([4,4.04,4.12,4.19]))), \
                    patch("motion_acquisition.decode_grey",side_effect=AssertionError("no tracker selected")), redirect_stdout(io.StringIO()):
                video_observations(media,labels,out)
            observed=json.loads(out.read_text(encoding="utf-8"))
            self.assertEqual(observed["sourceIdentity"],hashlib.sha256(media.read_bytes()).hexdigest())
            self.assertEqual(observed["annotationBinding"],"legacy-unbound")
            np.testing.assert_allclose(observed["timestampsSeconds"],[0,.04,.12,.19])
            np.testing.assert_allclose(observed["events"][0]["observedTimeBracketSeconds"],[.04,.19])
            rows=observed["observations"]["wrist"]["rows"]
            self.assertEqual(rows[0]["xy"],[12,6]); self.assertIsNone(rows[1])
            self.assertEqual([v["visibility"] for v in rows[2:]],["occluded","unknown"])
            self.assertTrue(all(observed[k] is None for k in ("jointRotations","force","footContacts","rootTrajectory")))


if __name__=="__main__":
    unittest.main()
