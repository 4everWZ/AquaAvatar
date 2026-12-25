import copy
import unittest
from native_contact_observations import distinct_sources, floor_point, summarize, toy_event, walk_observations


def toy():
    return dict(form="chibi", case="actual rendered touch",
                start=dict(center=[0., 0., 0.], lease=3, radius=.03, revision=1, spent=False),
                receipt=dict(center=[.1, 0., 0.], **{"from":[0., 0., 0.]}, lease=3, radius=.03, revision=2, spent=True),
                evidence=dict(stage="contact", side="L", ms=400, distance=.025, previous=.035, radius=.03,
                              visiblePixels=2, clearance=.04, mesh=1, primitive=2, triangle=3))


def walk():
    native=dict(client=[100,200,200,100],rect=[100,200,300,300],work=[0,0,1000,1000],location=[.6,1.],dpi=144,visible=True)
    foot={s:dict(planted=True,x=0.,y=0.,z=0.) for s in ("L","R")}
    point=dict(index=0,world=[0.,.001,0.],uv=[.5,.5],screen=[200.,250.],nearFloor=True)
    frame=dict(t=10.,sourceDraw=1,meshEpoch=1,native=native,sourceCanvas=[960,780],root=[0.,0.,0.],yaw=0.,foot=foot,
               locomotion="ground",phase="after",ordinaryId=12,rigPose=dict(rootPosition=[0.,0.,0.],rootYaw=0.,footContacts=foot,
               locomotion="ground",routeSupport=dict(geometryCalibrated=True,failed=False)))
    frame["points"]={f"{s}/{region}":dict(planted=True,rows=[dict(point)]) for s in ("L","R") for region in ("heel","forefoot")}
    receipt=dict(outcome="arrived",point=[.6,1.],target=[.6,1.]);model=dict(form="mature",sourceSha256="a"*64,modelEpoch=2,stale=False)
    report=dict(schema="private-native-walk-v1",cfg=dict(form="mature",mode="package",start=[.4,1.],target=[.6,1.]),
                sourceCanvas=[960,780],actualEnd=native,actualReceipt=receipt,frames=[frame],rearHair=dict(initial=model,final=dict(model)),
                ordinaryRaf=dict(trace=[dict(kind="draw",id=12,root=[0.,0.,0.],yaw=0.,locomotion="ground",foot=[True,True]),
                                       dict(kind="sample",id=12,sample=copy.deepcopy(native),matched=True)]))
    runner=dict(schema="private-native-walk-runner-v1",passed=True,exitCode=0,form="mature",mode="package",frames=1,
                actualEnd=copy.deepcopy(native),actualReceipt=copy.deepcopy(receipt))
    return report,runner


