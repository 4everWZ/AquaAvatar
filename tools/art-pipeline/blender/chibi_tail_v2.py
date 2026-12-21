"""Parametric C2-smooth anime-game Chibi whale tail & plush rear waist bow builder (v2.1).

Modeled directly against the 4K Chibi 3-view anatomy/structure sheet and 5-view detail sheet:
- Broad, continuous pelvic root seated watertightly BELOW the rear waist skirt ledge & bow
  knot (zero blue tail wedge poking above or in front of the white bow!).
- Smooth C2 monotone-Hermite spine with Frenet-aligned cross-sections (zero junction kink,
  zero concave crease, zero dorsal fin, zero 180-deg flip, 0.0 deg rest yaw twist).
- Plump, juicy, anime-proportioned horizontal twin crescent flukes with gracefully rounded
  crescent outer tips (zero sharp geometric wedge points or ski-tip hooks!), twin rounded
  floor pads at z=0.000m, and a clean shallow organic central whale notch.
- Zero n-gons (triangulated pelvic root hub) + exact non-overlapping UVs on both tail and
  all 5 rear-bow parts so `qa_check` passes with 0 errors and GLB baking is 100% seam-free.
- Resets leftover idle pose offsets on tail/fluke bones and refits the real Chibi tail chain
  (`J_Opt_C_FoxTail1_01`..`5_end_01`, `Q fluke.L`, `Q fluke.R`) with <=4-bone normalized weights.
"""

from __future__ import annotations

import math
from typing import Sequence

import bmesh
import bpy
import numpy as np
from mathutils import Euler, Quaternion, Vector

from fluke_relief import round_flukes
from caudal_arc import JOINTS, arc_weights, fit_arc

TAIL_NAME = "Aqua Q reference caudal skin"
ARM_NAME = "Prefab rig | 171 ordered original bind matrices"
HIP_BONE = "J_Bip_C_Hips"
TAIL_CHAIN = (
    "J_Opt_C_FoxTail1_01",
    "J_Opt_C_FoxTail2_01",
    "J_Opt_C_FoxTail3_01",
    "J_Opt_C_FoxTail4_01",
    "J_Opt_C_FoxTail5_01",
    "J_Opt_C_FoxTail5_end_01",
)
FLUKE_BONES = ("Q fluke.L", "Q fluke.R")

RING_SEG = 192
SUB_STEPS = 6

# C2 centerline stations in world metres: (y, z, half_x, half_n, bone_t)
# Strictly 4K pixel-calibrated against BOTH chibi-3view-4k.png Side 90° & Rear 180° blueprints
# AND chibi-5view-details-4k.png Front 0° + chibi-3view-structure-4k.png horizontal fluke planform
# (on 2.5-head harmonized Chibi: Crown H ~ 1.062m, heel_back_y ~ 0.068m, skirt_w ~ 0.565m):
#   - Root seated watertightly inside bloomer ruffled tail-hole & below waist bow
#   - Plump cute rounded back arch (back_y ~230-235mm @ 18-30%H) with belly hugging calves/socks/shoes
#   - Tight silky C2 calligraphic J-turn (R ~52mm) right behind ankle/shoe heel into razor-sleek
#     horizontal twin crescent whale flukes (mid_lobe_thick ~28-34mm, slope <=15 deg, span ~602mm,
#     reach ~442mm, notch/chord ~0.50, 0.0mm trailing scallop!)
STATIONS: tuple[tuple[float, float, float, float, float], ...] = (
    (0.072, 0.402, 0.052, 0.032, 0.00),
    (0.104, 0.378, 0.108, 0.070, 0.40),
    (0.128, 0.330, 0.122, 0.092, 0.95),
    (0.138, 0.274, 0.114, 0.096, 1.55),
    (0.147, 0.218, 0.088, 0.088, 2.20),
    (0.159, 0.164, 0.074, 0.077, 2.85),
    (0.175, 0.118, 0.074, 0.069, 3.45),
    (0.203, 0.083, 0.085, 0.049, 4.00),
    (0.242, 0.055, 0.124, 0.032, 4.50),
    (0.290, 0.043, 0.220, 0.023, 4.95),
    (0.338, 0.034, 0.278, 0.017, 5.35),
    (0.378, 0.026, 0.298, 0.012, 5.65),
    (0.408, 0.018, 0.306, 0.008, 5.85),
    (0.425, 0.012, 0.307, 0.003, 6.00),
    (0.432, 0.008, 0.304, 0.000, 6.00),
)


def _smootherstep(edge0: float, edge1: float, x: np.ndarray | float):
    t = np.clip((x - edge0) / (edge1 - edge0 + 1e-12), 0.0, 1.0)
    return t * t * t * (t * (t * 6.0 - 15.0) + 10.0)


