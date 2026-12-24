"""Optional local TAPIR point-observation backend for motion_acquisition.

Use verified official source/checkpoint and an existing PyTorch CPU environment.
No implicit downloads, training, GPU use, or changes to the runtime.
"""
import argparse
import hashlib
import json
from pathlib import Path
import subprocess
import sys
import time

import numpy as np
from motion_acquisition import compare_video_identity, probe_video, read_json, video_identity, write_json


def qualify_track(anchors, frame_ids, xy, confidence, width, height, frame_count):
    """Separate proposed pixels from independent review and explicit missing marks."""
    ids = [a["frame"] for a in anchors]
    if ids != sorted(set(ids)) or any(not isinstance(i, int) or not 0 <= i < frame_count for i in ids):
        raise ValueError("Invalid annotation frame IDs")
    if len(frame_ids) != len(xy) or len(xy) != len(confidence):
        raise ValueError("Tracker output and source PTS count disagree")
    if not np.isfinite(xy).all() or not np.isfinite(confidence).all():
        raise ValueError("Nonfinite tracker output")
    expected = {a["frame"]: a for a in anchors}
    tolerance = max(4., .005 * np.hypot(width, height))
    visible = (confidence > .5) & (xy[:, 0] >= 0) & (xy[:, 0] < width) & (xy[:, 1] >= 0) & (xy[:, 1] < height)
    checks = []
    conflicts = []
    candidates = [None] * frame_count
    for j, i in enumerate(frame_ids):
        annotation = expected.get(i)
        candidates[i] = dict(xy=xy[j].tolist() if visible[j] else None,
                             visibility="model-visible" if visible[j] else "model-rejected",
                             confidence=float(confidence[j]), method="TAPIR-panning-offline")
        if annotation is None or j == 0:
            continue
        q = annotation["xy"]
        if q is None:
            if visible[j] and annotation.get("visibility") in ("occluded", "out-of-frame"):
                conflicts.append(i)
            continue
        if len(q) != 2 or not np.isfinite(q).all() or not (0 <= q[0] < width and 0 <= q[1] < height):
            raise ValueError("Invalid review anchor")
        error = float(np.linalg.norm(xy[j] - q))
        checks.append(dict(frame=i, manual=q, prediction=xy[j].tolist(), visible=bool(visible[j]),
                           differencePx=error, pass2DReview=bool(visible[j] and error <= tolerance)))
    gate = len(checks) >= 2 and all(c["pass2DReview"] for c in checks) and not conflicts
    rows = [None] * frame_count
    if gate:
        for j, i in enumerate(frame_ids):
            if expected.get(i, {"xy": True})["xy"] is None:
                continue  # Do not replace explicitly unobservable manual marks.
            if visible[j]:
                rows[i] = candidates[i]
    return rows, candidates, dict(eligibleFor2DReview=gate, minIndependentChecks=2,
        toleranceOriginalPx=float(tolerance), manualChecks=checks, knownOcclusionConflicts=conflicts,
        meaning="Candidate pixel track only; not depth, calibrated dynamics or training approval.")


