"""Offline motion observations from registered media or existing Aqua rig captures.

No model updates, no runtime imports, no network or frame replay deployment.
Raw pose / pixel observations remain local. Known synthetic geometry is distinct
from video-only annotations. Missing depth/contact is unknown, never zero.
"""
import argparse
import hashlib
import json
from pathlib import Path
import struct
import subprocess

import numpy as np


def read_json(path):
    return json.loads(Path(path).read_text(encoding="utf-8-sig"))


def write_json(path, value):
    with Path(path).open("x", encoding="utf-8") as f:
        json.dump(value, f, ensure_ascii=False, indent=2, allow_nan=False)
        f.write("\n")


def video_identity(path):
    """Distinguish different takes with identical resolution, count and PTS."""
    with Path(path).open("rb") as stream:
        return hashlib.file_digest(stream, "sha256").hexdigest()


def compare_video_identity(record, identity):
    if "sourceIdentity" not in record:
        return "legacy-unbound"
    if record["sourceIdentity"] != identity:
        raise ValueError("Video source identity mismatch")
    return "exact-original"


def probe_video(path):
    command = ["ffprobe", "-v", "error", "-select_streams", "v:0",
               "-show_entries", "stream=width,height,avg_frame_rate:frame=best_effort_timestamp_time",
               "-show_frames", "-of", "json", str(path)]
    info = json.loads(subprocess.check_output(command))
    stream = info["streams"][0]
    timestamps = np.asarray([float(f["best_effort_timestamp_time"]) for f in info["frames"]])
    if (not len(timestamps) or not np.isfinite(timestamps).all() or
            np.any(np.diff(timestamps) <= 0)):
        raise ValueError("Missing/non-monotonic frame timestamps")
    return int(stream["width"]), int(stream["height"]), timestamps


def decode_grey(path, width, height, count):
    if count * width * height > 128 * 1024 * 1024:
        raise ValueError("Choose a short source segment for the bounded CPU tracker")
    data = subprocess.check_output(["ffmpeg", "-v", "error", "-threads", "1", "-i", str(path),
                                    "-map", "0:v:0", "-an", "-sn", "-dn",
                                    "-fps_mode", "passthrough", "-pix_fmt", "gray",
                                    "-f", "rawvideo", "-"])
    if len(data) != count * width * height:
        raise ValueError("Frame decode and ffprobe timestamp counts differ")
    return np.frombuffer(data, dtype=np.uint8).reshape(count, height, width)


def patch_match(before, after, point, patch_radius=6, search_radius=18):
    """Local normalized patch search; low texture and ambiguous peaks fail closed."""
    x, y = [int(round(v)) for v in point]
    r, s = patch_radius, search_radius
    h, w = before.shape
    if not (x >= r+s and y >= r+s and x < w-r-s and y < h-r-s):
        return None
    template = before[y-r:y+r+1, x-r:x+r+1].astype(np.float32)
    template -= template.mean()
    den0 = np.linalg.norm(template)
    if den0 < 8 * np.sqrt(template.size):
        return None
    candidates = np.lib.stride_tricks.sliding_window_view(
        after[y-r-s:y+r+s+1, x-r-s:x+r+s+1].astype(np.float32),
        template.shape)
    # Explicitly center each candidate; all math is local to selected marker.
    c = candidates - candidates.mean(axis=(-1, -2), keepdims=True)
    den = np.sqrt(np.sum(c*c, axis=(-1, -2))) * den0
    scores = np.sum(c * template, axis=(-1, -2)) / np.maximum(den, 1e-8)
    iy, ix = np.unravel_index(np.argmax(scores), scores.shape)
    score = float(scores[iy, ix])
    other = scores.copy()
    other[max(0, iy-2):iy+3, max(0, ix-2):ix+3] = -1
    margin = score - float(other.max())
    if score < .74 or margin < .025:
        return None
    return [float(x + ix-s), float(y + iy-s)], score, margin


def trace_between(frames, start, stop, point):
    step = 1 if stop > start else -1
    found = {start: (np.asarray(point, dtype=float), 1.0)}
    for i in range(start+step, stop+step, step):
        prev = found[i-step][0]
        match = patch_match(frames[i-step], frames[i], prev)
        if match is None:
            break
        current, score, _ = match
        inverse = patch_match(frames[i], frames[i-step], current)
        if inverse is None or np.linalg.norm(np.array(inverse[0]) - prev) > 2.0:
            break
        found[i] = np.asarray(current), min(score, inverse[1])
    return found


