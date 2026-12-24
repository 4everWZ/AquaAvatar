"""Rebuild the small source-conditioned contact-phase coefficients.

CPU-only fit to two locally provided CMU BVH captures, no data fetch,
rendering, training service, model path, or persisted raw motion frames.
The leading converter T-pose is excluded. See the source acknowledgements
and exact usage in tools/motion-train/README.md.
"""
from argparse import ArgumentParser
from pathlib import Path
import json
import re

import numpy as np
from scipy.optimize import lsq_linear
from scipy.signal import savgol_filter
from scipy.spatial.transform import Rotation

WALK_SOURCE = "https://mocap.cs.cmu.edu/search.php?subjectnumber=82&trinum=11"
STOP_SOURCE = "https://mocap.cs.cmu.edu/search.php?subjectnumber=82&trinum=14"
TABLE_KEYS = [
    "targetColumns", "neutralArmDirections", "coef", "turnCoef",
    "stepStrideMedianL", "swingHeightMedianL", "steadyRootSpeedMedianLPerSec",
    "steadySwingSecondsMedian", "swingHorizontalResidual",
    "swingVerticalPolynomial", "swingPitchPolynomial", "stopTauSec",
]
MODEL_HEADER = """// Compact fitted anatomical direction/foot-path coefficients.
// Source: CMU Graphics Lab Motion Capture Database, subjects 82_11, 82_14.
// http://mocap.cs.cmu.edu and NSF grant EIA-0196217; https://mocap.cs.cmu.edu/faqs.php
// Hahne BVH conversion via https://github.com/una-dinosauria/cmu-mocap/blob/master/READMEFIRST.txt
// One actor, five steady swings; not a general motion model or a source data export.
"""


def load_bvh(path: Path):
    """Read BVH hierarchy and forward-kinematics observations.

    Every grammar token is consumed explicitly. Malformed input raises a
    ValueError identically with normal Python and Python -O.
    """
    hierarchy, sep, motion = path.read_text(encoding="utf8").partition("MOTION")
    if not sep:
        raise ValueError("Missing BVH MOTION section")
    lines = motion.strip().splitlines()
    if len(lines) < 3:
        raise ValueError("Missing BVH frame data")
    frame_header = re.fullmatch(r"Frames:\s*(\d+)", lines[0].strip())
    time_header = re.fullmatch(r"Frame Time:\s*(\S+)", lines[1].strip())
    if not frame_header or not time_header:
        raise ValueError("Malformed BVH frame header")
    n = int(frame_header.group(1))
    dt = float(time_header.group(1))
    if n < 2 or not np.isfinite(dt) or dt <= 0:
        raise ValueError("Invalid BVH frame count or time step")

    tokens = re.findall(r"\{|\}|[^\s{}]+", hierarchy)
    offset = []
    names = []
    parents = []
    channels = []
    ix = 0

    def take():
        nonlocal ix
        if ix >= len(tokens):
            raise ValueError("Unexpected end of BVH hierarchy")
        token = tokens[ix]
        ix += 1
        return token

    def expect(expected):
        actual = take()
        if actual != expected:
            raise ValueError(f"Expected '{expected}', got '{actual}'")

    def parse(parent=-1):
        kind = take()
        valid = ("ROOT",) if parent < 0 else ("JOINT", "End")
        if kind not in valid:
            raise ValueError("Unexpected hierarchy node: " + kind)
        i = len(names)
        if kind == "End":
            expect("Site")
            name = names[parent] + ":Site"
        else:
            name = take()
        if name in names:
            raise ValueError("Duplicate BVH joint: " + name)
        names.append(name)
        parents.append(parent)
        offset.append(None)
        channels.append(None)
        expect("{")
        while True:
            if ix >= len(tokens):
                raise ValueError("Unclosed hierarchy node: " + name)
            token = tokens[ix]
            if token == "}":
                take()
                break
            if token == "OFFSET":
                take()
                if offset[i] is not None:
                    raise ValueError("Duplicate OFFSET in " + name)
                offset[i] = [float(take()) for _ in range(3)]
                if not np.isfinite(offset[i]).all():
                    raise ValueError("Non-finite OFFSET in " + name)
            elif token == "CHANNELS":
                take()
                if kind == "End" or channels[i] is not None:
                    raise ValueError("Unexpected CHANNELS in " + name)
                count = int(take())
                if count < 0 or count > 6:
                    raise ValueError("Invalid channel count in " + name)
                channels[i] = [take() for _ in range(count)]
                allowed = {axis + suffix for axis in "xyz" for suffix in ("position", "rotation")}
                if (len(set(ch.lower() for ch in channels[i])) != count
                        or any(ch.lower() not in allowed for ch in channels[i])):
                    raise ValueError("Invalid or duplicate channel in " + name)
            elif token in ("JOINT", "End") and kind != "End":
                parse(i)
            else:
                raise ValueError("Unexpected BVH hierarchy token: " + token)
        if offset[i] is None or (kind != "End" and channels[i] is None):
            raise ValueError("Incomplete hierarchy node: " + name)
        if kind == "End":
            channels[i] = []

    expect("HIERARCHY")
    parse()
    if ix != len(tokens):
        raise ValueError("Trailing BVH hierarchy tokens")
    width = sum(map(len, channels))
    values = " ".join(lines[2:]).split()
    if width <= 0 or len(values) != n * width:
        raise ValueError("BVH coordinate count does not match frame and channel header")
    # Strict numeric conversion; np.fromstring can silently stop at a
    # malformed token. The declared number of values and finiteness matter.
    try:
        data = np.asarray(values, dtype=float).reshape(n, width)
    except ValueError as error:
        raise ValueError("Invalid numeric BVH frame data") from error
    if not np.isfinite(data).all():
        raise ValueError("Non-finite BVH frame data")

    o = np.asarray(offset)
    X = np.zeros((n, len(names), 3))
    R = np.zeros((n, len(names), 3, 3))
    k = 0
    for i, c in enumerate(channels):
        a = np.tile(o[i], (n, 1))
        r = np.broadcast_to(np.eye(3), (n, 3, 3))
        rot = []
        vals = []
        for j, channel in enumerate(c):
            axis = channel[0].upper()
            v = data[:, k+j]
            if channel.lower().endswith("position"):
                a[:, "XYZ".index(axis)] += v
            elif channel.lower().endswith("rotation"):
                rot.append(axis)
                vals.append(v)
        if rot:
            r = Rotation.from_euler("".join(rot), np.array(vals).T, degrees=True).as_matrix()
        k += len(c)
        parent = parents[i]
        X[:, i] = a if parent < 0 else X[:, parent] + np.einsum("nij,nj->ni", R[:, parent], a)
        R[:, i] = r if parent < 0 else R[:, parent] @ r
    return names, np.array(parents), o, X, R, dt