def main():
    p=argparse.ArgumentParser()
    for k in ("video","labels","track","code-dir","checkpoint","out"):
        p.add_argument("--"+k,required=True)
    p.add_argument("--vendor-dir")
    p.add_argument("--first",type=int,default=0)
    p.add_argument("--last",type=int,required=True)
    p.add_argument("--stride",type=int,default=1)
    p.add_argument("--threads",type=int,choices=range(1,5),default=2)
    a=p.parse_args()
    if Path(a.out).exists():raise FileExistsError(a.out)
    width,height,pts=probe_video(a.video)
    labels=read_json(a.labels)
    identity=video_identity(a.video)
    binding=compare_video_identity(labels,identity)
    if labels["dimensions"]!=[width,height] or labels["frameCount"]!=len(pts):
        raise ValueError("Video labels do not match decoded original dimensions/count")
    if not 0<=a.first<=a.last<len(pts) or a.stride<1:raise ValueError("Invalid short segment")
    ix=list(range(a.first,a.last+1,a.stride))
    if len(ix)<2 or len(ix)>64:raise ValueError("Select 2..64 frames for bounded CPU inference")
    anchors=labels["tracks"][a.track]["anchors"]
    starts=[z for z in anchors if z["frame"]==a.first and z["xy"] is not None]
    if len(starts)!=1:raise ValueError("A visible unique first-frame manual seed is required")
    seed=starts[0]["xy"]
    if len(seed)!=2 or not np.isfinite(seed).all() or not (0<=seed[0]<width and 0<=seed[1]<height):
        raise ValueError("Seed outside the original frame")
    code=Path(a.code_dir).resolve(strict=True)
    if not (code/"tapnet/torch/tapir_model.py").is_file():
        raise ValueError("Use a verified official TAP source tree containing tapnet/torch")
    sys.path.insert(0,str(code))
    if a.vendor_dir:sys.path.insert(0,str(Path(a.vendor_dir).resolve(strict=True)))
    import torch
    from tapnet.torch import tapir_model
    torch.set_num_threads(a.threads)
    torch.set_num_interop_threads(1)
    ckpt=Path(a.checkpoint).resolve(strict=True)
    # This profile is the standard offline panning model, not BootsTAPIR.
    t=time.perf_counter()
    model=tapir_model.TAPIR(pyramid_level=0,extra_convs=False)
    weights=torch.load(ckpt,map_location="cpu",weights_only=True)
    model.load_state_dict(weights,strict=True)
    del weights
    model.eval()
    initialization=time.perf_counter()-t
    raw=subprocess.check_output(["ffmpeg","-v","error","-threads","1","-i",a.video,
       "-an","-sn","-dn","-vf","select="+"+".join(f"eq(n\\,{i})" for i in ix)+",scale=256:256:flags=bicubic",
       "-fps_mode","vfr","-f","rawvideo","-pix_fmt","rgb24","-"])
    if len(raw)!=len(ix)*256*256*3:raise ValueError("Selected frame count mismatch")
    data=np.frombuffer(raw,dtype=np.uint8).reshape(len(ix),256,256,3).copy()
    frames=torch.from_numpy(data).float()/255*2-1
    query=torch.tensor([[0.,seed[1]*256/height,seed[0]*256/width]],dtype=torch.float32)
    t=time.perf_counter()
    with torch.inference_mode():
        output=model(frames[None],query[None],query_chunk_size=1)
    elapsed=time.perf_counter()-t
    xy=output["tracks"][0,0].numpy()*np.array([width/256,height/256])
    confidence=((1-torch.sigmoid(output["occlusion"][0,0]))*(1-torch.sigmoid(output["expected_dist"][0,0]))).numpy()
    if xy.shape!=(len(ix),2) or confidence.shape!=(len(ix),) or not np.isfinite(xy).all() or not np.isfinite(confidence).all():
        raise ValueError("Invalid tracker output")
    rows, candidate, review = qualify_track(anchors, ix, xy, confidence, width, height, len(pts))
    with ckpt.open("rb") as f:
        weight_identity=hashlib.file_digest(f,"sha256").hexdigest()
    result=dict(schema="motion-observation-v0",sourceKind="video",sourceIdentity=identity,annotationBinding=binding,character=labels["character"],action=labels["action"],
      dimensions=[width,height],frameCount=len(pts),timestampsSeconds=(pts-pts[0]).tolist(),
      camera=labels["camera"],worldUnit=None,rootTrajectory=None,jointRotations=None,footContacts=None,force=None,
      provenance=labels["provenance"],observations={a.track: {"kind": labels["tracks"][a.track]["kind"],
      "rows":rows,"candidateRows":candidate,"manualVisible":len(starts),"visibleReviewAnchors":sum(c["visible"] for c in review["manualChecks"])}},
      method="TAPIR-panning offline CPU, fixed first-frame seed and independent checks",
      reviewGate=review,
      trace={"frameIds":ix,"seed":seed,"checkpointSha256":weight_identity,"checkpointBytes":ckpt.stat().st_size,
             "modelParameters":sum(x.numel() for x in model.parameters()),"torchVersion":torch.__version__,
             "cpuThreads":a.threads,"load/strictInitSeconds":initialization,"inferenceSeconds":elapsed,"resize":[256,256]})
    write_json(a.out,result)
    print(json.dumps(dict(reviewGate=result["reviewGate"],trace=result["trace"]),indent=2,ensure_ascii=False))


if __name__=="__main__":
    main()