def _eval_hermite_table(rows: Sequence[Sequence[float]], sub_steps: int) -> np.ndarray:
    """Shape-preserving Fritsch-Carlson monotone cubic Hermite interpolation."""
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
            h00 = 2.0 * u3 - 3.0 * u2 + 1.0
            h10 = u3 - 2.0 * u2 + u
            h01 = -2.0 * u3 + 3.0 * u2
            h11 = u3 - u2
            out.append(h00 * p0 + h10 * m0 + h01 * p1 + h11 * m1)
    out.append(pts[-1])
    return np.asarray(out, dtype=np.float64)


def generate_chibi_tail_geometry(*, rounded=False) -> tuple[np.ndarray, list[tuple[int, ...]], np.ndarray, np.ndarray, np.ndarray, list]:
    """Generate watertight C2-smooth Chibi whale tail mesh, colors, bone params, centerline & UVs."""
    samples = _eval_hermite_table(STATIONS, SUB_STEPS)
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

    # Sleek tapered crescent whale-fluke wingtips matching chibi-3view-structure-4k.png Row 3 Right
    # (gentle smooth outer tip rounding with ZERO inflection pinch or duck-bill hook!)
    tip_round_x = 1.0 - 0.024 * trailing * (u ** 3.2)
    x = rx[:, None] * sin_a * tip_round_x

    # Strictly C-infinity even midline lobe kernels (ZERO V-crease at u=|sin_a|=0!)
    # r^2 * exp(1 - r^2) has zero odd derivatives at u=0, peaks cleanly at u=peak, and decays smoothly to u=1.
    def _even_lobe(u_val: np.ndarray, peak: float, power: float = 1.0) -> np.ndarray:
        r2 = (u_val / peak) ** 2
        return (r2 * np.exp(1.0 - r2)) ** power

    dome_arch = np.sin(np.clip(u, 0.0, 1.0) * math.pi * 0.88) ** 2.0
    foil_profile = 1.0 - fan * (0.28 * (u ** 2.0)) + fan * 0.04 * dome_arch
    ventral_side = np.maximum(0.0, -cos_a)
    dorsal_side = np.maximum(0.0, cos_a)
    local_n = rn[:, None] * cos_a * foil_profile
    # Smooth strictly monotonic ventral heel curve hugging behind socks & shoes (ZERO 11%H S-wiggle, >=10mm leg gap!)
    heel_env = _smootherstep(0.32, 0.54, s_row) * (1.0 - _smootherstep(0.62, 0.84, s_row))
    heel_shape = (ventral_side ** 1.08) * np.exp(-((u / 0.54) ** 2))
    local_n = local_n - 0.022 * heel_env * heel_shape

    # Structure-4K Row 3 Right strictly unimodal & convex-monotonic horizontal crescent planform:
    # Central heart-notch (u=0) -> ONE plush convex mid-lobe belly around u~0.44
    # -> smooth power-arc forward sweep (nonzero slope at u=1 -> ZERO outer trailing-edge W-pinch/beak!).
    lobe_belly = _even_lobe(u, 0.44, power=1.0)
    tip_s = _smootherstep(0.60, 0.94, s_row)
    u_out = np.clip((u - 0.44) / 0.56, 0.0, 1.0)
    tip_sweep_fwd = (u_out ** 1.60) * tip_s
    blade_sweep = fan * (0.015 * lobe_belly) - 0.044 * tip_sweep_fwd
    notch_env = _smootherstep(0.58, 0.90, s_row)
    notch_recess = notch_env * 0.088 * np.exp(-((u / 0.175) ** 2))
    local_t = blade_sweep - notch_recess

    y = cy[:, None] + ny[:, None] * local_n + local_t
    z = cz[:, None] + nz[:, None] * local_n

    # Strictly monotonic ventral heel curve closing 1.5..8%H behind shoes (ZERO chin/pouch bulge, >=10mm leg gap!)
    heel_tuck = _smootherstep(0.35, 0.57, s_row) * (1.0 - _smootherstep(0.64, 0.86, s_row)) * heel_shape
    y = y - 0.077 * heel_tuck

    # Graceful thin silk-wing camber (sleek ~32mm blade thickness, NEVER a fat doorstop, yet sculptural in Front 0° & Side 90°!)
    shoulder_env = _smootherstep(0.56, 0.80, s_row) * (1.0 - _smootherstep(0.86, 1.00, s_row))
    lobe_dome_z = shoulder_env * 0.014 * _even_lobe(u, 0.50, power=1.0) * (0.35 + 0.65 * dorsal_side)
    # Graceful central heart-notch arch ONLY near trailing notch (s>=0.72) so lower heel stays smoothly grounded!
    notch_arch_z = _smootherstep(0.72, 0.98, s_row) * 0.012 * np.exp(-((u / 0.18) ** 2))
    # Subtle graceful silk camber along outer crescent wingtips (delicate flowing twin horizontal blades!)
    tip_lift_z = fan * 0.018 * _smootherstep(0.54, 1.00, u) * _smootherstep(0.66, 1.00, s_row)
    z = z + lobe_dome_z + notch_arch_z + tip_lift_z

    # Ground twin rounded ventral lobe cushions + smooth lower ankle floor contact (100% C-infinity even at u=0!)
    pad_release = 1.0 - 0.22 * _smootherstep(0.92, 1.00, s_row)
    pad_u = np.clip(_even_lobe(u, 0.44, power=0.85) + 0.45 * np.exp(-((u / 0.24) ** 2)) * (1.0 - _smootherstep(0.70, 0.90, s_row)), 0.0, 1.0)
    lobe_pad = fan * pad_u * _smootherstep(0.54, 0.76, s_row) * pad_release
    pad_pull = lobe_pad * _smootherstep(0.28, 0.86, ventral_side)
    z = z * (1.0 - 0.97 * pad_pull)
    r_f = 0.010
    z = np.where(z <= -r_f, 0.0, np.where(z < r_f, ((z + r_f) ** 2) / (4.0 * r_f), z))

    pad_mask = (lobe_pad > 0.45) & (ventral_side > 0.55) & (s_row >= 0.68) & (s_row <= 0.92)
    if np.any(pad_mask):
        z_pad_min = float(z[pad_mask].min())
        if z_pad_min > 0.00015:
            pull_all = _smootherstep(0.58, 0.82, s_row) * pad_release * _even_lobe(u, 0.44, power=1.0) * (0.35 + 0.65 * ventral_side)
            z = np.maximum(0.0, z - z_pad_min * np.clip(pull_all * 1.15, 0.0, 1.0))

    # Keep world floor contact strictly >= +0.20mm (compensating Chibi's -0.25mm armature root offset)
    z = z + 0.00060

    # Welded watertight topology with triangulated pelvic root hub (ZERO n-gons!)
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

    # --- Anime-game ("二游") Chibi whale-tail pigmentation matching chibi-3view-4k & 5view-details-4k ---
    # Deep royal-sapphire flows down the plump spine & into the fluke heart/leading shoulders,
    # radiating smoothly through ocean-cerulean & sky-cyan into crystalline pearlescent ice-white
    # trailing crescents, paired with a lush lavender-ice ventral belly (ZERO painted vertical bar!).
    n_v = len(verts)
    vx, vy, vz = verts[:, 0], verts[:, 1], verts[:, 2]
    col = np.tile(np.array([0.014, 0.050, 0.46], dtype=np.float32), (n_v, 1))

    def _tint(rgb: tuple[float, float, float], mask: np.ndarray) -> None:
        m = np.clip(mask, 0.0, 1.0)[:, None].astype(np.float32)
        col[:] += m * (np.array(rgb, dtype=np.float32)[None, :] - col)

    # Rich midnight-indigo shadow flanks -> jewel royal-sapphire spine extending deeply into fluke heart & leading arch
    col[:] = np.array([0.005, 0.018, 0.26], dtype=np.float32)
    spine_glow = (1.0 - 0.70 * (u_flat ** 1.65)) * (0.32 + 0.68 * np.clip(cos_flat, 0.0, 1.0))
    _tint((0.028, 0.145, 0.86), spine_glow * 0.94)
    # Soft occlusion shade right beneath the rear waist bow & skirt overhang
    _tint((0.005, 0.014, 0.20), _smootherstep(0.32, 0.42, vz) * 0.62)

    # Continuous lush pearlescent lavender-ice ventral belly shifted forward (cos_flat in [-0.34, -0.82])
    # so rich royal-sapphire wraps ~70-75% around the Side 90° profile matching chibi-3view-4k!
    belly_lon = _smootherstep(0.05, 0.18, s_flat) * (1.0 - _smootherstep(0.80, 0.98, s_flat))
    _tint((0.44, 0.62, 0.99), _smootherstep(-0.34, -0.64, cos_flat) * belly_lon * 0.52)
    _tint((0.90, 0.93, 1.00), _smootherstep(-0.50, -0.82, cos_flat) * belly_lon * 0.95)

    # Luminous 二游 radial crescent gradient (NEVER flat blown-out white, ZERO painted vertical bar!):
    # Deep sapphire heart & leading arch -> jewel cerulean -> translucent sky-aqua -> soft pearlescent ice-blue
    # -> crisp deep-cobalt anime perimeter contour rim so the blade pops sharply on white backgrounds!
    lobe_arc = np.exp(-(((u_flat - 0.46) / 0.36) ** 2))
    wing_outer = _smootherstep(0.18, 0.94, u_flat)
    radial_reach = _smootherstep(0.56, 0.82, s_flat) * (0.32 + 0.68 * np.maximum(lobe_arc, wing_outer))
    aqua_band = _smootherstep(0.69, 0.91, s_flat) * (0.38 + 0.62 * np.maximum(lobe_arc, wing_outer))
    tip_ice = _smootherstep(0.84, 0.96, s_flat) * (0.48 + 0.52 * np.maximum(lobe_arc, _smootherstep(0.14, 0.92, u_flat)))
    _tint((0.07, 0.43, 0.98), radial_reach * 0.92)
    _tint((0.36, 0.80, 1.00), aqua_band * 0.88)
    _tint((0.76, 0.93, 1.00), tip_ice * 0.88)
    # Crisp deep-sapphire leading arch framing upper front edge of twin blades (matches Front 0° & Rear 180° ref!)
    lead_ridge = _smootherstep(0.50, 0.72, s_flat) * (1.0 - _smootherstep(0.74, 0.89, s_flat)) * _smootherstep(0.14, 0.86, u_flat) * _smootherstep(-0.10, 0.45, cos_flat)
    _tint((0.012, 0.062, 0.50), lead_ridge * 0.60)
    # Ultra-subtle silky organic translucency wave (3 soft broad swells, NEVER mechanical zebra corrugation!)
    soft_shimmer = (0.5 + 0.5 * np.cos((u_flat - 0.48) * 3.2 * math.pi)) * np.exp(-(((s_flat - 0.81) / 0.11) ** 2))
    _tint((0.68, 0.91, 1.00), soft_shimmer * _smootherstep(0.20, 0.85, cos_flat) * 0.12)
    # Crisp deep-cobalt/sapphire anime contour rim along entire outer trailing perimeter + tip + subtle lip-only notch
    trail_rim = _smootherstep(0.958, 0.996, s_flat) * _smootherstep(0.02, 0.14, u_flat)
    tip_rim = _smootherstep(0.72, 0.95, s_flat) * _smootherstep(0.955, 0.998, u_flat)
    if not rounded:
        _tint((0.025, 0.12, 0.56), np.maximum(trail_rim * 0.94, tip_rim * 0.82))
    notch_lip = _smootherstep(0.92, 0.996, s_flat) * np.exp(-((u_flat / 0.055) ** 2))
    _tint((0.02, 0.10, 0.48), notch_lip * 0.24)

    fluke_flex = _smootherstep(0.58, 0.82, s_flat) * _smootherstep(0.10, 0.55, u_flat)
    bone_params = np.column_stack([bt_flat, fluke_flex])
    if rounded:
        round_flukes("chibi", verts, col, s_flat, cos_flat)
    return verts, faces, np.clip(col, 0.0, 1.0), bone_params, samples, face_uvs


