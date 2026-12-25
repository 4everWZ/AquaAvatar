"""Import existing native walk/hand-toy receipts as sparse contact observations.

Only actual registered material witnesses and checked native receipts are admitted.
Do not treat a foot owner's plant flag as a force or a projected sole as visible.
The legacy heel/forefoot keys identify bind-foot rank patches, not certified anatomy.
No rendering, timing reconstruction, media copies, downloads or model loading.
"""
import argparse
from collections import Counter
import math
from pathlib import Path
import re

from motion_acquisition import read_json, write_json, video_identity

FORMS = ("chibi", "mature")
SIDES = ("L", "R")
REGIONS = tuple(f"{s}/{p}" for s in SIDES for p in ("heel", "forefoot"))
FLOOR_TOL_M = .003


def need(condition, message):
    if not condition:
        raise ValueError(message)


def number(x):
    return type(x) in (int, float) and math.isfinite(x)


def positive_id(x):
    return type(x) is int and x > 0


def vector(x, n):
    return isinstance(x, list) and len(x) == n and all(number(y) for y in x)


def close(a, b, tolerance=1e-6):
    return (isinstance(a, list) and vector(a, len(a)) and vector(b, len(a))
            and all(abs(x-y) <= tolerance for x, y in zip(a, b)))


def native_valid(n):
    return (isinstance(n, dict) and vector(n.get("client"), 4) and min(n["client"][2:]) > 0
            and vector(n.get("rect"), 4) and vector(n.get("work"), 4)
            and vector(n.get("location"), 2) and number(n.get("dpi")) and n["dpi"] > 0
            and n.get("visible") is True)


def source_model(report):
    initial, final = (report.get("rearHair", {}).get(k, {}) for k in ("initial", "final"))
    form = report["cfg"]["form"]
    sha = initial.get("sourceSha256")
    epoch = initial.get("modelEpoch")
    need(isinstance(sha, str) and re.fullmatch(r"[a-f0-9]{64}", sha) is not None
         and positive_id(epoch), "Missing exact archived model SHA/owner epoch")
    need(all(x.get("form") == form and x.get("sourceSha256") == sha
             and x.get("modelEpoch") == epoch and x.get("stale") is False for x in (initial, final)),
         "Archived model owner changed during this take")
    return sha, epoch


def registration(frame):
    result = {}
    for region in REGIONS:
        rows = frame.get("points", {}).get(region, {}).get("rows")
        need(isinstance(rows, list) and rows, "Missing first-frame registered material witness set")
        ids = [r.get("index") for r in rows]
        need(ids == list(range(len(rows))), "Registered witness order is not stable")
        result[region] = ids
    return result


def floor_point(row, native, calibrated):
    # `world` is the renderer's actual posed mesh chart, independent of engine
    # root chart and Windows client pixels. Do not add root translation again.
    missing = dict(worldM=None, canvasUV=None, physicalScreenPx=None, signedFloorDistanceMm=None,
                   sourceNearFloor=None, nearFloor=None, penetrationBeyondTolerance=None,
                   geometryStatus="missing-witness", imageVisible=None, force=None)
    if row is None:
        return missing
    world, uv, screen = (row.get(k) for k in ("world", "uv", "screen"))
    if not vector(world, 3) or not vector(uv, 2) or not vector(screen, 2):
        return missing
    client = native["client"]
    projected = [client[0]+uv[0]*client[2], client[1]+uv[1]*client[3]]
    need(close(projected, screen, 1e-6), "Material point belongs to a different native client receipt")
    sourceNear = row.get("nearFloor")
    near = abs(world[1]) <= FLOOR_TOL_M
    need(type(sourceNear) is bool and sourceNear == near, "Material floor witness disagrees with recorded geometry")
    return dict(worldM=world, canvasUV=uv, physicalScreenPx=screen, sourceNearFloor=sourceNear,
                signedFloorDistanceMm=world[1]*1000 if calibrated else None,
                nearFloor=near if calibrated else None,
                penetrationBeyondTolerance=world[1] < -FLOOR_TOL_M if calibrated else None,
                geometryStatus="calibrated-ground" if calibrated else "unverified-ground-or-airborne",
                imageVisible=None, force=None)


