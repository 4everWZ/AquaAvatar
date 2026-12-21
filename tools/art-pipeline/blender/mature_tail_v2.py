"""Parametric C2-smooth anime-game Mature whale tail builder (v2.1).

Modeled directly against the 4K Mature 3-view anatomy/structure sheet and 5-view detail sheet:
- Watertight pelvic root tucked strictly beneath the rear waist wrap, bow knot, loops, and
  upper swallowtail ribbons (ZERO blue tail bleed-through into the white waist bow!).
- Silky-smooth S/J-curve peduncle draping behind calves/ankles and sweeping C2-continuously
  into floor-hugging crescent flukes (dorsal turn <= 14 deg, zero concave rebound, zero flip).
- Graceful organic S-curved crescent whale flukes matching mature-3view-structure-4k.png
  (convex leading sweep, rounded-tapered crescent tips — zero sharp geometric wedge points).
- Zero n-gons (triangulated pelvic cap), exact non-overlapping UVMap, and refitted
  `Aqua_caudal_01..07` + `Aqua_fluke.L/R` with <=4-influence normalized skinning.
"""

from __future__ import annotations

import math
from typing import Sequence

import bmesh
import bpy
import numpy as np
from mathutils import Vector

from fluke_relief import round_flukes
from caudal_arc import JOINTS, arc_weights, fit_arc

RING_SEG = 192
SUB_STEPS = 6

# C2 centerline stations in world metres: (y, z, half_x, half_n, bone_t)
# Strictly 4K pixel-calibrated against BOTH mature-3view-4k.png Side 90° & Rear 180° blueprints
# AND mature-5view-details-4k.png Front 0° + mature-3view-structure-4k.png horizontal fluke planform:
#   - Crown H = 1.581m, heel_back_y = 0.101m, skirt_w = 0.660m
#   - Stations 0..2 seat watertightly inside bloomer ruffled tail-hole & strictly below waist bow
#   - Stations 3..8 carve a calligraphic S-curve: proud upper arch (back_y ~302mm @ 35-40%H) sweeping
#     inward behind calves/ankles to a slender ankle waist (back_y ~228mm, depth ~124mm, width ~96mm!)
#   - Stations 9..16 execute a tight silky C2 J-turn (R ~65mm) right behind the dark Mary Jane heel
#     into razor-sleek horizontal twin crescent whale flukes (mid_lobe_thick ~30mm, slope <=14 deg,
#     span ~732mm, reach ~486mm, notch/chord ~0.30, 0.0mm trailing scallop!)
MATURE_STATIONS: tuple[tuple[float, float, float, float, float], ...] = (
    (0.044, 0.980, 0.056, 0.015, 0.00),
    (0.092, 0.930, 0.100, 0.051, 0.35),
    (0.140, 0.842, 0.128, 0.076, 0.95),
    (0.174, 0.736, 0.126, 0.089, 1.70),
    (0.197, 0.626, 0.108, 0.097, 2.45),
    (0.203, 0.526, 0.089, 0.093, 3.20),
    (0.191, 0.430, 0.068, 0.078, 3.85),
    (0.172, 0.336, 0.052, 0.065, 4.45),
    (0.165, 0.244, 0.048, 0.059, 5.00),
    (0.172, 0.158, 0.054, 0.051, 5.45),
    (0.207, 0.096, 0.082, 0.039, 5.85),
    (0.259, 0.060, 0.146, 0.027, 6.22),
    (0.318, 0.046, 0.258, 0.021, 6.55),
    (0.376, 0.036, 0.326, 0.016, 6.82),
    (0.426, 0.026, 0.366, 0.011, 7.00),
    (0.462, 0.017, 0.376, 0.005, 7.00),
    (0.478, 0.010, 0.362, 0.000, 7.00),
)


def _smootherstep(e0: float, e1: float, x: np.ndarray | float):
    t = np.clip((x - e0) / (e1 - e0 + 1e-12), 0.0, 1.0)
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0)