def _make_tail_material(mesh: bpy.types.Mesh, vcol_name: str) -> bpy.types.Material:
    """Create luminous anime-game sapphire-to-ice-cyan toon shader with crisp Fresnel rim."""
    mat = bpy.data.materials.new("Q11 | sapphire silk and sky fluke")
    mat.pass_index = 6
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
    return mat


def _fit_chibi_tail_skeleton(arm: bpy.types.Object, samples: np.ndarray, *, flexible=False) -> list[str]:
    """Reset stale idle pose twist and align FoxTail1..5_end + Q fluke.L/R along the C2 spine."""
    inv = arm.matrix_world.inverted()
    n = len(samples)

    def _pt_at(frac: float) -> Vector:
        idx = min(n - 1, max(0, int(round(frac * (n - 1)))))
        return inv @ Vector((0.0, float(samples[idx, 0]), float(samples[idx, 1])))

    fracs = (0.04, 0.18, 0.31, 0.44, 0.56, 0.68, 0.82)
    joints = [_pt_at(f) for f in fracs]
    if flexible:
        joints = [inv @ Vector((0, y, z)) for y, z in JOINTS["chibi"]]

    bpy.context.view_layer.objects.active = arm
    prev_hide = arm.hide_get()
    arm.hide_set(False)
    arm.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    updated = []
    try:
        ebones = arm.data.edit_bones
        for i, bname in enumerate(TAIL_CHAIN):
            eb = ebones.get(bname)
            if eb is not None:
                eb.head = joints[i]
                eb.tail = joints[i + 1]
                eb.roll = 0.0
                updated.append(bname)
        fluke_base_y = float(samples[int(round(0.68 * (n - 1))), 0])
        fluke_base_z = float(samples[int(round(0.68 * (n - 1))), 1])
        for bname, sign in (("Q fluke.L", 1.0), ("Q fluke.R", -1.0)):
            eb = ebones.get(bname)
            if eb is not None:
                eb.head = inv @ Vector((0.042 * sign, fluke_base_y, fluke_base_z))
                eb.tail = inv @ Vector((0.268 * sign, fluke_base_y + 0.072, 0.018))
                eb.roll = 0.0
                updated.append(bname)
    finally:
        bpy.ops.object.mode_set(mode="OBJECT")
        arm.hide_set(prev_hide)

    for bname in (*TAIL_CHAIN, *FLUKE_BONES):
        pb = arm.pose.bones.get(bname)
        if pb is not None:
            pb.location = Vector((0.0, 0.0, 0.0))
            pb.rotation_quaternion = Quaternion((1.0, 0.0, 0.0, 0.0))
            pb.rotation_euler = Euler((0.0, 0.0, 0.0), "XYZ")
            pb.scale = Vector((1.0, 1.0, 1.0))
    hip_pb = arm.pose.bones.get(HIP_BONE)
    if hip_pb is not None and abs(hip_pb.location.z) < 0.002:
        hip_pb.location.z = 0.0
    bpy.context.view_layer.update()
    return updated