def walk_observations(report, runner, receipt_identity=None):
    need(report.get("schema") == "private-native-walk-v1" and runner.get("schema") == "private-native-walk-runner-v1"
         and runner.get("passed") is True and runner.get("exitCode") == 0, "Expected a passed native walk producer/runner pair")
    cfg, frames = report["cfg"], report["frames"]
    need(cfg.get("form") in FORMS and cfg.get("mode") == "package" and frames, "Expected packaged native walk")
    need(runner.get("form") == cfg["form"] and runner.get("mode") == cfg["mode"] and runner.get("frames") == len(frames),
         "Runner belongs to another take")
    end, arrival = report["actualEnd"], report["actualReceipt"]
    need(runner.get("actualEnd") == end and runner.get("actualReceipt") == arrival and native_valid(end)
         and arrival.get("outcome") == "arrived" and close(arrival.get("point"), end["location"], .002)
         and close(arrival.get("target"), cfg.get("target"), .002), "Native arrival/runner receipt mismatch")
    need(vector(cfg.get("start"), 2) and vector(cfg.get("target"), 2) and cfg["start"][1] == 1
         and cfg["target"][1] == 1 and abs(cfg["target"][0] - cfg["start"][0]) > .04, "Not a measured ground route")
    source_sha, owner_epoch = source_model(report)
    mesh_epoch = frames[0].get("meshEpoch")
    need(positive_id(mesh_epoch), "Missing renderer mesh epoch")
    indices = registration(frames[0])
    ordinary = report.get("ordinaryRaf")
    trace = ordinary.get("trace", []) if isinstance(ordinary, dict) else []
    draws = {x["id"]: x for x in trace if x.get("kind") == "draw"}
    samples = {x["id"]: x for x in trace if x.get("kind") == "sample" and x.get("matched") is True}
    need(not ordinary or draws and samples, "Ordinary native receipt trace missing")
    last_t, last_draw, last_qpc = -1, 0, None
    out = []
    for i, f in enumerate(frames):
        t, draw_id = f.get("t"), f.get("sourceDraw")
        need(number(t) and t > last_t and positive_id(draw_id) and draw_id > last_draw
             and f.get("meshEpoch") == mesh_epoch, "Nonmonotonic or replaced renderer draw")
        last_t, last_draw = t, draw_id
        native = f.get("native")
        pose = f.get("rigPose", {})
        need(native_valid(native) and f.get("sourceCanvas") == report.get("sourceCanvas"), "Invalid frame native/canvas receipt")
        need(f.get("foot") == pose.get("footContacts") and f.get("root") == pose.get("rootPosition")
             and f.get("yaw") == pose.get("rootYaw") and f.get("locomotion") == pose.get("locomotion"),
             "Foot owner/root and rendered pose do not match")
        owner = {s: f.get("foot", {}).get(s, {}).get("planted") for s in SIDES}
        need(all(type(v) is bool for v in owner.values()), "Missing reported foot owner plant flags")
        if ordinary:
            serial = f.get("ordinaryId")
            d, n = draws.get(serial, {}), samples.get(serial, {})
            need(n.get("sample") == native and d.get("root") == f["root"]
                 and d.get("foot") == [owner[s] for s in SIDES] and d.get("yaw") == f["yaw"]
                 and d.get("locomotion") == f["locomotion"], "Unmatched ordinary actual draw/native sample")
        route = pose.get("routeSupport") or {}
        calibrated = (f["locomotion"] == "ground" and route.get("geometryCalibrated") is True
                      and route.get("failed") is False)
        regions = {}
        for region in REGIONS:
            src = f.get("points", {}).get(region) or {}
            if "planted" in src:
                need(src["planted"] is owner[region[0]], "Material witness plant owner mismatch")
            rows = src.get("rows") or []
            ids = [x.get("index") for x in rows]
            need(len(set(ids)) == len(rows) and all(type(j) is int and j in indices[region] for j in ids),
                 "Material witness index is not bound to original registration")
            by_id = {r["index"]: r for r in rows}
            measured = [dict(index=j, **floor_point(by_id.get(j), native, calibrated)) for j in indices[region]]
            votes = [r["nearFloor"] for r in measured]
            region_near = True if any(v is True for v in votes) else False if all(v is False for v in votes) else None
            regions[region] = dict(anatomicalRegion=None, ownerPlanted=owner[region[0]], materialNearFloor=region_near,
                                   witnesses=measured, force=None)
        clock = native.get("clock") or {}
        if clock.get("qpc") is not None:
            need(positive_id(clock["qpc"]) and positive_id(clock.get("frequency"))
                 and (last_qpc is None or clock["qpc"] > last_qpc), "Stale native sample clock")
            last_qpc = clock["qpc"]
        out.append(dict(snapshotIndex=i, captureElapsedMs=t, poseTimestampMs=pose.get("timestampMs"),
                        sourceDrawId=draw_id, modelOwnerEpoch=owner_epoch, rendererMeshEpoch=mesh_epoch,
                        ordinaryId=f.get("ordinaryId"), nativeQpc=clock.get("qpc"), nativeQpcFrequency=clock.get("frequency"),
                        nativeClientPx=native["client"], nativeDpi=native["dpi"], nativeLocationNormalized=native["location"],
                        routePhase=route.get("phase"), capturePhase=f.get("phase"), locomotion=f["locomotion"],
                        rootEngineChart=f["root"], yawRadians=f["yaw"], ownerFootPlant=owner,
                        groundGeometryVerified=calibrated, regions=regions))
    return dict(sourceKind="native-shoe-material", sourceReceiptIdentity=receipt_identity,
                form=cfg["form"], direction="positive-x" if cfg["target"][0]>cfg["start"][0] else "negative-x",
                modelSha256=source_sha, modelOwnerEpoch=owner_epoch, rendererMeshEpoch=mesh_epoch,
                registration=indices, registrationSemantics="bind foot-owned longitudinal end patches; anatomical regions unverified",
                nativeArrival=arrival, captureKind="ordinary-matched-draw" if ordinary else "producer-checked-sparse-draw",
                timestamps="actual sparse capture, pose and optional native QPC clocks; not a continuous video or uniform fps",
                coordinates="renderer mesh metres; engine root chart separate; normalized canvas UV projected into same native physical client pixels",
                force=None, trackingEligible=False, snapshots=out)