def video_observations(video, labels, out):
    source = read_json(labels)
    identity = video_identity(video)
    binding = compare_video_identity(source, identity)
    width, height, pts = probe_video(video)
    count = len(pts)
    if source.get("dimensions") != [width, height] or source.get("frameCount") != count:
        raise ValueError("Annotation source mismatch")
    frames = decode_grey(video, width, height, count) if any(t.get("patchTrack") for t in source["tracks"].values()) else None
    result = dict(schema="motion-observation-v0", sourceKind="video", sourceIdentity=identity,
                  annotationBinding=binding, character=source["character"],
                  action=source["action"], dimensions=[width,height], frameCount=count,
                  camera=source["camera"], worldUnit=None, rootTrajectory=None,
                  jointRotations=None, footContacts=None, force=None,
                  timestampsSeconds=(pts-pts[0]).tolist(), provenance=source["provenance"],
                  observations={}, events=[], measurements={})
    for name, track in source["tracks"].items():
        anchors = track["anchors"]
        ticks = [a["frame"] for a in anchors]
        if ticks != sorted(set(ticks)) or any(not isinstance(t, int) or t < 0 or t >= count for t in ticks):
            raise ValueError("Invalid manual anchor frame IDs")
        rows = [None] * count
        for a in anchors:
            t = a["frame"]
            if not np.isfinite(a["confidence"]) or not 0 <= a["confidence"] <= 1:
                raise ValueError("Invalid anchor confidence")
            if a["xy"] is None:
                visibility = a.get("visibility", "unknown")
                if visibility not in ("occluded", "out-of-frame", "unknown"):
                    raise ValueError("A missing point needs an explicit nonvisible status")
                rows[t] = {"xy":None, "visibility":visibility, "confidence":0}
            else:
                p = a["xy"]
                if len(p)!=2 or not np.isfinite(p).all() or not 0 <= p[0] < width or not 0 <= p[1] < height:
                    raise ValueError("Manual point out of bounds")
                rows[t] = {"xy":p, "visibility":"visible", "confidence":float(a["confidence"]), "method":"manual"}
        tested, accepted, endpoint_errors = 0, 0, []
        if track.get("patchTrack"):
            for a, b in zip(anchors, anchors[1:]):
                if a["xy"] is None or b["xy"] is None: continue
                lo, hi = a["frame"], b["frame"]
                forward = trace_between(frames,lo,hi,a["xy"])
                backward = trace_between(frames,hi,lo,b["xy"])
                if hi in forward:
                    endpoint_errors.append(float(np.linalg.norm(forward[hi][0]-b["xy"])))
                for i in range(lo+1,hi):
                    tested += 1
                    if i not in forward or i not in backward: continue
                    f, fs = forward[i]; bwd, bs = backward[i]
                    if np.linalg.norm(f-bwd) > 4: continue
                    rows[i] = {"xy":((f+bwd)*.5).tolist(),"visibility":"visible",
                               "confidence":float(min(fs,bs,a["confidence"],b["confidence"])),
                               "method":"local-ncc+forward-back+dual-anchor"}
                    accepted += 1
        result["observations"][name] = {"kind":track["kind"],"rows":rows,
           "manualVisible":sum(a["xy"] is not None for a in anchors),
           "manualMissing":sum(a["xy"] is None for a in anchors),
           "manualOccluded":sum(a.get("visibility")=="occluded" and a["xy"] is None for a in anchors),
           "intermediateTested":tested,"intermediateAccepted":accepted,
           "oneWayCompletedEndpointErrorsPx":endpoint_errors}
    for e in source["events"]:
        start, end = e["frames"]
        if not 0 <= start <= end < count:
            raise ValueError("Invalid annotated event bracket")
        result["events"].append({**e,"observedTimeBracketSeconds":[float(pts[start]-pts[0]),float(pts[end]-pts[0])]})
    for m in source.get("screenMeasures",[]):
        a,b = result["observations"][m["a"]]["rows"], result["observations"][m["b"]]["rows"]
        result["measurements"][m["name"]] = [{"frame":i,"valuePx":row["xy"][1]-b[i]["xy"][1]}
                   for i,row in enumerate(a) if row and row["xy"] is not None and b[i] and b[i]["xy"] is not None]
    write_json(out,result)
    print(json.dumps({"source":source["action"],"frames":count,"durationLastPtsSeconds":float(pts[-1]-pts[0]),
                      "observations":{k:{i:v for i,v in t.items() if i not in ("rows","kind")} for k,t in result["observations"].items()},
                      "events":result["events"],"measures":result["measurements"]},ensure_ascii=False,indent=2))