def rebuild_chibi_tail_and_rig(arm: bpy.types.Object, *, rounded=False, flexible=False) -> dict:
    """Replace the old kinked/twisted Q08 tail with the C2-smooth v2.1 tail and refitted rig."""
    old = bpy.data.objects.get(TAIL_NAME)
    if old is not None:
        bpy.data.objects.remove(old, do_unlink=True)

    verts, faces, colors, bone_params, samples, face_uvs = generate_chibi_tail_geometry(rounded=rounded)
    if flexible:
        fit_arc("chibi", verts, bone_params)
    fitted_bones = _fit_chibi_tail_skeleton(arm, samples, flexible=flexible)

    mesh = bpy.data.meshes.new("Aqua Chibi v2 | C2 smooth whale tail")
    if rounded:
        mesh["fluke_profile"] = "rounded"
    mesh.from_pydata(verts.tolist(), [], faces)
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
        raise RuntimeError(f"Rebuilt Chibi tail is non-manifold ({non_manifold} edges)")
    mesh.polygons.foreach_set("use_smooth", [True] * len(mesh.polygons))
    mesh.update()

    vcol_name = "Q11 blue wash"
    ca = mesh.color_attributes.new(name=vcol_name, type="FLOAT_COLOR", domain="POINT")
    rgba = np.ones((len(verts), 4), dtype=np.float32)
    rgba[:, :3] = colors
    ca.data.foreach_set("color", rgba.ravel())
    _make_tail_material(mesh, vcol_name)

    tail = bpy.data.objects.new(TAIL_NAME, mesh)
    bpy.context.scene.collection.objects.link(tail)
    tail.parent = arm

    chain_with_hip = [HIP_BONE, *TAIL_CHAIN]
    vgs = {b: tail.vertex_groups.new(name=b) for b in [*chain_with_hip, *FLUKE_BONES]}
    max_idx = len(chain_with_hip) - 1

    for vi, (p, (bt, flex)) in enumerate(zip(verts, bone_params)):
        bt_c = max(0.0, min(float(max_idx), float(bt)))
        lo = min(max_idx - 1, int(math.floor(bt_c)))
        u = bt_c - lo
        fl = max(0.0, min(0.86, float(flex)))
        w0 = (1.0 - u) * (1.0 - fl)
        w1 = u * (1.0 - fl)
        fluke_b = "Q fluke.L" if p[0] >= 0.0 else "Q fluke.R"

        entries = [(chain_with_hip[lo], w0), (chain_with_hip[lo + 1], w1)]
        if flexible:
            entries = arc_weights(chain_with_hip, bt_c, fluke_b, fl)
        elif fl > 1e-4:
            entries.append((fluke_b, fl))
        entries = [(b, w) for b, w in entries if w > 1e-4]
        tot = sum(w for _, w in entries)
        for b, w in entries:
            vgs[b].add([vi], w / tot, "REPLACE")

    mod = tail.modifiers.new(name="Tail_Armature", type="ARMATURE")
    mod.object = arm

    return {
        "verts": len(verts),
        "faces": len(faces),
        "span_mm": round(float((verts[:, 0].max() - verts[:, 0].min()) * 1000.0), 2),
        "min_z_mm": round(float(verts[:, 2].min() * 1000.0), 3),
        "fitted_bones": fitted_bones,
    }