def metric_contact(hit):
    if not isinstance(hit, dict) or not all(number(hit.get(k)) for k in ("ms", "distance", "previous", "radius", "clearance")):
        return False
    return (hit.get("stage") == "contact" and hit.get("side") in SIDES and hit["ms"] >= 0
            and 0 <= hit["distance"] <= hit["radius"] < hit["previous"] and hit["radius"] > 0
            and hit["clearance"] > hit["radius"] and positive_id(hit.get("visiblePixels"))
            and all(type(hit.get(k)) is int and hit[k] >= 0 for k in ("mesh", "primitive", "triangle")))



def prospective_material(hit, event):
    """A later opt-in capture may add two actual drawn material positions.

    Reject only the new evidence on mismatch; the native event remains a
    separately verified collision receipt. Older events remain unbound.
    """
    material = hit.get("materialEvidence")
    if material is None:
        return dict(materialEvidenceStatus="unknown", materialGeometry=None, handMaterialCrossing=None)

    def reject():
        return dict(materialEvidenceStatus="rejected", materialGeometry=None, handMaterialCrossing=None)

    def projected(point, draw, value):
        matrix, size = draw.get("viewProjection"), draw.get("canvasSize")
        if not vector(matrix, 16) or not vector(size, 2) or min(size) <= 0:
            return False
        clip = [sum(matrix[k+4*i]*point[i] for i in range(3))+matrix[k+12] for k in range(4)]
        if clip[3] <= 0:
            return value is None
        uv = [.5+.5*clip[0]/clip[3], .5-.5*clip[1]/clip[3]]
        return isinstance(value, dict) and close(value.get("uv"), uv) and close(value.get("pixel"), [uv[i]*size[i] for i in range(2)])

    def validate_draw(draw, center, weights):
        if not isinstance(draw, dict):
            return False
        xyz, tri = draw.get("point"), draw.get("triangleVertices")
        return (positive_id(draw.get("drawId")) and positive_id(draw.get("rendererMeshEpoch"))
                and vector(xyz, 3) and isinstance(tri, list) and len(tri) == 3 and all(vector(v, 3) for v in tri)
                and close(xyz, [sum(weights[j]*tri[j][i] for j in range(3)) for i in range(3)], 1e-7)
                and number(draw.get("distanceM")) and abs(math.dist(xyz, center)-draw["distanceM"]) <= 1e-7
                and draw.get("exactTriangleVisibility") is None and projected(xyz, draw, draw.get("projection")))

    if not isinstance(material, dict):
        return reject()
    sha, weights, ids, center = (material.get(k) for k in ("modelSha256", "barycentric", "vertexIndices", "center"))
    if not (material.get("schema") == "private-air-ball-material-v0" and material.get("form") == event["form"]
            and material.get("lease") == event["lease"] and material.get("offerRevision") == 1 and material.get("receiptRevision") == 2
            and material.get("side") == hit["side"] and all(material.get(k) == hit[k] for k in ("mesh", "primitive", "triangle"))
            and material.get("radius") == hit["radius"] and vector(center, 3)
            and ("centerBeforeM" not in event or close(center, event["centerBeforeM"], 1e-8))
            and isinstance(sha, str) and re.fullmatch(r"[a-f0-9]{64}", sha) and positive_id(material.get("modelOwnerEpoch"))
            and vector(weights, 3) and all(-1e-7 <= x <= 1+1e-7 for x in weights) and abs(sum(weights)-1) <= 1e-6
            and isinstance(ids, list) and len(ids) == 3 and all(type(i) is int and i >= 0 for i in ids) and len(set(ids)) == 3):
        return reject()
    current, prior = material.get("current"), material.get("previous")
    if not validate_draw(current, center, weights):
        return reject()
    sample, residual = current.get("visibleFragmentPoint"), current.get("visibleFragmentResidualM")
    if not (abs(current["distanceM"]-hit["distance"]) <= 1e-7 and current["distanceM"] <= hit["radius"]+1e-9
            and vector(sample, 3) and number(residual) and abs(math.dist(sample, current["point"])-residual) <= 1e-7
            and 0 <= residual <= hit["radius"]*.0090001 and current.get("visibleFragmentCount") == hit["visiblePixels"]
            and projected(sample, current, current.get("visibleFragmentProjection"))):
        return reject()
    if prior is None:
        if material.get("crossingObserved") is not False or material.get("previousStatus") not in ("outside-draw-not-bound", "same-material-witness-not-outside"):
            return reject()
    elif not (validate_draw(prior, center, weights) and prior["drawId"] < current["drawId"]
              and prior["rendererMeshEpoch"] == current["rendererMeshEpoch"] and prior["distanceM"] > hit["radius"]
              and material.get("crossingObserved") is True and material.get("previousStatus") == "actual-outside-draw"):
        return reject()
    return dict(materialEvidenceStatus="same-material-crossing" if prior else "current-only", materialGeometry=material,
                handMaterialCrossing=True if prior else None, modelSha256=sha, modelOwnerEpoch=material["modelOwnerEpoch"],
                drawId=current["drawId"], barycentric=weights, trackingEligible=False)