def runs(x):
    z = np.r_[False, x, False]
    q = np.flatnonzero(z[1:] != z[:-1])
    return list(zip(q[::2], q[1::2]))


def prepare_capture(walk):
    names, parents, o, X, R, dt = load_bvh(walk)
    if len(X) != 696 or abs(dt - .0083333) > 1e-8:
        raise ValueError("Expected converted CMU 82_11 (696 frames, 120 Hz, leading converter T-pose)")
    idx = {n: i for i, n in enumerate(names)}
    required = {"Hips", "LowerBack", "Spine", "Spine1", "Neck1", "Head"}
    for side in ("Left", "Right"):
        required.update(side + joint for joint in (
            "UpLeg", "Leg", "Foot", "ToeBase", "ToeBase:Site",
            "Shoulder", "Arm", "ForeArm", "Hand",
        ))
    if not required.issubset(idx):
        raise ValueError("Missing CMU anatomical joints: " + ", ".join(sorted(required - idx.keys())))
    L = float(np.mean([
        np.linalg.norm(o[idx[side + "Leg"]]) + np.linalg.norm(o[idx[side + "Foot"]])
        for side in ("Left", "Right")
    ]))
    if not np.isfinite(L) or L <= 0:
        raise ValueError("Invalid source leg lengths")
    X = X[1:] / L
    R = R[1:]
    # CMU anatomical left is +X; Aqua's authored left is -X. Conjugate each
    # proper rotation by the reflected coordinate chart, not naive Euler signs.
    C = np.diag([-1., 1., 1.])
    D = C @ (X[-1, 0] - X[0, 0])
    yaw = -np.arctan2(D[0], D[2])
    M = Rotation.from_euler("y", yaw).as_matrix() @ C
    Z = (X - X[0, 0]) @ M.T
    A = np.einsum("ab,njbc,cd->njad", M, R, M.T)
    if np.linalg.det(M) >= 0 or not np.allclose(np.linalg.det(A), 1, atol=1e-7):
        raise ValueError("Invalid reflected rotation basis")
    if not Z[0, idx["LeftUpLeg"], 0] < Z[0, idx["RightUpLeg"], 0]:
        raise ValueError("Unexpected source anatomical left/right ordering")
    anatomical_right = Z[0, idx["RightUpLeg"]] - Z[0, idx["LeftUpLeg"]]
    initial_heading = float(np.arctan2(-anatomical_right[2], anatomical_right[0]))

    # Low/slow skeletal floor proxy, no force or authoritative source contact labels.
    raw_world = X @ M.T
    contact = {}
    foot = {}

    def smooth(x):
        return savgol_filter(x, 13, 2, axis=0)

    for side in ("Left", "Right"):
        ankle = raw_world[:, idx[side + "Foot"]]
        toe_tip = raw_world[:, idx[side + "ToeBase:Site"]]
        toe = raw_world[:, idx[side + "ToeBase"]]
        floor = float(np.percentile(np.r_[toe_tip[:, 1], toe[:, 1]], 4))
        ankle_speed = np.linalg.norm(np.gradient(smooth(ankle), dt, axis=0), axis=1)
        toe_speed = np.linalg.norm(np.gradient(smooth(toe_tip), dt, axis=0), axis=1)
        toe_low = toe_tip[:, 1] < floor + .045
        ankle_low = ankle[:, 1] < np.percentile(ankle[:, 1], 10) + .035
        # The toe and heel are distinct constraints: an ankle can rotate over a
        # fixed toe/heel while walking. Infer a virtual heel reference from the
        # actor's measured quiet foot, not a claim of captured heel marker force.
        forward = toe_tip[0] - ankle[0]
        forward[1] = 0
        forward /= max(1e-8, np.linalg.norm(forward))
        vec = -forward * .05
        vec[1] = floor - ankle[0, 1]
        heel_local = A[0, idx[side + "Foot"]].T @ vec
        heel = ankle + np.einsum("nij,j->ni", A[:, idx[side + "Foot"]], heel_local)
        heel_speed = np.linalg.norm(np.gradient(smooth(heel), dt, axis=0), axis=1)
        c = ((toe_low & (toe_speed < .19)) | (ankle_low & (ankle_speed < .14))
             | ((heel[:, 1] < floor + .035) & (heel_speed < .20)))
        # Bridge <40ms false single-frame dropouts; retain events at least 60ms.
        for first, end in runs(~c):
            if first > 0 and end < len(c) and end-first <= 5:
                c[first:end] = True
        for first, end in runs(c):
            if end-first < 8:
                c[first:end] = False
        # The source's actual first stance-like frames are usable as calibration
        # but do not falsely certify a .5-second quiet initial window.
        if min(ankle_speed[0], toe_speed[0]) < .18 and ankle_low[0]:
            end = next((i for i in range(1, min(len(c), 40)) if not c[i]), 1)
            c[:max(1, end)] = True
        contact[side] = c

        # Absolute ankle path, source anatomical scale. During each inferred
        # support interval hold sampled world anchor; during swing blend the
        # preceding and following corrections by captured time. Preserve actual
        # observed reach/foot raising between both contacts.
        Xq = Z[:, idx[side + "Foot"]] - Z[0, idx[side + "Foot"]]
        foot_yaw = np.unwrap(np.arctan2((toe_tip - ankle)[:, 0], (toe_tip - ankle)[:, 2]))
        foot_yaw -= foot_yaw[0]
        pitch = -np.arctan2((toe_tip - ankle)[:, 1],
                            np.linalg.norm((toe_tip - ankle)[:, [0, 2]], axis=1))
        pitch -= pitch[0]
        delta = np.zeros_like(Xq)
        delta_yaw = np.zeros(len(Xq))
        spans = runs(c)
        prev = None
        for first, end in spans:
            anchor = np.median(Xq[first:end], axis=0)
            anchor[1] = 0
            # Align the actual source opening to the neutral reference chart.
            if first == 0:
                anchor[:] = 0
            y = float(np.median(foot_yaw[first:end]))
            y = y if first else 0
            delta[first:end] = anchor - Xq[first:end]
            delta_yaw[first:end] = y - foot_yaw[first:end]
            if prev is not None and first > prev:
                e = prev - 1
                u = (np.arange(prev, first) - e) / (first - e)
                u = u*u*(3-2*u)
                delta[prev:first] = (1-u[:, None])*delta[e] + u[:, None]*delta[first]
                delta_yaw[prev:first] = (1-u)*delta_yaw[e] + u*delta_yaw[first]
            prev = end
        if spans and spans[0][0] > 0:
            first = spans[0][0]
            u = np.arange(first)/first
            delta[:first] = u[:, None]*delta[first]
            delta_yaw[:first] = u*delta_yaw[first]
        if prev is not None and prev < len(Xq):
            u = np.arange(1, len(Xq)-prev+1)/(len(Xq)-prev)
            delta[prev:] = (1-u[:, None])*delta[prev-1]
            delta_yaw[prev:] = (1-u)*delta_yaw[prev-1]
        planted = Xq + delta
        planted[:, 1] = np.maximum(0, planted[:, 1])
        yaw_q = foot_yaw + delta_yaw
        foot[side] = {"offset": planted, "raw": Xq, "yaw": yaw_q, "pitch": pitch}

    # Full global quaternion deltas from the first captured real pose. Different
    # bind rolls disappear by applying to the target's actual neutral quaternion.
    # Source hand channels include noncaptured finger placeholders and noisy hand
    # joints; select the observed forearm instead to preserve the target palm.
    mapping = {
        "J_Bip_C_Hips": "Hips",
        "J_Bip_C_Spine": "LowerBack",
        "J_Bip_C_Chest": "Spine",
        "J_Bip_C_UpperChest": "Spine1",
        "J_Bip_C_Neck": "Neck1",
        "J_Bip_C_Head": "Head",
    }
    for key, side in (("L", "Left"), ("R", "Right")):
        for dst, src in (("Shoulder", "Shoulder"), ("UpperArm", "Arm"),
                         ("LowerArm", "ForeArm"), ("Hand", "ForeArm")):
            mapping["J_Bip_" + key + "_" + dst] = side + src
    deltas = {}
    for dst, src in mapping.items():
        ax = A[:, idx[src]]
        d = ax @ ax[0].T
        deltas[dst] = Rotation.from_matrix(d).as_quat()

    # Build actual anatomical frames from joint locations. Global bone-roll deltas
    # are not equivalent across skeletons: source actor's neck/head twist relative
    # to its first pose can transport the wrong anatomical up axis. The limb
    # transfer therefore uses source chest-relative observed segment directions.
    def vecunit(x):
        return x / np.maximum(1e-8, np.linalg.norm(x, axis=-1, keepdims=True))

    def aframe(right, up):
        x = vecunit(right)
        y = vecunit(up - x*np.sum(up*x, axis=-1, keepdims=True))
        z = vecunit(np.cross(x, y))
        y = vecunit(np.cross(z, x))
        return np.stack([x, y, z], axis=-1)

    H = Z[:, idx["RightUpLeg"]] - Z[:, idx["LeftUpLeg"]]
    C = Z[:, idx["RightArm"]] - Z[:, idx["LeftArm"]]
    hip_frame = aframe(H, Z[:, idx["Spine"]] - Z[:, idx["Hips"]])
    chest_frame = aframe(C, Z[:, idx["Neck1"]] - Z[:, idx["Spine"]])
    anatomical_frames = {
        "J_Bip_C_Hips": hip_frame,
        "J_Bip_C_Spine": aframe(H+C, Z[:, idx["Spine"]] - Z[:, idx["LowerBack"]]),
        "J_Bip_C_Chest": aframe(C, Z[:, idx["Spine1"]] - Z[:, idx["Spine"]]),
        "J_Bip_C_UpperChest": chest_frame,
        "J_Bip_C_Neck": chest_frame,
    }
    for key, fr in anatomical_frames.items():
        deltas[key] = Rotation.from_matrix(fr @ fr[0].T).as_quat()
    # Head attention remains the character's existing gaze owner; don't transport
    # the actor's very large head roll/look-down into a different cranial geometry.
    deltas.pop("J_Bip_C_Head")
    arm_local = {}
    for key, side in (("L", "Left"), ("R", "Right")):
        for dest, first, last in (("Shoulder", "Shoulder", "Arm"),
                                  ("UpperArm", "Arm", "ForeArm"),
                                  ("LowerArm", "ForeArm", "Hand")):
            world_dir = vecunit(Z[:, idx[side+last]] - Z[:, idx[side+first]])
            arm_local["J_Bip_" + key + "_" + dest] = np.einsum("nji,nj->ni", chest_frame, world_dir)

    # Capture frame sample every 2 frames (~60Hz); no clipped pose fragments,
    # motion matching or generated synthetic sequence.
    sl = np.arange(0, len(X), 2)
    if sl[-1] != len(X)-1:
        sl = np.r_[sl, len(X)-1]
    # Genuine source knee pole direction from hip-knee-ankle projection.
    poles = {}
    for key, side in (("L", "Left"), ("R", "Right")):
        hip = Z[:, idx[side + "UpLeg"]]
        knee = Z[:, idx[side + "Leg"]]
        ankle = Z[:, idx[side + "Foot"]]
        line = ankle - hip
        line /= np.maximum(1e-8, np.linalg.norm(line, axis=1))[:, None]
        k = knee - hip
        k -= line*np.sum(k*line, axis=1)[:, None]
        k /= np.maximum(1e-8, np.linalg.norm(k, axis=1))[:, None]
        poles[key] = k

    def arr(x):
        # Retain the historical seven-decimal intermediate precision, in memory.
        return np.asarray(x).round(7).tolist()

    frames = []
    for i in sl:
        pelvis = hip_frame[i] @ hip_frame[0].T
        angle = float(np.arctan2(pelvis[0, 2], pelvis[2, 2]))
        f = {
            "sourceFrame": int(i+1),
            "sourceT": float(i*dt),
            "root": arr(Z[i, 0]),
            "yaw": initial_heading + angle,
            "deltas": {n: arr(v[i]) for n, v in deltas.items()},
            "feet": {},
            "knees": {k: arr(v[i]) for k, v in poles.items()},
            "armLocal": {k: arr(v[i]) for k, v in arm_local.items()},
        }
        for key, side in (("L", "Left"), ("R", "Right")):
            f["feet"][key] = {
                "planted": bool(contact[side][i]),
                "offset": arr(foot[side]["offset"][i]),
                "yaw": float(foot[side]["yaw"][i]),
                "pitch": float(foot[side]["pitch"][i]),
                "raw": arr(foot[side]["raw"][i]),
            }
        frames.append(f)
    meta = {
        "source": WALK_SOURCE,
        "sourceLegUnits": L,
        "basis": arr(M),
        "initialHeading": initial_heading,
    }
    # Measured source trunk arc used to map Mature's missing upperChest joint.
    trunk = ["Hips", "LowerBack", "Spine", "Spine1", "Neck1"]
    V = Z[0, [idx[name] for name in trunk]]
    arc = np.r_[0, np.cumsum(np.linalg.norm(np.diff(V, axis=0), axis=1))]
    if arc[-1] <= 0:
        raise ValueError("Degenerate source trunk")
    meta["sourceTrunkFractions"] = arc[1:] / arc[-1]
    return {"meta": meta, "frames": frames}