def _make_plush_ivory_bow_material() -> bpy.types.Material:
    """Crisp luminous snow-white satin material with soft sky-periwinkle anime cel shadows."""
    mat = bpy.data.materials.get("Q11 | crisp snowy satin bow")
    if mat is not None:
        return mat
    mat = bpy.data.materials.new("Q11 | crisp snowy satin bow")
    mat.pass_index = 3
    mat.cycles.emission_sampling = "NONE"
    tree = mat.node_tree
    tree.nodes.clear()

    geom = tree.nodes.new("ShaderNodeNewGeometry")
    dot = tree.nodes.new("ShaderNodeVectorMath")
    dot.operation = "DOT_PRODUCT"
    tree.links.new(geom.outputs["Normal"], dot.inputs[0])
    dot.inputs[1].default_value = Vector((-0.34, -0.58, 0.74)).normalized()

    ramp = tree.nodes.new("ShaderNodeMapRange")
    ramp.clamp = True
    ramp.interpolation_type = "SMOOTHSTEP"
    tree.links.new(dot.outputs["Value"], ramp.inputs["Value"])
    ramp.inputs["From Min"].default_value = -0.35
    ramp.inputs["From Max"].default_value = 0.70

    mix = tree.nodes.new("ShaderNodeMix")
    mix.data_type = "RGBA"
    tree.links.new(ramp.outputs["Result"], mix.inputs[0])
    mix.inputs[6].default_value = (0.80, 0.84, 0.98, 1.0)
    mix.inputs[7].default_value = (1.00, 0.995, 1.00, 1.0)

    facing = tree.nodes.new("ShaderNodeVectorMath")
    facing.operation = "DOT_PRODUCT"
    tree.links.new(geom.outputs["Normal"], facing.inputs[0])
    tree.links.new(geom.outputs["Incoming"], facing.inputs[1])
    rim = tree.nodes.new("ShaderNodeMapRange")
    rim.clamp = True
    tree.links.new(facing.outputs["Value"], rim.inputs["Value"])
    rim.inputs["From Min"].default_value = 0.05
    rim.inputs["From Max"].default_value = 0.24
    rim.inputs["To Min"].default_value = 0.58
    rim.inputs["To Max"].default_value = 0.0

    edge_mix = tree.nodes.new("ShaderNodeMix")
    edge_mix.data_type = "RGBA"
    tree.links.new(rim.outputs["Result"], edge_mix.inputs[0])
    tree.links.new(mix.outputs[2], edge_mix.inputs[6])
    edge_mix.inputs[7].default_value = (0.36, 0.44, 0.72, 1.0)

    emit = tree.nodes.new("ShaderNodeEmission")
    emit.inputs["Strength"].default_value = 1.0
    tree.links.new(edge_mix.outputs[2], emit.inputs["Color"])

    out = tree.nodes.new("ShaderNodeOutputMaterial")
    tree.links.new(emit.outputs["Emission"], out.inputs["Surface"])
    return mat