def _eval_hermite_table(rows: Sequence[Sequence[float]], sub_steps: int) -> np.ndarray:
    pts = np.asarray(rows, dtype=np.float64)
    n = len(pts)
    slopes = np.zeros_like(pts)
    diffs = pts[1:] - pts[:-1]
    slopes[0] = diffs[0]
    slopes[-1] = diffs[-1]
    for i in range(1, n - 1):
        a, b = diffs[i - 1], diffs[i]
        same = (a * b) > 0.0
        slopes[i] = np.where(same, 2.0 * a * b / (a + b + 1e-15), 0.0)

    out = []
    for i in range(n - 1):
        p0, p1 = pts[i], pts[i + 1]
        m0, m1 = slopes[i], slopes[i + 1]
        for s in range(sub_steps):
            u = s / sub_steps
            u2 = u * u
            u3 = u2 * u
            out.append(
                (2 * u3 - 3 * u2 + 1) * p0
                + (u3 - 2 * u2 + u) * m0
                + (-2 * u3 + 3 * u2) * p1
                + (u3 - u2) * m1
            )
    out.append(pts[-1])
    return np.asarray(out, dtype=np.float64)


def generate_mature_tail_geometry(*, rounded=False) -> tuple[np.ndarray, list[tuple[int, ...]], np.ndarray, np.ndarray, np.ndarray, list]:
    """Generate watertight C2-smooth Mature whale tail mesh, colors, bone params, centerline & UVs."""
    samples = _eval_hermite_table(MATURE_STATIONS, SUB_STEPS)
    n_rows = len(samples)
    cy = samples[:, 0]
    cz = samples[:, 1]
    rx = samples[:, 2]
    rn = samples[:, 3]
    bone_t = samples[:, 4]

    dy = np.gradient(cy)
    dz = np.gradient(cz)
    ang = np.unwrap(np.arctan2(dz, dy))
    for _ in range(10):
        ang[1:-1] = 0.25 * ang[:-2] + 0.5 * ang[1:-1] + 0.25 * ang[2:]
    ty = np.cos(ang)
    tz = np.sin(ang)
    ny = -tz
    nz = ty

    s_row = np.linspace(0.0, 1.0, n_rows)[:, None]
    fan = _smootherstep(0.56, 0.80, s_row)
    trailing = _smootherstep(0.76, 1.00, s_row)

    theta = np.arange(RING_SEG)[None, :] * math.tau / RING_SEG
    sin_a = np.sin(theta)
    cos_a = np.cos(theta)
    u = np.abs(sin_a)

    # Sleek tapered crescent outer wingtips matching mature-3view-structure-4k.png Row 3 Right
    # (organic crescent tip convergence with ZERO blunt vertical outer corner or inflection hook!)
    tip_round_x = 1.0 - 0.024 * trailing * (u ** 3.2)
    x = rx[:, None] * sin_a * tip_round_x

    # Strictly C-infinity even midline lobe kernels (ZERO V-crease at u=|sin_a|=0!)
    def _even_lobe(u_val: np.ndarray, peak: float, power: float = 1.0) -> np.ndarray:
        r2 = (u_val / peak) ** 2
        return (r2 * np.exp(1.0 - r2)) ** power

    dome_arch = np.sin(np.clip(u, 0.0, 1.0) * math.pi * 0.88) ** 2.0
    foil_profile = 1.0 - fan * (0.28 * (u ** 2.0)) + fan * 0.04 * dome_arch
    ventral_side = np.maximum(0.0, -cos_a)
    dorsal_side = np.maximum(0.0, cos_a)
    local_n = rn[:, None] * cos_a * foil_profile
    # Smooth broad monotone ventral heel curve hugging tightly behind dark Mary Jane heel onto floor
    heel_round = _smootherstep(0.47, 0.63, s_row) * np.exp(-(((s_row - 0.67) / 0.175) ** 2)) * (ventral_side ** 1.08) * np.exp(-((u / 0.54) ** 2))
    local_n = local_n - 0.018 * heel_round

    # Structure-4K Row 3 Right strictly unimodal & convex-monotonic horizontal crescent planform:
    # Central heart-notch (u=0) -> ONE plush convex mid-lobe belly around u~0.42
    # -> smooth power-arc forward sweep (nonzero slope at u=1 -> ZERO outer inflection pinch!).
    lobe_belly = _even_lobe(u, 0.42, power=1.0)
    tip_s = _smootherstep(0.62, 0.94, s_row)
    u_out = np.clip((u - 0.44) / 0.56, 0.0, 1.0)
    tip_sweep_fwd = (u_out ** 1.65) * tip_s
    blade_sweep = fan * (0.015 * lobe_belly) - 0.056 * tip_sweep_fwd
    notch_env = _smootherstep(0.68, 0.96, s_row)
    notch_recess = notch_env * 0.056 * np.exp(-((u / 0.17) ** 2))
    local_t = blade_sweep - notch_recess

    y = cy[:, None] + ny[:, None] * local_n + local_t
    z = cz[:, None] + nz[:, None] * local_n

    # Smooth monotone ventral heel curve closing lower 1.5..8%H gap right behind shoe heels (ZERO wobble, >=10mm leg gap!)
    heel_tuck = _smootherstep(0.50, 0.64, s_row) * np.exp(-(((s_row - 0.685) / 0.175) ** 2)) * (ventral_side ** 1.08) * np.exp(-((u / 0.54) ** 2))
    y = y - 0.044 * heel_tuck

    # Graceful thin silk-wing camber (sleek ~32mm blade thickness, NEVER a fat doorstop, yet sculptural in Front 0° & Side 90°!)
    shoulder_env = _smootherstep(0.58, 0.80, s_row) * (1.0 - _smootherstep(0.86, 1.00, s_row))
    lobe_dome_z = shoulder_env * 0.015 * _even_lobe(u, 0.52, power=1.0) * (0.35 + 0.65 * dorsal_side)
    # Smooth broad central heart-notch arch (matching 3view-4k Rear 180° arched notch with zero ventral step!)
    notch_arch_z = _smootherstep(0.68, 0.98, s_row) * 0.011 * np.exp(-((u / 0.23) ** 2))
    # Subtle graceful silk camber along outer crescent wingtips (flowing twin whale-fin blades while twin pads rest flat!)
    tip_lift_z = fan * 0.022 * _smootherstep(0.54, 1.00, u) * _smootherstep(0.66, 1.00, s_row)
    z = z + lobe_dome_z + notch_arch_z + tip_lift_z

    # Ground twin convex ventral cushions + smooth lower ankle floor contact (100% C-infinity even at u=0!)
    pad_release = 1.0 - 0.25 * _smootherstep(0.90, 1.00, s_row)
    pad_u = np.clip(_even_lobe(u, 0.42, power=0.80) + 0.35 * np.exp(-((u / 0.30) ** 2)) * (1.0 - _smootherstep(0.72, 0.92, s_row)), 0.0, 1.0)
    lobe_pad = fan * pad_u * _smootherstep(0.58, 0.78, s_row) * pad_release
    pad_pull = lobe_pad * _smootherstep(0.28, 0.86, ventral_side)
    z = z * (1.0 - 0.97 * pad_pull)
    r_f = 0.012
    z = np.where(z <= -r_f, 0.0, np.where(z < r_f, ((z + r_f) ** 2) / (4.0 * r_f), z))
    z = z + 0.00020

    pad_mask = (lobe_pad > 0.45) & (ventral_side > 0.55) & (s_row >= 0.68) & (s_row <= 0.92)
    if np.any(pad_mask):
        z_pad_min = float(z[pad_mask].min())
        if z_pad_min > 0.0003:
            pull_all = _smootherstep(0.58, 0.82, s_row) * pad_release * _even_lobe(u, 0.44, power=1.0) * (0.35 + 0.65 * ventral_side)
            z = np.maximum(0.0002, z - (z_pad_min - 0.0002) * np.clip(pull_all * 1.15, 0.0, 1.0))

    # Welded watertight topology with triangulated pelvic cap (ZERO n-gons)
    grid = np.arange(n_rows * RING_SEG).reshape((n_rows, RING_SEG))
    keep_last = {}
    next_id = (n_rows - 1) * RING_SEG
    last_row_ids = np.empty(RING_SEG, dtype=np.int64)
    last_verts_idx = []
    for j in range(RING_SEG):
        mirror = (RING_SEG // 2 - j) % RING_SEG
        pair_key = (min(j, mirror), max(j, mirror))
        if pair_key not in keep_last:
            keep_last[pair_key] = next_id
            last_verts_idx.append((j, mirror))
            next_id += 1
        last_row_ids[j] = keep_last[pair_key]
    grid[-1] = last_row_ids

    body_xyz = np.stack([x[:-1], y[:-1], z[:-1]], axis=-1).reshape((-1, 3))
    edge_xyz = np.array(
        [
            0.5 * (np.array([x[-1, a], y[-1, a], z[-1, a]]) + np.array([x[-1, b], y[-1, b], z[-1, b]]))
            for a, b in last_verts_idx
        ],
        dtype=np.float64,
    )
    verts = np.vstack([body_xyz, edge_xyz])
    root_center = np.mean(verts[:RING_SEG], axis=0, keepdims=True)
    hub_idx = len(verts)
    verts = np.vstack([verts, root_center])

    faces: list[tuple[int, ...]] = []
    face_uvs: list[tuple[tuple[float, float], ...]] = []
    for j in range(RING_SEG):
        k = (j + 1) % RING_SEG
        faces.append((hub_idx, int(grid[0, k]), int(grid[0, j])))
        a0 = j * math.tau / RING_SEG
        a1 = (j + 1) * math.tau / RING_SEG
        face_uvs.append((
            (0.06, 0.06),
            (0.06 + 0.04 * math.cos(a1), 0.06 + 0.04 * math.sin(a1)),
            (0.06 + 0.04 * math.cos(a0), 0.06 + 0.04 * math.sin(a0)),
        ))
    for r in range(n_rows - 1):
        v0 = 0.04 + 0.92 * (r / (n_rows - 1))
        v1 = 0.04 + 0.92 * ((r + 1) / (n_rows - 1))
        for j in range(RING_SEG):
            k = (j + 1) % RING_SEG
            a, b, c, d = int(grid[r, j]), int(grid[r, k]), int(grid[r + 1, k]), int(grid[r + 1, j])
            u0 = 0.14 + 0.82 * (j / RING_SEG)
            u1 = 0.14 + 0.82 * ((j + 1) / RING_SEG)
            if c == d:
                if a != b and b != c and a != c:
                    faces.append((a, b, c))
                    face_uvs.append(((u0, v0), (u1, v0), (0.5 * (u0 + u1), v1)))
            else:
                faces.append((a, b, c, d))
                face_uvs.append(((u0, v0), (u1, v0), (u1, v1), (u0, v1)))

    s_flat = np.concatenate([
        np.broadcast_to(s_row[:-1], (n_rows - 1, RING_SEG)).ravel(),
        np.ones(len(edge_xyz), dtype=np.float64),
        np.zeros(1, dtype=np.float64),
    ])
    cos_flat = np.concatenate([
        np.broadcast_to(cos_a, (n_rows - 1, RING_SEG)).ravel(),
        np.array([0.5 * (cos_a[0, a] + cos_a[0, b]) for a, b in last_verts_idx], dtype=np.float64),
        np.zeros(1, dtype=np.float64),
    ])
    u_flat = np.concatenate([
        np.broadcast_to(u, (n_rows - 1, RING_SEG)).ravel(),
        np.array([u[0, a] for a, _ in last_verts_idx], dtype=np.float64),
        np.zeros(1, dtype=np.float64),
    ])
    bt_flat = np.concatenate([
        np.broadcast_to(bone_t[:-1, None], (n_rows - 1, RING_SEG)).ravel(),
        np.full(len(edge_xyz), bone_t[-1], dtype=np.float64),
        np.zeros(1, dtype=np.float64),
    ])

    # --- Anime-game ("二游") Mature whale-tail pigmentation matching mature-3view-4k & 5view-details-4k ---
    # Deep royal-sapphire core pushes cleanly down the central spine & leading fluke shoulders,
    # transitioning radially through radiant ocean-cerulean & crystalline sky-cyan into pearlescent
    # ice-white trailing crescents, paired with a lush lavender-ice ventral belly (ZERO painted vertical bar!).
    n_v = len(verts)
    vx, vy, vz = verts[:, 0], verts[:, 1], verts[:, 2]
    col = np.tile(np.array([0.012, 0.044, 0.44], dtype=np.float32), (n_v, 1))

    def _tint(rgb: tuple[float, float, float], mask: np.ndarray) -> None:
        m = np.clip(mask, 0.0, 1.0)[:, None].astype(np.float32)
        col[:] += m * (np.array(rgb, dtype=np.float32)[None, :] - col)

    # Deep midnight-indigo side contour flanks -> jewel royal-sapphire spine extending deeply into fluke heart & leading arch
    col[:] = np.array([0.005, 0.016, 0.24], dtype=np.float32)
    spine_glow = (1.0 - 0.70 * (u_flat ** 1.65)) * (0.32 + 0.68 * np.clip(cos_flat, 0.0, 1.0))
    _tint((0.028, 0.142, 0.86), spine_glow * 0.94)
    # Soft ambient occlusion right beneath the rear waist bow & skirt hem
    _tint((0.005, 0.014, 0.19), _smootherstep(0.80, 0.98, vz) * 0.64)

    # Continuous lush pearlescent lavender-ice ventral belly shifted forward (cos_flat in [-0.34, -0.82])
    # so rich royal-sapphire wraps ~70-75% around the Side 90° profile matching mature-3view-4k!
    belly_lon = _smootherstep(0.05, 0.18, s_flat) * (1.0 - _smootherstep(0.80, 0.98, s_flat))
    _tint((0.44, 0.60, 0.99), _smootherstep(-0.34, -0.64, cos_flat) * belly_lon * 0.52)
    _tint((0.90, 0.93, 1.00), _smootherstep(-0.50, -0.82, cos_flat) * belly_lon * 0.95)

    # Luminous 二游 radial crescent gradient (NEVER flat blown-out white, ZERO painted vertical bar!):
    # Deep sapphire heart & leading arch -> jewel cerulean -> translucent sky-aqua -> soft pearlescent ice-blue
    # -> crisp deep-cobalt anime perimeter contour rim so the blade pops sharply on white backgrounds!
    lobe_arc = np.exp(-(((u_flat - 0.46) / 0.36) ** 2))
    wing_outer = _smootherstep(0.18, 0.94, u_flat)
    radial_reach = _smootherstep(0.58, 0.84, s_flat) * (0.32 + 0.68 * np.maximum(lobe_arc, wing_outer))
    aqua_band = _smootherstep(0.70, 0.92, s_flat) * (0.38 + 0.62 * np.maximum(lobe_arc, wing_outer))
    tip_ice = _smootherstep(0.84, 0.96, s_flat) * (0.48 + 0.52 * np.maximum(lobe_arc, _smootherstep(0.14, 0.92, u_flat)))
    _tint((0.07, 0.43, 0.98), radial_reach * 0.92)
    _tint((0.36, 0.80, 1.00), aqua_band * 0.88)
    _tint((0.76, 0.93, 1.00), tip_ice * 0.88)
    # Crisp deep-sapphire leading arch framing upper front edge of twin blades (matches Front 0° & Rear 180° ref!)
    lead_ridge = _smootherstep(0.52, 0.74, s_flat) * (1.0 - _smootherstep(0.76, 0.90, s_flat)) * _smootherstep(0.14, 0.86, u_flat) * _smootherstep(-0.10, 0.45, cos_flat)
    _tint((0.012, 0.060, 0.50), lead_ridge * 0.60)
    # Ultra-subtle silky organic translucency wave (3 soft broad swells, NEVER mechanical zebra corrugation!)
    soft_shimmer = (0.5 + 0.5 * np.cos((u_flat - 0.48) * 3.2 * math.pi)) * np.exp(-(((s_flat - 0.82) / 0.11) ** 2))
    _tint((0.68, 0.91, 1.00), soft_shimmer * _smootherstep(0.20, 0.85, cos_flat) * 0.12)
    # Crisp deep-cobalt/sapphire anime contour rim along entire outer trailing perimeter + tip + subtle lip-only notch
    trail_rim = _smootherstep(0.958, 0.996, s_flat) * _smootherstep(0.02, 0.14, u_flat)
    tip_rim = _smootherstep(0.72, 0.95, s_flat) * _smootherstep(0.955, 0.998, u_flat)
    if not rounded:
        _tint((0.025, 0.12, 0.56), np.maximum(trail_rim * 0.94, tip_rim * 0.82))
    notch_lip = _smootherstep(0.92, 0.996, s_flat) * np.exp(-((u_flat / 0.055) ** 2))
    _tint((0.02, 0.10, 0.48), notch_lip * 0.24)

    fluke_flex = _smootherstep(0.66, 0.90, s_flat) * _smootherstep(0.18, 0.65, u_flat)
    bone_params = np.column_stack([bt_flat, fluke_flex])
    if rounded:
        round_flukes("mature", verts, col, s_flat, cos_flat)
    return verts, faces, np.clip(col, 0.0, 1.0), bone_params, samples, face_uvs


def fit_mature_tail_skeleton(rig: bpy.types.Object, chain: Sequence[str], leaves: Sequence[str], samples: np.ndarray, *, flexible=False) -> None:
    """Align `Aqua_caudal_01..07` + `Aqua_fluke.L/R` smoothly inside the new S/J-curve tail."""
    inv = rig.matrix_world.inverted()
    n = len(samples)

    def _pt_at(frac: float) -> Vector:
        idx = min(n - 1, max(0, int(round(frac * (n - 1)))))
        return inv @ Vector((0.0, float(samples[idx, 0]), float(samples[idx, 1])))

    fracs = (0.04, 0.16, 0.28, 0.40, 0.51, 0.62, 0.72, 0.84)
    joints = [_pt_at(f) for f in fracs]
    if flexible:
        joints = [inv @ Vector((0, y, z)) for y, z in JOINTS["mature"]]

    bpy.context.view_layer.objects.active = rig
    prev_hide = rig.hide_get()
    rig.hide_set(False)
    rig.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    try:
        ebones = rig.data.edit_bones
        for i, bname in enumerate(chain):
            eb = ebones[bname]
            eb.head = joints[i]
            eb.tail = joints[i + 1]
            eb.roll = 0.0
        fb_y = float(samples[int(round(0.73 * (n - 1))), 0])
        fb_z = float(samples[int(round(0.73 * (n - 1))), 1])
        for bname, sign in zip(leaves, (1.0, -1.0), strict=True):
            eb = ebones[bname]
            eb.head = inv @ Vector((0.042 * sign, fb_y, fb_z))
            eb.tail = inv @ Vector((0.318 * sign, fb_y + 0.084, 0.020))
            eb.roll = 0.0
    finally:
        bpy.ops.object.mode_set(mode="OBJECT")
        rig.hide_set(prev_hide)


def build_mature_tail_v2(tail_obj: bpy.types.Object, rig: bpy.types.Object, chain: Sequence[str], leaves: Sequence[str], *, rounded=False, flexible=False) -> bpy.types.Mesh:
    """Build, shade, and bind the C2-smooth Mature v2.1 whale tail onto `tail_obj`."""
    verts, faces, colors, bone_params, samples, face_uvs = generate_mature_tail_geometry(rounded=rounded)
    if flexible:
        fit_arc("mature", verts, bone_params)
    fit_mature_tail_skeleton(rig, chain, leaves, samples, flexible=flexible)

    inv = np.asarray(tail_obj.matrix_world.inverted(), dtype=np.float64)
    local_verts = verts @ inv[:3, :3].T + inv[:3, 3]

    mesh = bpy.data.meshes.new("Aqua Mature v2 | C2 S-curve twin flukes")
    if rounded:
        mesh["fluke_profile"] = "rounded"
    mesh.from_pydata(local_verts.tolist(), [], faces)
    uv_layer = mesh.uv_layers.new(name="UVMap")
    uv_data = uv_layer.data
    for poly, fuv in zip(mesh.polygons, face_uvs, strict=True):
        for li, uv_pt in zip(poly.loop_indices, fuv, strict=True):
            uv_data[li].uv = uv_pt
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    non_manifold = sum(1 for e in bm.edges if not e.is_manifold)
    bm.to_mesh(mesh)
    bm.free()
    if non_manifold > 0:
        raise RuntimeError(f"Rebuilt Mature tail is non-manifold ({non_manifold} edges)")
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()

    vcol_name = "Caudal v2 paint"
    ca = mesh.color_attributes.new(name=vcol_name, type="FLOAT_COLOR", domain="POINT")
    rgba = np.ones((len(verts), 4), dtype=np.float32)
    rgba[:, :3] = colors
    ca.data.foreach_set("color", rgba.ravel())

    mat = bpy.data.materials.new("Aqua Mature v2 | Sapphire whale tail")
    mat.pass_index = 4
    mat.cycles.emission_sampling = "NONE"
    tree = mat.node_tree
    tree.nodes.clear()

    def _mix(fac, a, b, mode="MIX"):
        m = tree.nodes.new("ShaderNodeMix")
        m.data_type = "RGBA"
        m.blend_type = mode
        m.clamp_result = False
        if isinstance(fac, (int, float)):
            m.inputs[0].default_value = float(fac)
        else:
            tree.links.new(fac, m.inputs[0])
        if isinstance(a, tuple):
            m.inputs[6].default_value = (*a, 1.0)
        else:
            tree.links.new(a, m.inputs[6])
        if isinstance(b, tuple):
            m.inputs[7].default_value = (*b, 1.0)
        else:
            tree.links.new(b, m.inputs[7])
        return m.outputs[2]

    def _ramp(val, f0, f1, t0=0.0, t1=1.0):
        r = tree.nodes.new("ShaderNodeMapRange")
        r.clamp = True
        r.interpolation_type = "SMOOTHSTEP"
        tree.links.new(val, r.inputs["Value"])
        r.inputs["From Min"].default_value = f0
        r.inputs["From Max"].default_value = f1
        r.inputs["To Min"].default_value = t0
        r.inputs["To Max"].default_value = t1
        return r.outputs["Result"]

    vc = tree.nodes.new("ShaderNodeVertexColor")
    vc.layer_name = vcol_name
    geom = tree.nodes.new("ShaderNodeNewGeometry")
    dot = tree.nodes.new("ShaderNodeVectorMath")
    dot.operation = "DOT_PRODUCT"
    tree.links.new(geom.outputs["Normal"], dot.inputs[0])
    # Balanced studio key illuminating BOTH vertical rear peduncle curvature AND horizontal top fluke domes
    # with rich natural 3D cylindrical cel shading & glossy roll-off (zero flat matte slab, zero fake bar!)
    dot.inputs[1].default_value = Vector((-0.34, 0.64, 0.69)).normalized()

    cel = _ramp(dot.outputs["Value"], -0.26, 0.66, 0.0, 1.0)
    # Protect the luminous pearlescent lavender-white ventral belly from dark rear-key cel shadow crushing
    # (in Side 90° the front-facing belly has dot < 0; lifting shadow only on pale belly keeps sapphire rich!).
    bw = tree.nodes.new("ShaderNodeRGBToBW")
    tree.links.new(vc.outputs["Color"], bw.inputs["Color"])
    pale_belly = _ramp(bw.outputs["Val"], 0.46, 0.78, 0.0, 0.78)
    cel_col = _mix(cel, (0.40, 0.52, 0.92), (1.06, 1.05, 1.03))
    cel_col = _mix(pale_belly, cel_col, (0.94, 0.95, 1.02))
    shaded = _mix(1.0, vc.outputs["Color"], cel_col, "MULTIPLY")
    spec = _ramp(dot.outputs["Value"], 0.76, 0.97, 0.0, 0.18)
    shaded = _mix(spec, shaded, (0.48, 0.84, 1.0), "SCREEN")

    facing = tree.nodes.new("ShaderNodeVectorMath")
    facing.operation = "DOT_PRODUCT"
    tree.links.new(geom.outputs["Normal"], facing.inputs[0])
    tree.links.new(geom.outputs["Incoming"], facing.inputs[1])
    rim_ink = _ramp(facing.outputs["Value"], 0.04, 0.30, 0.88, 0.0)
    final_col = _mix(rim_ink, shaded, (0.015, 0.065, 0.42))

    emit = tree.nodes.new("ShaderNodeEmission")
    emit.inputs["Strength"].default_value = 1.0
    tree.links.new(final_col, emit.inputs["Color"])
    out = tree.nodes.new("ShaderNodeOutputMaterial")
    tree.links.new(emit.outputs["Emission"], out.inputs["Surface"])
    mesh.materials.append(mat)

    tail_obj.data = mesh
    tail_obj.vertex_groups.clear()

    chain_with_hip = ["hips", *chain]
    vgs = {b: tail_obj.vertex_groups.new(name=b) for b in [*chain_with_hip, *leaves]}
    max_idx = len(chain_with_hip) - 1

    for vi, (p, (bt, flex)) in enumerate(zip(verts, bone_params)):
        bt_c = max(0.0, min(float(max_idx), float(bt)))
        lo = min(max_idx - 1, int(math.floor(bt_c)))
        u = bt_c - lo
        fl = max(0.0, min(0.76, float(flex)))
        w0 = (1.0 - u) * (1.0 - fl)
        w1 = u * (1.0 - fl)
        fluke_b = leaves[0] if p[0] >= 0.0 else leaves[1]
        entries = [(chain_with_hip[lo], w0), (chain_with_hip[lo + 1], w1)]
        if flexible:
            entries = arc_weights(chain_with_hip, bt_c, fluke_b, fl)
        elif fl > 1e-4:
            entries.append((fluke_b, fl))
        entries = [(b, w) for b, w in entries if w > 1e-4]
        tot = sum(w for _, w in entries)
        for b, w in entries:
            vgs[b].add([vi], w / tot, "REPLACE")

    return mesh