def toy_event(row, index):
    case, form = row.get("case"), row.get("form")
    need(form in FORMS, "Unknown toy contact form")
    base = dict(sourceRow=index, form=form, kind=case, acceptedHandContact=False, materialInside=None,
                modelSha256=None, modelOwnerEpoch=None, drawId=None, barycentric=None,
                trackingEligible=False, force=None)
    if case in ("actual rendered touch", "opposite visible hand"):
        start, receipt, hit = row.get("start") or {}, row.get("receipt") or {}, row.get("evidence")
        need(positive_id(start.get("lease")) and start.get("lease") == receipt.get("lease")
             and start.get("revision") == 1 and start.get("spent") is False
             and receipt.get("revision") == 2 and receipt.get("spent") is True
             and vector(start.get("center"), 3) and vector(receipt.get("center"), 3)
             and receipt.get("from") == start["center"] and receipt["center"] != start["center"]
             and number(start.get("radius")) and start["radius"] == receipt.get("radius"),
             "Placed toy receipt does not match the original lease/revision/geometry")
        base.update(eventSource="owner-placement", lease=start["lease"], offerRevision=1, receiptRevision=2,
                    centerBeforeM=start["center"], centerAfterM=receipt["center"], receiptBinding="paired-offer-and-spent")
        if not metric_contact(hit) or hit["radius"] != start["radius"] or ("lease" in hit and hit["lease"] != start["lease"]):
            return dict(base, rejectReason="missing verified visible hand or outside-to-inside geometry")
    elif case == "spontaneous hand play after real walk":
        j, arrival, hit = row.get("journeyPictures") or {}, row.get("arrival") or {}, row.get("contact")
        need(row.get("source") == "offline" and positive_id(row.get("ownLease")) and positive_id(row.get("ownerLease"))
             and row["ownerLease"] != row["ownLease"] == j.get("receiptLease")
             and arrival.get("outcome") == "arrived" and vector(arrival.get("point"), 2)
             and close(arrival["point"], arrival.get("target"), .002)
             and close(arrival.get("point"), j.get("offeredAt"), .002) and arrival["point"][1] >= .998
             and number(row.get("actualWindowTravel")) and row["actualWindowTravel"] > .04
             and j.get("duringLocomotion") == "ground" and row.get("chatTurnsAdded") == 0,
             "Spontaneous toy not bound to a distinct lease and actual native arrival")
        base.update(eventSource="self-play-after-arrival", lease=row["ownLease"], offerRevision=None, receiptRevision=None,
                    nativeArrival=arrival, actualWindowTravelNormalized=row["actualWindowTravel"], receiptBinding="arrival-and-lease-and-captured-triangle")
        if not metric_contact(hit) or j.get("receiptTriangle") != hit["triangle"] or not vector(j.get("receiptProjected"), 2) or not all(0 <= v <= 1 for v in j["receiptProjected"]):
            return dict(base, rejectReason="missing visible material triangle matched to native self-play receipt")
        base["receiptCanvasUV"] = j["receiptProjected"]
    elif case in ("owner nudge", "chat cancellation", "expired display frame"):
        # Preserve the non-contact lifecycle evidence without converting a
        # spent flag, a cancellation or an expiry into a geometric label.
        if case == "owner nudge":
            old, nudged = row.get("old") or {}, row.get("nudged") or {}
            base.update(lease=old.get("lease"), offerRevision=old.get("revision"),
                        receiptRevision=nudged.get("revision"), spent=nudged.get("spent"),
                        receiptLease=nudged.get("lease"))
        else:
            base.update(lease=row.get("lease"), active=row.get("active"))
        return dict(base, eventSource="owner-action-or-revocation", rejectReason="not a verified hand collision")
    else:
        raise ValueError("Unrecognized toy event kind")
    base.update(prospective_material(hit, base))
    return dict(base, acceptedHandContact=True, materialInside=True, previousOutside=True,
                side=hit["side"], afterOfferMs=hit["ms"], distanceM=hit["distance"], previousDistanceM=hit["previous"],
                radiusM=hit["radius"], clearanceM=hit["clearance"], visiblePixels=hit["visiblePixels"],
                reportedTriangle=dict(mesh=hit["mesh"], primitive=hit["primitive"], triangle=hit["triangle"]))