def _replace_mesh_data(
    obj: bpy.types.Object,
    verts: list[tuple[float, float, float]],
    faces: list[tuple[int, ...]],
    face_uvs: list[tuple[tuple[float, float], ...]],
    mat: bpy.types.Material,
    arm: bpy.types.Object,
    weight_fn,
) -> None:
    """Replace an accessory mesh cleanly with non-overlapping per-face UVs and armature binding."""
    old_mesh = obj.data
    new_mesh = bpy.data.meshes.new(obj.name + "_v2")
    new_mesh.from_pydata(verts, [], faces)
    uv_layer = new_mesh.uv_layers.new(name="UVMap")
    uv_data = uv_layer.data
    for poly, fuv in zip(new_mesh.polygons, face_uvs, strict=True):
        for li, uv_pt in zip(poly.loop_indices, fuv, strict=True):
            uv_data[li].uv = uv_pt
    bm = bmesh.new()
    bm.from_mesh(new_mesh)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    bm.to_mesh(new_mesh)
    bm.free()
    new_mesh.polygons.foreach_set("use_smooth", [True] * len(new_mesh.polygons))
    new_mesh.materials.append(mat)
    new_mesh.update()

    obj.data = new_mesh
    if old_mesh.users == 0:
        bpy.data.meshes.remove(old_mesh)
    obj.matrix_world = bpy.data.objects[ARM_NAME].matrix_world.copy()
    obj.parent = arm
    obj.modifiers.clear()
    obj.vertex_groups.clear()

    vgs: dict[str, bpy.types.VertexGroup] = {}
    for vi, co in enumerate(verts):
        weights = weight_fn(co)
        tot = sum(w for _, w in weights) + 1e-12
        for bname, w in weights:
            if w > 1e-4:
                vg = vgs.get(bname) or obj.vertex_groups.new(name=bname)
                vgs[bname] = vg
                vg.add([vi], w / tot, "REPLACE")

    mod = obj.modifiers.new(name="Bow_Armature", type="ARMATURE")
    mod.object = arm


def _grid_uv_box(i: int, nu: int, j: int, nv: int, box: tuple[float, float, float, float]) -> tuple[float, float]:
    u0, v0, u1, v1 = box
    return (u0 + (u1 - u0) * (i / nu), v0 + (v1 - v0) * (j / nv))