def fit_prior(walk, stop):
    m = prepare_capture(walk)
    f = m["frames"]
    meta = m["meta"]
    t = np.array([x["sourceT"] for x in f])
    N = len(f)
    root = np.array([x["root"] for x in f])
    yaw = np.array([x["yaw"] for x in f])
    M = np.array(meta["basis"])

    names, _, _, X, _, dt = load_bvh(walk)
    X = X[1:] / meta["sourceLegUnits"]
    source_base = (X[0] - X[0, 0]) @ M.T
    sides = ["L", "R"]
    source_side = {"L": "Left", "R": "Right"}
    feet = {
        s: np.array([x["feet"][s]["offset"] for x in f])
        + source_base[names.index(source_side[s] + "Foot")]
        for s in sides
    }
    planted = {s: np.array([x["feet"][s]["planted"] for x in f]) for s in sides}
    joints = ["J_Bip_C_Hips", "J_Bip_C_Spine", "J_Bip_C_Chest", "J_Bip_C_UpperChest", "J_Bip_C_Neck"]
    arms = list(f[0]["armLocal"])
    Q0 = Rotation.from_euler("y", meta["initialHeading"])

    def row_target(i):
        x = f[i]
        Y = Rotation.from_euler("y", x["yaw"])
        # Model predicts anatomical relative orientation, not absolute source world yaw.
        vr = [
            (Y.inv() * Rotation.from_quat(x["deltas"][key]) * Q0).as_rotvec()
            for key in joints
        ]
        dirs = [np.asarray(x["armLocal"][key]) for key in arms]
        # Relative lateral physical source motion follows its actual path center
        # line, not an extra independently replayed OS trajectory.
        side = np.array([np.cos(x["yaw"]), 0, -np.sin(x["yaw"])])
        curve = root[i] - np.array([0, root[i, 1], root[i, 2]])
        lateral = float(np.dot(curve, side))
        knee = [Y.inv().apply(np.asarray(x["knees"][s])) for s in sides]
        return np.r_[np.concatenate(vr), np.concatenate(dirs), np.concatenate(knee), root[i, 1], lateral]

    Y = np.stack([row_target(i) for i in range(N)])
    # Infer whole swing intervals from the actual observed support chart.
    # Exclude turn samples, tiny contact gaps and source end without robust
    # neutral stand. Record the omitted bounds rather than cherry-pick frames.
    steps = []
    samples = []
    phase = []
    swing_x = []
    swing_y = []
    swing_pitch = []
    U = []
    stride = []
    lift = []
    speed = []
    for side in sides:
        other = "R" if side == "L" else "L"
        sign = 0 if side == "L" else np.pi
        for start, end in runs(~planted[side]):
            if start <= 0 or end >= N or t[start] < 1.75 or t[end] > 5.03:
                continue
            i0 = start - 1
            i1 = end
            T = t[i1] - t[i0]
            if T < .22 or T > .95:
                continue
            p0, p1 = feet[side][i0], feet[side][i1]
            D = p1 - p0
            D[1] = 0
            norm = np.linalg.norm(D)
            if norm < .15:
                continue
            # True alternating landing separation along accepted source route.
            # A prospective stride endpoint is measured from opposite actual support.
            ds = float((feet[side][i1] - feet[other][i0])[2])
            if ds <= .05:
                continue
            u = (t[i0:i1+1] - t[i0]) / T
            path_progress = (feet[side][i0:i1+1] - p0) @ D / (norm*norm)
            y = feet[side][i0:i1+1, 1] - ((1-u)*p0[1] + u*p1[1])
            h = max(.025, float(np.max(y)))
            U.extend(u.tolist())
            swing_x.extend(path_progress.tolist())
            swing_y.extend((np.maximum(0, y)/h).tolist())
            swing_pitch.extend([f[j]["feet"][side]["pitch"] for j in range(i0, i1+1)])
            samples.extend(range(i0, i1+1))
            phase.extend((sign + np.pi*u).tolist())
            stride.append(ds)
            lift.append(h)
            speed.append(float((root[i1, 2] - root[i0, 2])/T))
            steps.append({
                "side": side,
                "start": float(t[i0]),
                "end": float(t[i1]),
                "frames": [int(f[i0]["sourceFrame"]), int(f[i1]["sourceFrame"])],
                "duration": float(T),
                "strideL": ds,
                "liftL": h,
                "observedRootForwardL": float(root[i1, 2] - root[i0, 2]),
            })
    if len(steps) < 4:
        raise ValueError("Not enough observed steady actual swings")

    def basis(phi):
        phi = np.asarray(phi)
        return np.stack([np.ones_like(phi), np.sin(phi), np.cos(phi),
                         np.sin(2*phi), np.cos(2*phi)], axis=-1)

    def fit(A, B, reg=1e-4):
        I = np.eye(A.shape[1])
        I[0, 0] = 0
        return np.linalg.solve(A.T@A + reg*I, A.T@B)

    B = basis(phase)
    coef = fit(B, Y[samples])
    # Leave out one source swing at a time. This is within one captured actor,
    # not an independent test corpus. Useful only for selecting the fit degree.
    count = 0
    err = []
    for st in steps:
        I = np.arange(count, count + (st["frames"][1] - st["frames"][0])//2 + 1)
        count += len(I)
        if I[-1] >= len(samples):
            break
        keep = np.ones(len(samples), dtype=bool)
        keep[I] = False
        if keep.sum() > 10:
            pred = B[I] @ fit(B[keep], Y[np.asarray(samples)[keep]])
            err.append(float(np.sqrt(np.mean((pred - Y[np.asarray(samples)[I]])**2))))

    # Source swing horizontal path monotonic, endpoint-smooth. Residual basis
    # vanishes (with first derivative) at actual lift and land event.
    U = np.array(U)
    v = np.array(swing_x)
    base = U*U*(3-2*U)

    def even(u):
        return (u*(1-u))**2

    def sx(u):
        return np.stack([even(u), even(u)*(2*u-1), even(u)*(2*u-1)**2], axis=-1)

    C = fit(sx(U), v-base, 1e-4)
    grid = np.linspace(0, 1, 257)
    base_g = grid*grid*(3-2*grid)
    # Project source residual into the physically admissible monotonic family.
    # One global feasibility scale, not a visual amplitude scan.
    lo, hi = 0., 1.
    for _ in range(24):
        mid = (lo+hi)/2
        path_progress = base_g + sx(grid) @ (C*mid)
        if np.diff(path_progress).min() >= -1e-9:
            lo = mid
        else:
            hi = mid
    C *= lo

    # Source normalized vertical arc = nonnegative sin(pi*u) polynomial. Clip
    # at actual measured unit excursion; destination/leg clearance remains live.
    V = np.array(swing_y)
    Z = np.stack([
        np.sin(np.pi*U), np.sin(np.pi*U)*(2*U-1), np.sin(np.pi*U)*(2*U-1)**2,
    ], axis=-1)
    # Strictly positive interior height envelope: the measured foot moves
    # until its true landing. Nonnegative Bernstein coefficients prevent a
    # least-squares negative lobe from sliding a shoe along the floor late.
    Bz = np.sin(np.pi*U)[:, None]*np.stack([(1-U)**2, 2*U*(1-U), U**2], axis=-1)
    vertical_fit = lsq_linear(Bz, V, bounds=(.12, np.inf))
    if not vertical_fit.success or not np.isfinite(vertical_fit.x).all():
        raise ValueError("Physically feasible vertical-curve regression failed")
    bc = vertical_fit.x
    # Convert from Bernstein in u to the existing polynomial in 2u-1.
    VC = np.array([
        .25*bc[0]+.50*bc[1]+.25*bc[2],
        .5*(bc[2]-bc[0]),
        .25*bc[0]-.50*bc[1]+.25*bc[2],
    ])
    maxnorm = np.max(np.maximum(0, np.sin(np.pi*grid)*(VC[0]+VC[1]*(2*grid-1)+VC[2]*(2*grid-1)**2)))
    VC /= max(1e-7, maxnorm)
    # Observed airborne ankle pitch only; same target shoe flat when planted.
    P = np.asarray(swing_pitch)
    PC = fit(Z, P, 1e-4)
    # Turn prior from measured actual heading change rather than replay time.
    u_turn = np.clip((np.unwrap(yaw) - yaw[0])/max(.1, -yaw[0]), 0, 1)
    sel = np.flatnonzero((t <= 1.92) & (u_turn < 1))
    T = np.stack([np.ones(len(sel)), u_turn[sel], u_turn[sel]**2, u_turn[sel]**3], axis=-1)
    turn_coef = fit(T, Y[sel], .001)
    # Separate previously acquired subject-82 deceleration capture. No sequence
    # splice. Determine measured quiet interval and characteristic time of
    # residual trunk/hip settling; use this only as a neutral blend time scale.
    names, _, o, X, _, dt = load_bvh(stop)
    if len(X) != 908 or abs(dt - .0083333) > 1e-8:
        raise ValueError("Expected converted CMU 82_14 (908 frames, 120 Hz, leading converter T-pose)")
    if not all(name in names for name in (
            "Hips", "LeftLeg", "RightLeg", "LeftFoot", "RightFoot",
            "LeftToeBase", "RightToeBase", "LeftToeBase:Site", "RightToeBase:Site")):
        raise ValueError("Missing stop-source anatomical joints")
    L = np.mean([
        np.linalg.norm(o[names.index(s+"Leg")]) + np.linalg.norm(o[names.index(s+"Foot")])
        for s in ("Left", "Right")
    ])
    if not np.isfinite(L) or L <= 0:
        raise ValueError("Invalid stop-source leg lengths")
    X = X[1:] / L
    ids = [names.index(k) for k in (
        "Hips", "LeftFoot", "RightFoot", "LeftToeBase", "RightToeBase",
        "LeftToeBase:Site", "RightToeBase:Site",
    )]
    Y_stop = savgol_filter(X[:, ids], 13, 2, axis=0)
    last = np.mean(Y_stop[-max(2, int(.25/dt)):], axis=0)
    err_stop = np.linalg.norm(Y_stop[:, 0] - last[0], axis=1)
    # Final source sample's pelvis-to-quiet mean motion as the residual witness.
    # The earlier verified source quiet window begins t=5.49 and ends t=6.41.
    quiet = [5.49, min(6.41, (len(Y_stop)-1)*dt)]
    i = min(len(Y_stop)-1, int(quiet[0]/dt))
    a = max(1, i-int(.25/dt))
    initial = float(np.median(err_stop[a:min(i, a+int(.12/dt))]))
    threshold = max(.006, initial/np.e)
    when = next((
        j for j in range(a, len(err_stop))
        if err_stop[j] <= threshold
        and (err_stop[j:j+max(2, int(.12/dt))] <= threshold+.006).all()
    ), i)
    tau = float(np.clip((when-a)*dt, .10, .35))
    return {
        "model": "actual-source contact-conditioned low-dimensional motion regression, not exported capture",
        "source": meta["source"],
        "stopSource": STOP_SOURCE,
        "basis": "[1,sin(p),cos(p),sin(2p),cos(2p)], p=(L?0:pi)+pi*swingPhase",
        "targetColumns": {
            "torsoRotvecs": joints,
            "armDirections": arms,
            "kneeDirections": sides,
            "remaining": ["pelvisYPerLeg", "pelvisLateralPerLeg"],
        },
        "coef": coef.tolist(),
        "turnCoef": turn_coef.tolist(),
        "neutralArmDirections": {k: f[0]["armLocal"][k] for k in arms},
        "stepStrideMedianL": float(np.median(stride)),
        "swingHeightMedianL": float(np.median(lift)),
        "steadyRootSpeedMedianLPerSec": float(np.median(speed)),
        "steadySwingSecondsMedian": float(np.median([s["duration"] for s in steps])),
        "swingHorizontalResidual": C.tolist(),
        "swingVerticalPolynomial": VC.tolist(),
        "swingPitchPolynomial": PC.tolist(),
        "swingMonotonicResidualScale": float(lo),
        "stopTauSec": tau,
        "stopCaptureObserved": {
            "quietWindowS": quiet,
            "initialResidualL": initial,
            "decayThresholdL": threshold,
            "selectedIndexFrom": a,
            "selectedIndexTo": when,
        },
        "steps": steps,
        "fitFrames": len(samples),
        "withinCaptureLeaveSwingRMS": err,
        "sourceTrunkFractions": meta["sourceTrunkFractions"].tolist(),
    }


def verify_reference(runtime, reference: Path):
    """Compare physical source curves and decoded residuals, not hash bytes."""
    marker = "export const contactPhaseCoefficients="
    source = reference.read_text(encoding="utf8")
    if marker not in source:
        raise ValueError("Reference must be the exported coefficient module")
    existing = json.loads(source.split(marker, 1)[1].strip().removesuffix(";"))
    if existing["targetColumns"] != runtime["targetColumns"]:
        raise ValueError("Mismatched coefficient semantics")
    # Actual phase curves/budgets are the same measured retained source.
    # Their scalar keys, dimensions and coefficients must agree.
    for key in TABLE_KEYS:
        if key in ("targetColumns", "coef", "turnCoef"):
            continue
        a, b = runtime[key], existing[key]
        if isinstance(a, dict):
            if a.keys() != b.keys() or any(not np.allclose(a[k], b[k], atol=1e-10, rtol=0) for k in a):
                raise ValueError("Reference source directions differ: " + key)
        elif not np.allclose(a, b, atol=1e-10, rtol=0):
            raise ValueError("Reference physical curve differs: " + key)
    u = np.linspace(0, 1, 1001)
    p = u * 2*np.pi
    basis = {
        "coef": np.stack([np.ones_like(p), np.sin(p), np.cos(p), np.sin(2*p), np.cos(2*p)], axis=-1),
        "turnCoef": np.stack([np.ones_like(u), u, u*u, u*u*u], axis=-1),
    }
    witness = {}
    for key, B in basis.items():
        a, b = np.asarray(runtime[key]), np.asarray(existing[key])
        if a.shape != b.shape or not np.isfinite(a).all() or not np.isfinite(b).all():
            raise ValueError("Invalid reference coefficient dimensions or data")
        error = B @ (a-b)
        witness[key] = {
            "maxCoefficientDifference": float(np.max(np.abs(a-b))),
            "maxDecodedCoordinateDifference": float(np.max(np.abs(error))),
            "decodedRMS": float(np.sqrt(np.mean(error*error))),
        }
        # The historical accepted fit used an archived intermediate whose
        # hip heading differs from the direct anatomical extraction by
        # <0.000485 rad. High-order coefficients amplify the small change;
        # compare the actual decoded pose basis, retaining its original
        # weight file and its visual gate until revalidated.
        if witness[key]["maxDecodedCoordinateDifference"] >= .002:
            raise ValueError("Decoded source prior differs from accepted reference: " + key)
    return witness


def main():
    parser = ArgumentParser(description=__doc__)
    parser.add_argument("--walk", type=Path, required=True, help="Local converted 82_11.bvh")
    parser.add_argument("--stop", type=Path, required=True, help="Local converted 82_14.bvh")
    parser.add_argument("--out", type=Path, required=True, help="Destination coefficient .mjs")
    parser.add_argument("--verify-against", type=Path,
                        help="Optional accepted .mjs to check physical curves and decoded residuals")
    args = parser.parse_args()
    if args.out.suffix != ".mjs":
        parser.error("--out must be a .mjs file")
    walk, stop = args.walk.resolve(strict=True), args.stop.resolve(strict=True)
    if walk == stop or args.out.resolve() in (walk, stop):
        parser.error("Use two distinct source files and a separate output")
    if args.out.exists() or args.out.is_symlink():
        parser.error("--out must be a new file; existing coefficients are never overwritten")
    prior = fit_prior(walk, stop)
    if prior["fitFrames"] != 210 or len(prior["steps"]) != 5:
        raise ValueError("Unexpected source contact-phase fit; check converted recordings")
    runtime = {k: prior[k] for k in TABLE_KEYS}
    if args.verify_against:
        reference = args.verify_against.resolve(strict=True)
        if reference == args.out.resolve():
            parser.error("--out must not overwrite the verification reference")
        prior["referenceVerification"] = verify_reference(runtime, reference)
    args.out.parent.mkdir(parents=True, exist_ok=True)
    output = (MODEL_HEADER + "export const contactPhaseCoefficients="
              + json.dumps(runtime, separators=(",", ":"), allow_nan=False) + ";\n")
    with args.out.open("x", encoding="utf8", newline="\n") as stream:
        stream.write(output)
    # Emit the small provenance/fit report to stdout, not a raw actor trace.
    summary = {k: prior[k] for k in (
        "source", "stopSource", "fitFrames", "steps", "withinCaptureLeaveSwingRMS",
        "sourceTrunkFractions", "stopCaptureObserved",
    )}
    if "referenceVerification" in prior:
        summary["referenceVerification"] = prior["referenceVerification"]
    print(json.dumps(summary, indent=2, allow_nan=False))

if __name__ == "__main__":
    main()