def summarize(walks, events):
    w=[]
    for take in walks:
        snaps=take["snapshots"]
        points=[p for f in snaps for reg in f["regions"].values() for p in reg["witnesses"]]
        # The recorder's after-route interval can still contain a swing. Only
        # a settled owner with both feet planted describes the neutral stance.
        settled=next((f for f in reversed(snaps) if f["groundGeometryVerified"] and f["capturePhase"]=="after"
                      and f["routePhase"]=="settled" and all(f["ownerFootPlant"].values())), None)
        neutral={} if settled is None else {k:min(abs(p["signedFloorDistanceMm"]) for p in v["witnesses"] if p["signedFloorDistanceMm"] is not None)
                                           for k,v in settled["regions"].items() if any(p["signedFloorDistanceMm"] is not None for p in v["witnesses"])}
        w.append(dict(form=take["form"],direction=take["direction"],snapshots=len(snaps),
                      verifiedGroundSnapshots=sum(f["groundGeometryVerified"] for f in snaps), registeredPoints=len(points),
                      verifiedNearFloor=sum(p["nearFloor"] is True for p in points),verifiedAboveOrBelow=sum(p["nearFloor"] is False for p in points),
                      unknown=sum(p["nearFloor"] is None for p in points),penetrationBeyondTolerance=sum(p["penetrationBeyondTolerance"] is True for p in points),
                      settledNearestFloorMm=neutral))
    return dict(walks=w,toyEventCounts=dict(Counter(e["eventSource"] for e in events if e["acceptedHandContact"])),
                rejectedToyRows=sum(not e["acceptedHandContact"] for e in events))