def rig_json(path):
    with Path(path).open("rb") as f:
        magic, version, length, size, kind = struct.unpack("<5I", f.read(20))
        if size > length-20 or (magic,version,kind)!=(0x46546c67,2,0x4e4f534a):
            raise ValueError("Expected GLB 2.0 JSON chunk")
        return json.loads(f.read(size))


def semantic_nodes(names,form):
    if form == "chibi":
        mapping = {n: "J_Bip_C_"+n for n in ["Hips","Spine","Chest","Neck","Head"]}
        for s in ["L","R"]:
            mapping.update({f"{n}_{s}": f"J_Bip_{s}_{n}" for n in ["Shoulder","UpperArm","LowerArm","Hand","UpperLeg","LowerLeg","Foot","ToeBase"]})
        chain = [f"J_Opt_C_FoxTail{i}_01" for i in range(1,6)]+["J_Opt_C_FoxTail5_end_01"]
        flukes = ["Q fluke.L","Q fluke.R"]
    elif form == "mature":
        mapping={z:z.lower() for z in ["Hips","Spine","Chest","Neck","Head"]}
        for s in ["L","R"]:
            mapping.update({f"{name}_{s}":f"{bone}.{s}" for name,bone in zip(
                ["Shoulder","UpperArm","LowerArm","Hand","UpperLeg","LowerLeg","Foot","ToeBase"],
                ["shoulder","upper_arm","lower_arm","hand","upper_leg","lower_leg","foot","toes"])})
        chain=[f"Aqua_caudal_{i:02d}" for i in range(1,8)]; flukes=["Aqua_fluke.L","Aqua_fluke.R"]
    else:
        raise ValueError("Unknown rig; explicit semantic mapping required")
    mapping.update({f"TailSample_{i}":n for i,n in enumerate(chain)})
    mapping.update(dict(Fluke_L=flukes[0],Fluke_R=flukes[1]))
    for n in mapping.values():
        if names.count(n)!=1: raise ValueError(f"Missing or nonunique registered node: {n}")
    return mapping


def camera_for(yaw, height, crop, panel_top, panel_height, panel_width=864, full=800):
    """Archived review camera: 34 degree vertical FOV, fixed radius and crop."""
    eye=np.array([np.sin(yaw)*2.45*height,.58*height,np.cos(yaw)*2.45*height])
    z=eye-np.array([0,.48*height,0]); z=z/np.linalg.norm(z)
    x=np.cross([0,1,0],z); x=x/np.linalg.norm(x); y=np.cross(z,x)
    f=full*.5/np.tan(np.deg2rad(17))
    left,top,w,h=crop
    fx=f*panel_width/w; fy=f*panel_height/h
    cx=(full*.5-left)*panel_width/w
    cy=panel_top+(full*.5-top)*panel_height/h
    # Optical axes: +x right, -y down, -z forward.
    rot=np.array([x,-y,-z])
    K=np.array([[fx,0,cx],[0,fy,cy],[0,0,1]])
    P=K @ np.column_stack([rot,-rot@eye])
    return P


def project(P, xyz):
    hom=np.concatenate([xyz,np.ones(xyz.shape[:-1]+(1,))],axis=-1) @ P.T
    return hom[...,:2] / hom[...,2,None]


def triangulate(cameras, pixels):
    """Only 2+ finite calibrated simultaneous views; no single-view depth guess."""
    rows=[]
    for P,q in zip(cameras,pixels):
        if q is None or not np.isfinite(q).all(): continue
        rows.extend([q[0]*P[2]-P[0],q[1]*P[2]-P[1]])
    if len(rows)<4: return None
    _, singular, vh=np.linalg.svd(np.asarray(rows),full_matrices=False)
    if singular[0] == 0 or singular[-2] <= 1e-9*singular[0]: return None  # coincident/degenerate baselines
    w=vh[-1]
    if abs(w[3])<1e-8: return None
    xyz=w[:3]/w[3]
    if not np.isfinite(xyz).all(): return None
    if any((P[2,:3]@xyz+P[2,3])<=0 for P,q in zip(cameras,pixels) if q is not None and np.isfinite(q).all()):
        return None
    return xyz