class NativeContactObservations(unittest.TestCase):
    def test_repeated_directions_are_independent_takes_only_with_distinct_sources(self):
        take = dict(form="chibi", direction="positive-x", sourceReceiptIdentity={"walkReport": "first"})
        other = dict(take, sourceReceiptIdentity={"walkReport": "other"})
        distinct_sources([take, other])
        with self.assertRaisesRegex(ValueError, "Repeated source"):
            distinct_sources([take, dict(take, direction="negative-x")])

    def test_after_route_is_not_always_a_settled_stance(self):
        take = walk_observations(*walk())
        actual = take["snapshots"][0]
        distances = lambda: summarize([take], [])["walks"][0]["settledNearestFloorMm"]
        actual["routePhase"] = "swing"
        self.assertEqual(distances(), {})
        actual["routePhase"] = "settled"
        actual["ownerFootPlant"]["R"] = False
        self.assertEqual(distances(), {})
        actual["ownerFootPlant"]["R"] = True
        self.assertEqual(distances()["L/heel"], 1.0)

    def test_signed_floor_contact_and_unknown(self):
        native={"client":[100,200,200,100]}
        p=dict(world=[0.,-.004,0.],uv=[.5,.5],screen=[200.,250.],nearFloor=False)
        m=floor_point(p,native,True)
        self.assertFalse(m["nearFloor"]);self.assertTrue(m["penetrationBeyondTolerance"])
        self.assertIsNone(m["imageVisible"]);self.assertIsNone(m["force"])
        self.assertIsNone(floor_point(p,native,False)["nearFloor"])
        self.assertIsNone(floor_point(None,native,True)["nearFloor"])
        with self.assertRaises(ValueError):floor_point(dict(p,screen=[201.,250.]),native,True)

    def test_native_draw_and_owner_bindings(self):
        report,runner=walk();good=walk_observations(report,runner)
        self.assertEqual((good["modelOwnerEpoch"],good["rendererMeshEpoch"]),(2,1))
        self.assertTrue(good["snapshots"][0]["regions"]["L/heel"]["materialNearFloor"])
        self.assertIsNone(good["snapshots"][0]["regions"]["L/heel"]["anatomicalRegion"])
        self.assertIn("anatomical regions unverified",good["registrationSemantics"])
        broken=copy.deepcopy(report);broken["ordinaryRaf"]["trace"][1]["sample"]["client"][0]+=1
        with self.assertRaisesRegex(ValueError,"Unmatched ordinary"):walk_observations(broken,runner)
        broken=copy.deepcopy(report);broken["rearHair"]["final"]["sourceSha256"]="b"*64
        with self.assertRaisesRegex(ValueError,"model owner changed"):walk_observations(broken,runner)

    def test_receipt_occlusion_and_nudge_not_collision(self):
        good=toy();r=toy_event(good,0)
        self.assertTrue(r["materialInside"]);self.assertFalse(r["trackingEligible"])
        self.assertIsNone(r["barycentric"]);self.assertIsNone(r["drawId"])
        bad=copy.deepcopy(good);bad["receipt"]["lease"]=9
        with self.assertRaisesRegex(ValueError,"lease/revision"):toy_event(bad,0)
        bad=copy.deepcopy(good);bad["evidence"].pop("visiblePixels")
        self.assertIsNone(toy_event(bad,0)["materialInside"])
        nudge=dict(good,case="owner nudge")
        self.assertFalse(toy_event(nudge,0)["acceptedHandContact"])
        self.assertIsNone(toy_event(nudge,0)["materialInside"])

    def test_prospective_material_uses_two_draws_but_old_events_remain_unknown(self):
        row=toy()
        original=toy_event(row,0)
        self.assertIsNone(original["drawId"])
        self.assertIsNone(original["handMaterialCrossing"])
        I=[1,0,0,0,0,1,0,0,0,0,1,0,0,0,0,1]
        def draw(x,n):
            p=[x,0,0];uv=[.5+x/2,.5];projection=dict(uv=uv,pixel=[100*uv[0],50])
            return dict(drawId=n,rendererMeshEpoch=1,viewProjection=I,canvasSize=[100,100],point=p,
                        triangleVertices=[[x,-1,0],[x,1,0],[x,0,1]],distanceM=x,projection=projection,exactTriangleVisibility=None)
        current=draw(.025,2);current.update(visibleFragmentPoint=current["point"],visibleFragmentResidualM=0.,
                                            visibleFragmentProjection=current["projection"],visibleFragmentCount=2)
        proof=dict(schema="private-air-ball-material-v0",form="chibi",modelSha256="a"*64,modelOwnerEpoch=2,
                   lease=3,offerRevision=1,receiptRevision=2,side="L",center=[0.,0.,0.],radius=.03,
                   mesh=1,primitive=2,triangle=3,vertexIndices=[0,1,2],barycentric=[.5,.5,0.],current=current,
                   previous=draw(.035,1),previousStatus="actual-outside-draw",crossingObserved=True)
        row["evidence"]["materialEvidence"]=proof
        good=toy_event(row,0)
        self.assertTrue(good["handMaterialCrossing"])
        self.assertEqual(good["drawId"],2)
        self.assertFalse(good["trackingEligible"])
        proof["previous"]["rendererMeshEpoch"]=9
        bad=toy_event(row,0)
        self.assertTrue(bad["acceptedHandContact"])
        self.assertEqual(bad["materialEvidenceStatus"],"rejected")
        self.assertIsNone(bad["drawId"])
        proof["previous"]=None;proof["previousStatus"]="outside-draw-not-bound";proof["crossingObserved"]=False
        current_only=toy_event(row,0)
        self.assertEqual(current_only["materialEvidenceStatus"],"current-only")
        self.assertIsNone(current_only["handMaterialCrossing"])

if __name__ == "__main__":
    unittest.main()