def distinct_sources(walks):
    # Direction labels describe the condition. An independent trial can walk
    # the same way; only the exact archived source would double-count a take.
    identities = [take["sourceReceiptIdentity"]["walkReport"] for take in walks]
    need(len(identities) == len(set(identities)), "Repeated source walk report")


def main():
    p=argparse.ArgumentParser(description=__doc__)
    p.add_argument("--walk", action="append", default=[], help="Optional independent walk take; omit for a new toy-only capture")
    p.add_argument("--air-ball", required=True)
    p.add_argument("--out", required=True)
    a=p.parse_args()
    walks=[]
    for path in a.walk:
        d=Path(path);report=d/"walk-report.json";runner=d/"runner-result.json"
        take = walk_observations(read_json(report),read_json(runner),
                                 {"walkReport":video_identity(report),"runnerResult":video_identity(runner)})
        take["sourceDirectory"] = str(d.resolve())
        for frame in take["snapshots"]:
            image = d / f"walk-frame-{frame['snapshotIndex']:03d}.png"
            frame["archivedSnapshot"] = image.name if image.is_file() else None
        walks.append(take)
    distinct_sources(walks)
    ball_path=Path(a.air_ball);ball=read_json(ball_path)
    events=[toy_event(row,i) for i,row in enumerate(ball["rows"])]
    for form in FORMS:
        placed = [e for e in events if e["form"] == form and e["acceptedHandContact"] and e["eventSource"] == "owner-placement"]
        if len(placed) == 2:
            need(placed[0]["side"] != placed[1]["side"], "Opposite-hand case has same reported hand")
    leases=[e["lease"] for e in events if e["acceptedHandContact"]]
    need(len(leases)==len(set(leases)), "Repeated ball lease counted as another physical event")
    summary=summarize(walks,events)
    write_json(a.out,dict(schema="native-contact-observation-v0",walks=walks,toySource=str(ball_path.resolve()),toySourceIdentity=video_identity(ball_path),
                          toyEvents=events,summary=summary))
    import json
    print(json.dumps(summary,indent=2))

if __name__ == "__main__":
    main()