def stat(values):
    a=np.asarray(values)
    return {"n":int(a.size),"rmse":float(np.sqrt(np.mean(a*a))),"p95":float(np.percentile(a,95)),"max":float(np.max(a))} if a.size else None


# This legacy capture uses a named 864×1152 triptych; other layouts need
# their own calibrated camera receipt, not these panels scaled to fit.
CAPTURE_PANELS = ((54,394), (455,328), (790,328))


def verify_capture_pair(meta, rec):
    mode = {"daily": "matched-deformation", "local-press": "matched-material-only-press"}.get(meta.get("stimulus"))
    if (not mode or rec.get("mode") != mode or rec.get("form") != meta.get("form")
            or not meta.get("source") or rec.get("source") != meta["source"]
            or not meta.get("version") or rec.get("candidate") != meta["version"]
            or not isinstance(meta.get("events"), list) or rec.get("events") != meta["events"]):
        raise ValueError("Different capture form, revision, candidate, stimulus or event sequence")
    if mode == "matched-material-only-press":
        # Both halves of the same-side study use identical meshes, timings and
        # event names. The response control and recorded source identity distinguish them.
        if (rec.get("response") not in ("on","off") or rec["response"] != meta.get("response")
                or not isinstance(rec.get("identity"), dict) or rec["identity"] != meta.get("identity")):
            raise ValueError("Different pressed material take or A/B response control")
    charts = rec.get("cameras")
    if (rec.get("width"), rec.get("height")) != (864,1152) or not isinstance(charts,list) or len(charts) != len(CAPTURE_PANELS):
        raise ValueError("Unknown review-camera layout")
    if meta.get("cameras") is not None and meta["cameras"] != charts:
        raise ValueError("Render and pose cameras differ")
    for chart in charts:
        crop = np.asarray(chart["crop"], dtype=float)
        if crop.shape!=(4,) or not np.isfinite(crop).all() or min(crop[2:])<=0 or not np.isfinite(chart["yaw"]):
            raise ValueError("Invalid camera crop or orientation")


def capture_height(g, supplied=None):
    """Reproduce the review renderer's model-local POSITION Y extent."""
    positions = {p["attributes"]["POSITION"] for mesh in g["meshes"] for p in mesh["primitives"]}
    bounds = [g["accessors"][i] for i in positions]
    if not bounds or any(b.get("type")!="VEC3" or len(b.get("min",[]))!=3 or len(b.get("max",[]))!=3 for b in bounds):
        raise ValueError("Missing position bounds for the archived camera rig")
    ys = np.asarray([(b["min"][1], b["max"][1]) for b in bounds], dtype=float)
    if not np.isfinite(ys).all() or np.any(ys[:,0]>ys[:,1]):
        raise ValueError("Nonfinite or reversed GLB position bounds")
    height = max(.3, float(ys[:,1].max() - ys[:,0].min()))
    if supplied is not None and (not np.isfinite(supplied) or abs(height-supplied)>1e-5):
        raise ValueError("Camera height differs from the actual GLB position bounds")
    return height


def contact_flags(rows):
    # JSON null, unavailable fields and strings do not report lack of contact.
    def flag(value):
        return int(value) if type(value) is bool else -1
    foot=np.full((len(rows),2),-1,dtype=np.int8)
    for i,row in enumerate(rows):
        feet=row.get("footContacts")
        if isinstance(feet,dict):
            for j,side in enumerate(("L","R")):
                entry=feet.get(side)
                foot[i,j]=flag(entry.get("planted")) if isinstance(entry,dict) else -1
    return foot, np.asarray([flag(r.get("established")) for r in rows], dtype=np.int8)