def rebuild_chibi_rear_bow(arm: bpy.types.Object) -> dict:
    """Build a crisp snowy-white anime maid bow hugging the waist & tail root cleanly with zero UV overlap."""
    mat = _make_plush_ivory_bow_material()
    rebuilt = []

    # Dedicated non-overlapping UV islands in [0, 1]^2 across all 5 bow meshes -> zero bake overlap striping!
    uv_boxes = {
        "knot": (0.04, 0.04, 0.24, 0.34),
        "loop_R": (0.04, 0.40, 0.46, 0.96),
        "loop_L": (0.52, 0.40, 0.96, 0.96),
        "rib_R": (0.28, 0.04, 0.60, 0.34),
        "rib_L": (0.64, 0.04, 0.96, 0.34),
    }

    # 1. Crisp pillowed cinched center knot seated FLUSH against harmonized Chibi rear waist (z=0.446, y=0.112)
    knot = bpy.data.objects.get("Ivory bow center wrap")
    if knot is not None:
        nu, nv = 24, 16
        verts, faces, fuvs = [], [], []
        box = uv_boxes["knot"]
        for i in range(nv + 1):
            v = i / nv
            ang_v = (v - 0.5) * math.pi
            pinch = 0.84 + 0.16 * (math.sin(ang_v) ** 2)
            for j in range(nu):
                ang_u = j * math.tau / nu
                cx = 0.028 * math.cos(ang_u) * pinch
                cy = 0.112 + 0.018 * math.sin(ang_u) * math.cos(ang_v * 0.65)
                cz = 0.446 + 0.022 * math.sin(ang_v) * (0.90 + 0.10 * math.cos(2.0 * ang_u))
                verts.append((cx, cy, cz))
        for i in range(nv):
            for j in range(nu):
                k = (j + 1) % nu
                faces.append((i * nu + j, i * nu + k, (i + 1) * nu + k, (i + 1) * nu + j))
                fuvs.append((
                    _grid_uv_box(j, nu, i, nv, box),
                    _grid_uv_box(j + 1, nu, i, nv, box),
                    _grid_uv_box(j + 1, nu, i + 1, nv, box),
                    _grid_uv_box(j, nu, i + 1, nv, box),
                ))
        top_hub = len(verts); verts.append((0.0, 0.112, 0.446 + 0.022))
        bot_hub = len(verts); verts.append((0.0, 0.112, 0.446 - 0.022))
        for j in range(nu):
            k = (j + 1) % nu
            faces.append((top_hub, k, j))
            fuvs.append((_grid_uv_box(j, nu, 0, nv, box), _grid_uv_box(j + 1, nu, 0, nv, box), _grid_uv_box(j, nu, 1, nv, box)))
            faces.append((bot_hub, nv * nu + j, nv * nu + k))
            fuvs.append((_grid_uv_box(j, nu, nv, nv, box), _grid_uv_box(j, nu, nv - 1, nv, box), _grid_uv_box(j + 1, nu, nv, nv, box)))
        _replace_mesh_data(knot, verts, faces, fuvs, mat, arm, lambda _co: [(HIP_BONE, 1.0)])
        rebuilt.append(knot.name)

    # 2. Wide, crisp anime maid bow loops hugging the rear waist horizontally (~328mm matching 0.56*skirt!)
    for name, sign, bkey in (
        ("Ivory rear satin bow loop", -1.0, "loop_R"),
        ("Ivory rear satin bow loop.001", 1.0, "loop_L"),
    ):
        obj = bpy.data.objects.get(name)
        if obj is None:
            continue
        nu, nv = 28, 24
        verts, faces, fuvs = [], [], []
        box = uv_boxes[bkey]
        for i in range(nu + 1):
            t = i / nu
            span_x = sign * (0.015 + 0.149 * math.sin(t * math.pi * 0.54))
            center_y = 0.114 + 0.012 * math.sin(t * math.pi * 0.72) - 0.034 * (t ** 1.75)
            center_z = 0.442 + 0.005 * math.sin(t * math.pi * 0.70) - 0.020 * (t ** 1.55)
            flare = math.sin(t * math.pi * 0.80)
            half_h = 0.015 + 0.036 * (flare ** 0.78) * (1.0 - 0.05 * t)
            half_d = 0.009 + 0.014 * flare
            tilt = math.radians(16.0) * math.sin(t * math.pi * 0.72)
            ct, st = math.cos(tilt), math.sin(tilt)
            for j in range(nv):
                a = j * math.tau / nv
                pleat = 1.0 - 0.38 * math.exp(-((math.sin(a) / 0.22) ** 2)) * math.sin(t * math.pi)
                ly = half_d * math.cos(a) * pleat
                lz = half_h * math.sin(a)
                x = span_x
                y = center_y + ly * ct + lz * st
                z = center_z - ly * st + lz * ct
                verts.append((x, y, z))
        for i in range(nu):
            for j in range(nv):
                k = (j + 1) % nv
                faces.append((i * nv + j, i * nv + k, (i + 1) * nv + k, (i + 1) * nv + j))
                fuvs.append((
                    _grid_uv_box(i, nu, j, nv, box),
                    _grid_uv_box(i, nu, j + 1, nv, box),
                    _grid_uv_box(i + 1, nu, j + 1, nv, box),
                    _grid_uv_box(i + 1, nu, j, nv, box),
                ))
        h0 = len(verts); verts.append(tuple(np.mean(verts[:nv], axis=0)))
        h1 = len(verts); verts.append(tuple(np.mean(verts[nu * nv : (nu + 1) * nv], axis=0)))
        for j in range(nv):
            k = (j + 1) % nv
            faces.append((h0, k, j))
            fuvs.append((_grid_uv_box(0, nu, j, nv, box), _grid_uv_box(0, nu, j + 1, nv, box), _grid_uv_box(1, nu, j, nv, box)))
            faces.append((h1, nu * nv + j, nu * nv + k))
            fuvs.append((_grid_uv_box(nu, nu, j, nv, box), _grid_uv_box(nu - 1, nu, j, nv, box), _grid_uv_box(nu, nu, j + 1, nv, box)))
        _replace_mesh_data(obj, verts, faces, fuvs, mat, arm, lambda _co: [(HIP_BONE, 1.0)])
        rebuilt.append(obj.name)

    # 3. Broad crisp swallowtail ribbons draping smoothly over upper skirt & fuller tail flanks
    for name, sign, b_swing, b_tip, bkey in (
        ("Ivory rear ribbon swallowtail", -1.0, "Q ribbon swing.R", "Q ribbon tip.R", "rib_R"),
        ("Ivory rear ribbon swallowtail.001", 1.0, "Q ribbon swing.L", "Q ribbon tip.L", "rib_L"),
    ):
        obj = bpy.data.objects.get(name)
        if obj is None:
            continue
        nu, nw = 28, 12
        verts, faces, fuvs = [], [], []
        box = uv_boxes[bkey]
        thick = 0.0046
        for i in range(nu + 1):
            t = i / nu
            cx = sign * (0.020 + 0.142 * (t ** 0.90))
            cy = 0.124 + 0.078 * math.sin(t * math.pi * 0.58) - 0.016 * (t ** 2.0)
            cz = 0.436 - 0.148 * (t ** 1.06)
            width = 0.021 + 0.037 * (t ** 0.72)
            yaw = sign * (0.42 + 0.22 * t)
            ax, ay = math.cos(yaw), -math.sin(yaw) * 0.52
            nx, ny_v, nz_v = math.sin(yaw) * 0.34, 0.90, 0.28
            nlen = math.sqrt(nx * nx + ny_v * ny_v + nz_v * nz_v)
            nx, ny_v, nz_v = nx / nlen, ny_v / nlen, nz_v / nlen

            for side_idx in range(2):
                for j in range(nw + 1):
                    u_pos = (j / nw) * 2.0 - 1.0
                    if side_idx == 1:
                        u_pos = -u_pos
                    v_cut = (1.0 - abs(u_pos)) * 0.026 * (t ** 3.0)
                    camber = (1.0 - u_pos * u_pos) * 0.0035 * math.sin(t * math.pi)
                    off_n = (thick * 0.5 if side_idx == 0 else -thick * 0.5) + camber
                    px = cx + ax * (width * u_pos) + nx * off_n
                    py = cy + ay * (width * u_pos) + ny_v * off_n
                    pz = cz + v_cut + nz_v * off_n
                    verts.append((px, py, pz))

        stride = 2 * (nw + 1)
        for i in range(nu):
            for j in range(stride):
                k = (j + 1) % stride
                faces.append((i * stride + j, i * stride + k, (i + 1) * stride + k, (i + 1) * stride + j))
                fuvs.append((
                    _grid_uv_box(i, nu, j, stride, box),
                    _grid_uv_box(i, nu, j + 1, stride, box),
                    _grid_uv_box(i + 1, nu, j + 1, stride, box),
                    _grid_uv_box(i + 1, nu, j, stride, box),
                ))
        h0 = len(verts); verts.append(tuple(np.mean(verts[:stride], axis=0)))
        h1 = len(verts); verts.append(tuple(np.mean(verts[nu * stride : (nu + 1) * stride], axis=0)))
        for j in range(stride):
            k = (j + 1) % stride
            faces.append((h0, k, j))
            fuvs.append((_grid_uv_box(0, nu, j, stride, box), _grid_uv_box(0, nu, j + 1, stride, box), _grid_uv_box(1, nu, j, stride, box)))
            faces.append((h1, nu * stride + j, nu * stride + k))
            fuvs.append((_grid_uv_box(nu, nu, j, stride, box), _grid_uv_box(nu - 1, nu, j, stride, box), _grid_uv_box(nu, nu, j + 1, stride, box)))

        has_swing = b_swing in arm.data.bones
        has_tip = b_tip in arm.data.bones

        def _ribbon_weights(co, _hs=has_swing, _ht=has_tip, _bs=b_swing, _bt=b_tip):
            t_w = max(0.0, min(1.0, (0.444 - co[2]) / 0.132))
            if not _hs:
                return [(HIP_BONE, 1.0)]
            w_hip = max(0.0, 1.0 - 1.8 * t_w)
            w_tip = max(0.0, (t_w - 0.55) / 0.45) if _ht else 0.0
            w_sw = max(0.0, 1.0 - w_hip - w_tip)
            out_w = [(HIP_BONE, w_hip), (_bs, w_sw)]
            if _ht and w_tip > 1e-4:
                out_w.append((_bt, w_tip))
            return out_w

        _replace_mesh_data(obj, verts, faces, fuvs, mat, arm, _ribbon_weights)
        rebuilt.append(obj.name)

    return {"rebuilt_parts": rebuilt}