def sparse_material_picks(glb, capture, g, meta, rec, pts, height):
    """Certify the sparse *before-step* picks in the archived protocol-2 probe.

    Unlike projected joints, these points won a depth test in the input camera.
    Unobserved ticks/views stay unlabelled. OFF suppresses response, not sight.
    """
    import hashlib
    if (meta.get("contactProtocol")!=2 or rec.get("contactProtocol")!=2
            or rec.get("mode")!="matched-material-only-press"
            or Path(capture).name!="daily-review-poses.json"):
        raise ValueError("Material picks require the registered protocol-2 press capture")
    ws=meta.get("hitWitnesses")
    if not isinstance(ws,list) or not 1<=len(ws)<=32 or ws!=rec.get("hitWitnesses"):
        raise ValueError("Missing or mismatched depth-winning input receipts")
    # Unlike an FK-only import, a triangle ID and barycentrics refer to an exact mesh.
    with Path(glb).open("rb") as f:
        if hashlib.file_digest(f,"sha256").hexdigest()!=rec["identity"].get("asset"):
            raise ValueError("Actual GLB differs from the recorded material-pick asset")
    mesh=ws[0]["mesh"]; prim=ws[0]["primitive"]
    instances=[i for i,n in enumerate(g["nodes"]) if n.get("mesh")==mesh]
    if len(instances)!=1: raise ValueError("Material mesh must identify one captured node")
    samples=[]
    for w in ws:
        tick=w["tick"]
        if (type(tick) is not int or not 1<=tick<len(pts) or (w["mesh"],w["primitive"])!=(mesh,prim)
                or w.get("visibleTriangle")!=w["triangle"] or type(w.get("applied")) is not bool
                or w["applied"]!=(meta["response"]=="on")):
            raise ValueError("Unregistered material hit or response condition")
        site=np.asarray(w["visiblePoint"],dtype=float)
        xy=np.asarray(w["screen"],dtype=float)
        if site.shape!=(3,) or not np.isfinite(site).all() or xy.shape!=(2,) or not np.isfinite(xy).all() or np.any((xy<0)|(xy>=1)):
            raise ValueError("Invalid actual material hit or input pixel")
        # The input capture draws and picks the live pose before that tick's engine.step.
        # It uses the raw 800×800 input canvas, even when its orbit differs from a film panel.
        cam=camera_for(np.deg2rad(float(w["inputYaw"])),height,[0,0,800,800],0,800,800,800)
        center=np.floor(xy*800)+.5
        px_error=float(np.linalg.norm(project(cam,site)-center))
        if not np.isfinite(px_error) or px_error>.1: raise ValueError("Surface did not reproject to the actual input pixel")
        samples.append(dict(site=w["site"],eventTick=tick,poseFrame=tick-1,
            poseTimeSeconds=float(pts[tick-1]-pts[0]),eventTimeSeconds=float(pts[tick]-pts[0]),
            mesh=mesh,primitive=prim,triangle=w["visibleTriangle"],indices=w["indices"],
            barycentric=w["visibleBarycentric"],modelPoint=site.tolist(),inputCameraP=cam.tolist(),
            inputDimensions=[800,800],inputPixelCenter=center.tolist(),inputYawDegrees=w["inputYaw"],
            visibleInInputCamera=True,responseApplied=w["applied"],force=None,pixelReprojectionError=px_error))
    # Reuse the same post-skin evaluator used for garment/leaf analysis. Validate the
    # recorded vertex triplet against the GLB and recover the exact hit, not the centroid.
    query={"node":instances[0],"ticks":[x["poseFrame"] for x in samples],"parts":[{"primitive":prim,
        "faces":[x["triangle"] for x in samples],"indices":[x["indices"] for x in samples],
        "barycentric":[x["barycentric"] for x in samples]}]}
    evaluator=Path(__file__).resolve().parents[1]/"art-pipeline"/"direct3d"/"scripts"/"evaluated_tail_markers.mjs"
    raw=subprocess.check_output(["node",str(evaluator),str(glb),str(Path(capture).parent)],
                                input=json.dumps(query).encode("utf-8"))
    points=np.frombuffer(raw,dtype="<f4").reshape(len(samples),len(samples),3)
    for i,sample in enumerate(samples):
        mm=float(np.linalg.norm(points[i,i]-np.asarray(sample["modelPoint"]))*1000)
        if not np.isfinite(mm) or mm>.1: raise ValueError("Captured material point disagrees with posed source geometry")
        sample["skinnedMaterialErrorMm"]=mm
    return samples


def rig_observations(glb,capture,render,video,model_height,out,report_out,material_picks=False):
    if Path(out).exists() or Path(report_out).exists(): raise FileExistsError("Use new observation and report output paths")
    if Path(out).resolve()==Path(report_out).resolve(): raise ValueError("Use distinct array and report output paths")
    g=rig_json(glb); meta=read_json(capture); rec=read_json(render)
    names=[n.get("name","") for n in g["nodes"]]
    if names!=meta["nodeNames"]: raise ValueError("GLB node names/order differ")
    verify_capture_pair(meta,rec)
    model_height=capture_height(g,model_height)
    sw=meta["sweep"]; N,F=sw["nodes"],sw["frames"]; hz=sw["tickRate"]
    if N!=len(names) or rec["ticks"]!=F or rec["fps"]!=hz or rec["frames"]!=F:
        raise ValueError("Binary trace/render timing mismatch")
    if Path(sw["bin"]).name!=sw["bin"]: raise ValueError("Unsafe capture path")
    data=np.fromfile(Path(capture).parent/sw["bin"],dtype="<f4")
    if data.size!=F*N*16 or not np.isfinite(data).all():
        raise ValueError("Invalid matrix trace")
    # glTF serializes column-major; numpy uses row,column after transpose.
    world=data.reshape(F,N,4,4).transpose(0,1,3,2).astype(np.float64)
    parents=np.full(N,-1,dtype=int)
    for i,n in enumerate(g["nodes"]):
        for child in n.get("children",[]):
            if parents[child]!=-1: raise ValueError("Duplicate node parent")
            parents[child]=i
    mapping=semantic_nodes(names,meta["form"]); semantics=list(mapping); ids=np.array([names.index(mapping[k]) for k in semantics])
    local=world[:,ids].copy()
    for k,index in enumerate(ids):
        parent=parents[index]
        if parent>=0: local[:,k]=np.linalg.solve(world[:,parent],world[:,index])
    reconstructed=local.copy()
    for k,index in enumerate(ids):
        parent=parents[index]
        if parent>=0: reconstructed[:,k]=world[:,parent]@local[:,k]
    fk_error=float(np.max(np.abs(reconstructed-world[:,ids])))
    if fk_error>1e-8: raise ValueError("Local-to-world conversion failure")
    hips=world[:,ids[0]]
    relative=np.linalg.solve(hips[:,None,:,:],world[:,ids])
    positions=world[:,ids][:,:,:3,3]
    mapped_local=relative[:,:,:3,3]
    chain=[semantics.index(k) for k in semantics if k.startswith("TailSample_")]
    # Physical arc is in model coordinates; reference arc uses captured first frame, not the bind pose.
    # No fake seventh joint is introduced into Q's six actual tail sample nodes.
    neutral_segment=np.linalg.norm(np.diff(mapped_local[0,chain],axis=0),axis=-1)
    if (neutral_segment<1e-8).any(): raise ValueError("Degenerate source tail chain")
    arc=np.r_[0.0,np.cumsum(neutral_segment)]/sum(neutral_segment)
    root=np.asarray([r["rootPosition"] for r in meta["contacts"]],dtype=float)
    vel=np.asarray([r["rootVelocity"] for r in meta["contacts"]],dtype=float)
    if root.shape!=(F,3) or vel.shape!=(F,3) or not np.isfinite(root).all() or not np.isfinite(vel).all():
        raise ValueError("Missing actual engine root state")
    if len(meta["contacts"])!=F or any(r["tick"]!=i for i,r in enumerate(meta["contacts"])):
        raise ValueError("Noncontiguous contact timeline")
    # Preserve contact flags only when actually provided; never promote a foot
    # anchor or y≈floor to measured force or a real shoe-material contact.
    foot_observed, tail_observed = contact_flags(meta["contacts"])
    # Two different charts: model-space geometry seen by the camera vs engine root in metres.
    # Actual world/room foot displacement must include root exactly once.
    W,H,pts=probe_video(video)
    if (W,H)!=(rec["width"],rec["height"]) or len(pts)!=F or np.max(abs((pts-pts[0])-np.arange(F)/hz))>1e-5:
        raise ValueError("Video timestamp/pose mismatch")
    picks=sparse_material_picks(glb,capture,g,meta,rec,pts,model_height) if material_picks else None
    cameras=np.array([camera_for(c["yaw"],model_height,c["crop"],top,h)
                      for c,(top,h) in zip(rec["cameras"],CAPTURE_PANELS)])
    projected=np.array([project(P,positions) for P in cameras])
    # Calibration/inverse geometry only: diagnostic joint projections, not markerless image detections
    # or visible material points. True image occlusion requires explicit renderer depth/triangle IDs.
    rng=np.random.default_rng(22); noise=rng.normal(0,1.0,projected.shape)
    measurement=projected+noise
    two_err=[]; pixel_err=[]; clean_errors=[]; missing=0;n=0
    selected=chain+[semantics.index("Fluke_L"),semantics.index("Fluke_R")]
    for t in range(0,F,4):
        for p in selected:
            truth=positions[t,p]
            if t%20==0: # prescribed loss of a second view, exercise fail-closed path
                assert triangulate(cameras,[measurement[0,t,p],None,None]) is None
                missing+=1;continue
            clean=triangulate(cameras[1:],projected[1:,t,p]); noised=triangulate(cameras[1:],measurement[1:,t,p])
            if clean is None or noised is None: raise ValueError("Degenerate two-view fit")
            clean_errors.append(np.linalg.norm(clean-truth)*1000)
            two_err.append(np.linalg.norm(noised-truth)*1000)
            pixel_err.extend(np.linalg.norm(project(P,noised)-measurement[v,t,p]) for v,P in enumerate(cameras) if v>0)
            n+=1
    if max(clean_errors)>1e-4: raise ValueError("Two-view exact projection roundtrip failed")
    # New file refused if exists. Stored arrays represent offline samples, not packaged motion clips.
    with Path(out).open("xb") as handle:
        np.savez_compressed(handle,
          t=(pts-pts[0]),semanticNames=np.array(semantics),nodeNames=np.array([mapping[k] for k in semantics]),
          parentLocalMatrices=local.astype(np.float32),hipRelativePoints=mapped_local.astype(np.float32),
          jointWorldPoints=positions.astype(np.float32),rootPosition=root.astype(np.float32),rootVelocity=vel.astype(np.float32),
          contactProxyFoot=foot_observed,contactTailEstablished=tail_observed,
          referenceTailArc=arc.astype(np.float32),cameras=cameras,projectedJointPoints=projected.astype(np.float32),
          projectedVisibility=np.full(projected.shape[:-1],-1,dtype=np.int8),
          sourceRevision=np.array(meta["source"]),schema=np.array("motion-observation-v0"),
          characterForm=np.array(meta["form"]),nodeIndices=ids,parentIndices=parents[ids])
    report={"source":"actual archived rig pose and synchronized captured video, diagnostic only","form":meta["form"],
      "sourceRevision":meta["source"],"captureCandidate":rec["candidate"],"stimulus":meta["stimulus"],
      "cameraHeightModelUnits":model_height,"rigNodes":N,"mappedNodes":len(ids),"actualTailChainNodeCount":len(chain),
      "referenceTailArc":arc.tolist(),"frames":F,"tickRate":hz,"videoTimeCheckMaxSec":float(np.max(abs((pts-pts[0])-np.arange(F)/hz))),
      "fkRoundtripMaxAbs":fk_error,"rootProgressMaxM":float(np.max(np.linalg.norm(root-root[0],axis=-1))),
      "rootVelocityMaxMps":float(np.max(np.linalg.norm(vel,axis=-1))),
      "footProxyKnownCount":int((foot_observed>=0).sum()),"tailProxyKnownCount":int((tail_observed>=0).sum()),
      "tailEstablishedCount":int((tail_observed==1).sum()),
      "twoViewExactGeometryMm":stat(clean_errors),"twoViewInjectedOnePxNoisePositionMm":stat(two_err),
      "twoViewReprojectionPx":stat(pixel_err),"singleViewDepthMissingCorrectly":missing,
      "measuredPoints":n,"limits":"No image tracker called. Projected joints are not visible material points; noise+mask prescribed, not measured. No training or runtime change. Foot proxies are not reaction force. Root/rig chart kept separate."}
    if picks is not None: report["materialPicks"]=picks
    write_json(report_out,report);print(json.dumps(report,indent=2))


if __name__ == "__main__":
    ap=argparse.ArgumentParser()
    cmd=ap.add_subparsers(dest="command",required=True)
    v=cmd.add_parser("video")
    for name in ["video","labels","out"]:v.add_argument("--"+name,required=True)
    r=cmd.add_parser("rig")
    for name in ["glb","capture","render","video","out","report"]:r.add_argument("--"+name,required=True)
    r.add_argument("--material-picks",action="store_true",help="Export and verify sparse depth-winning protocol-2 surface receipts using Node")
    r.add_argument("--model-height",type=float,help="Optional assertion; height is read from the GLB")
    a=ap.parse_args()
    if a.command=="video":video_observations(a.video,a.labels,a.out)
    else:rig_observations(a.glb,a.capture,a.render,a.video,a.model_height,a.out,a.report,a.material_picks)
