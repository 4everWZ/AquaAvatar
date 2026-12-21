"""Pure-Python geometric & curvature metrics for Aqua whale-tail alignment gates.

Works identically inside Blender 5.x and in standalone `uv` unit tests with zero
third-party dependencies. Coordinates are world meters: +Z up, +Y posterior, +/-X lateral.
"""

from __future__ import annotations

import math
from typing import Iterable, Sequence

Point3 = tuple[float, float, float]
Tri = tuple[int, int, int]

FORM_THRESHOLDS = {
    "chibi": {
        "max_dorsal_turn_deg": 18.0,
        "target_dorsal_turn_deg": 14.0,
        "max_ventral_turn_deg": 20.0,
        "max_dorsal_curvature_jump_deg": 11.0,
        "max_dorsal_rebound_mm": 4.0,
        "max_span_asymmetry": 0.05,
        "max_fluke_yaw_deg": 4.5,
        "min_z_mm": -1.5,
        "max_min_z_mm": 5.0,
        "min_notch_mm": 8.0,
        "min_tip_z_mm": 2.0,
        "max_tip_z_mm": 48.0,
        # 4K 3view-4k Side/Rear & 5view Front calibrated thresholds (Chibi: H~1.06m, heel~68mm, skirt_w~565mm)
        "min_span_mm": 565.0,
        "max_span_mm": 645.0,
        "ankle_z_band_m": (0.14, 0.21),
        "min_ankle_ventral_y_mm": 48.0,
        "max_ankle_ventral_y_mm": 108.0,
        "min_ankle_dorsal_y_mm": 195.0,
        "max_ankle_dorsal_y_mm": 272.0,
        "min_max_posterior_y_mm": 405.0,
        "max_max_posterior_y_mm": 475.0,
        "peduncle_mid_z_band_m": (0.22, 0.32),
        "min_peduncle_mid_width_mm": 205.0,
        "max_peduncle_mid_width_mm": 268.0,
        "min_peduncle_mid_depth_mm": 168.0,
        "max_peduncle_mid_depth_mm": 225.0,
        "min_peduncle_mid_aspect": 1.02,
        "min_ankle_waist_width_mm": 130.0,
        "max_ankle_waist_width_mm": 192.0,
        "min_mid_lobe_thickness_mm": 18.0,
        "max_mid_lobe_thickness_mm": 44.0,
        "min_fluke_dorsal_mid_z_mm": 26.0,
        "max_fluke_dorsal_mid_z_mm": 76.0,
        "max_fluke_dorsal_slope_deg": 17.5,
        "min_ankle_dorsal_tuck_mm": None,
        "min_fluke_chord_over_span": 0.22,
        "max_fluke_chord_over_span": 0.365,
        "min_fluke_notch_over_chord": 0.28,
        "max_fluke_notch_over_chord": 0.60,
        "max_trailing_edge_rebound_mm": 3.5,
        "min_grounded_pad_mm2": 150.0,
        "junction_z_max": 0.28,
        "fluke_z_max": 0.15,
        "arc_step_m": 0.012,
        "midline_band_m": 0.040,
    },
    "mature": {
        "max_dorsal_turn_deg": 18.0,
        "target_dorsal_turn_deg": 14.0,
        "max_ventral_turn_deg": 20.0,
        "max_dorsal_curvature_jump_deg": 11.0,
        "max_dorsal_rebound_mm": 4.0,
        "max_span_asymmetry": 0.05,
        "max_fluke_yaw_deg": 4.5,
        "min_z_mm": -1.5,
        "max_min_z_mm": 5.0,
        "min_notch_mm": 12.0,
        "min_tip_z_mm": 2.0,
        "max_tip_z_mm": 55.0,
        # 4K 3view-4k Side/Rear & 5view Front calibrated thresholds (Mature: H=1.581m, heel=101mm, skirt_w=660mm)
        # Strictly follows 3view-4k Side S-curve depth & slender ankle neck (~126mm) + sleek horizontal flukes.
        "min_span_mm": 690.0,
        "max_span_mm": 775.0,
        "ankle_z_band_m": (0.20, 0.30),
        "min_ankle_ventral_y_mm": 86.0,
        "max_ankle_ventral_y_mm": 145.0,
        "min_ankle_dorsal_y_mm": 205.0,
        "max_ankle_dorsal_y_mm": 275.0,
        "min_max_posterior_y_mm": 452.0,
        "max_max_posterior_y_mm": 515.0,
        "peduncle_mid_z_band_m": (0.46, 0.62),
        "min_peduncle_mid_width_mm": 155.0,
        "max_peduncle_mid_width_mm": 230.0,
        "min_peduncle_mid_depth_mm": 165.0,
        "max_peduncle_mid_depth_mm": 222.0,
        "min_peduncle_mid_aspect": 0.85,
        "min_ankle_waist_width_mm": 80.0,
        "max_ankle_waist_width_mm": 128.0,
        "min_mid_lobe_thickness_mm": 20.0,
        "max_mid_lobe_thickness_mm": 46.0,
        "min_fluke_dorsal_mid_z_mm": 30.0,
        "max_fluke_dorsal_mid_z_mm": 84.0,
        "max_fluke_dorsal_slope_deg": 17.5,
        "min_ankle_dorsal_tuck_mm": 40.0,
        "min_fluke_chord_over_span": 0.22,
        "max_fluke_chord_over_span": 0.365,
        "min_fluke_notch_over_chord": 0.20,
        "max_fluke_notch_over_chord": 0.40,
        "max_trailing_edge_rebound_mm": 3.5,
        "min_grounded_pad_mm2": 400.0,
        "junction_z_max": 0.34,
        "fluke_z_max": 0.19,
        "arc_step_m": 0.015,
        "midline_band_m": 0.045,
    },
}


def _resample_polyline_2d(pts: Sequence[tuple[float, float]], step: float) -> list[tuple[float, float]]:
    if len(pts) < 2:
        return list(pts)
    cum = [0.0]
    for (x0, y0), (x1, y1) in zip(pts, pts[1:]):
        cum.append(cum[-1] + math.hypot(x1 - x0, y1 - y0))
    total = cum[-1]
    if total < step * 2.0:
        return list(pts)
    n_seg = max(2, int(round(total / step)))
    out: list[tuple[float, float]] = [pts[0]]
    j = 0
    for k in range(1, n_seg):
        target = total * k / n_seg
        while j + 1 < len(cum) - 1 and cum[j + 1] < target:
            j += 1
        seg_len = cum[j + 1] - cum[j]
        t = (target - cum[j]) / seg_len if seg_len > 1e-12 else 0.0
        x = pts[j][0] + (pts[j + 1][0] - pts[j][0]) * t
        y = pts[j][1] + (pts[j + 1][1] - pts[j][1]) * t
        out.append((x, y))
    out.append(pts[-1])
    return out


def _turn_and_curvature_jump_deg(
    pts: Sequence[tuple[float, float]],
) -> tuple[float, tuple[float, float] | None, float]:
    if len(pts) < 3:
        return 0.0, None, 0.0
    signed_turns: list[float] = []
    worst = 0.0
    worst_pt: tuple[float, float] | None = None
    for i in range(1, len(pts) - 1):
        v1x, v1y = pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]
        v2x, v2y = pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]
        n1, n2 = math.hypot(v1x, v1y), math.hypot(v2x, v2y)
        if n1 < 1e-9 or n2 < 1e-9:
            continue
        dot = v1x * v2x + v1y * v2y
        cross = v1x * v2y - v1y * v2x
        signed = math.degrees(math.atan2(cross, dot))
        signed_turns.append(signed)
        ang = abs(signed)
        if ang > worst:
            worst = ang
            worst_pt = pts[i]
    max_jump = 0.0
    for a0, a1 in zip(signed_turns, signed_turns[1:]):
        max_jump = max(max_jump, abs(a1 - a0))
    return worst, worst_pt, max_jump


def _fluke_dorsal_slope_deg(
    verts: Sequence[Point3],
    y_lo_m: float,
    y_hi_m: float,
    z_cap_m: float,
) -> float:
    """Linear-fit slope angle (degrees) of Side 90° dorsal contour over the horizontal fluke blade."""
    if y_hi_m <= y_lo_m + 0.02:
        return 0.0
    n_bins = 16
    span = y_hi_m - y_lo_m
    bins: list[float | None] = [None] * n_bins
    for _, y, z in verts:
        if y_lo_m <= y <= y_hi_m and z <= z_cap_m:
            bi = min(n_bins - 1, max(0, int((y - y_lo_m) / span * n_bins)))
            cur = bins[bi]
            if cur is None or z > cur:
                bins[bi] = z
    pts = [(y_lo_m + (i + 0.5) * (span / n_bins), z) for i, z in enumerate(bins) if z is not None]
    if len(pts) < 3:
        above_cap = any(y_lo_m <= y <= y_hi_m and z > z_cap_m for _, y, z in verts)
        return 90.0 if above_cap else 0.0
    mean_y = sum(p[0] for p in pts) / len(pts)
    mean_z = sum(p[1] for p in pts) / len(pts)
    var_y = sum((p[0] - mean_y) ** 2 for p in pts)
    if var_y < 1e-10:
        return 0.0
    cov = sum((p[0] - mean_y) * (p[1] - mean_z) for p in pts)
    return round(abs(math.degrees(math.atan(cov / var_y))), 2)


def _smooth_curve_1d(values: Sequence[float], passes: int = 1) -> list[float]:
    arr = list(values)
    for _ in range(passes):
        if len(arr) < 3:
            break
        nxt = [arr[0]]
        for i in range(1, len(arr) - 1):
            nxt.append(0.25 * arr[i - 1] + 0.5 * arr[i] + 0.25 * arr[i + 1])
        nxt.append(arr[-1])
        arr = nxt
    return arr


def _extract_sagittal_profiles(
    dorsal_pts: Sequence[Point3],
    ventral_pts: Sequence[Point3],
    junction_z_max: float,
    arc_step_m: float,
    midline_band_m: float,
) -> dict:
    """Extract arc-length-ordered (y, z) dorsal & ventral contours along the J-curve transition.

    Uses polar rays from an exterior upper-posterior pivot so steep vertical-dropping anime
    whale tails (and S-curves) remain strictly monotonic without collapsing z(y) vertical bins.
    """
    d_low = [p for p in dorsal_pts if p[2] <= junction_z_max]
    v_low = [p for p in ventral_pts if p[2] <= junction_z_max]
    if len(d_low) < 12 or len(v_low) < 12:
        return {
            "sagittal_profile_valid": False,
            "dorsal_junction_max_turn_deg": 0.0,
            "ventral_junction_max_turn_deg": 0.0,
            "dorsal_curvature_jump_deg": 0.0,
            "dorsal_rebound_mm": 0.0,
            "silhouette_rebound_mm": 0.0,
            "dorsal_kink_yz_mm": None,
            "ventral_kink_yz_mm": None,
        }

    all_yz = [(p[1], p[2]) for p in d_low] + [(p[1], p[2]) for p in v_low]
    y_max_all = max(y for y, _ in all_yz)
    z_max_all = max(z for _, z in all_yz)
    pivot_y = y_max_all + 0.18
    pivot_z = z_max_all + 0.18

    def _polar_envelope(pts: Sequence[Point3], *, pick_nearest: bool) -> list[tuple[float, float]]:
        samples = []
        for _, y, z in pts:
            dy = y - pivot_y
            dz = z - pivot_z
            ang = math.atan2(dz, dy)
            dist = math.hypot(dy, dz)
            samples.append((ang, dist, y, z))
        a_min = min(s[0] for s in samples)
        a_max = max(s[0] for s in samples)
        span_a = max(1e-6, a_max - a_min)
        n_bins = max(24, min(56, int(round(span_a / 0.022))))
        bins: list[list[tuple[float, float, float]]] = [[] for _ in range(n_bins)]
        for ang, dist, y, z in samples:
            bi = min(n_bins - 1, max(0, int((ang - a_min) / span_a * n_bins)))
            bins[bi].append((dist, y, z))
        curve: list[tuple[float, float]] = []
        for bucket in bins:
            if not bucket:
                continue
            chosen = min(bucket, key=lambda t: t[0]) if pick_nearest else max(bucket, key=lambda t: t[0])
            curve.append((chosen[1], chosen[2]))
        # Trim the artificial top clip edge (within 35 mm of junction_z_max) so the slice boundary
        # never mimics a geometric kink or rebound bump.
        if len(curve) >= 10:
            z_clip = junction_z_max - 0.035
            first_ok = next((i for i, (_, z) in enumerate(curve) if z <= z_clip), 0)
            if first_ok < len(curve) - 6:
                curve = curve[first_ok:]
        # Enforce clean outer silhouette against single-bin lateral mesh-sampling gaps (3-pt median).
        if len(curve) >= 5:
            cleaned = [curve[0]]
            for i in range(1, len(curve) - 1):
                my = sorted((curve[i - 1][0], curve[i][0], curve[i + 1][0]))[1]
                mz = sorted((curve[i - 1][1], curve[i][1], curve[i + 1][1]))[1]
                cleaned.append((my, mz))
            cleaned.append(curve[-1])
            curve = cleaned
        return curve

    sil_top = _polar_envelope(d_low, pick_nearest=True)
    mid_d_low = [p for p in d_low if abs(p[0]) <= midline_band_m]
    mid_top = _polar_envelope(mid_d_low if len(mid_d_low) >= 12 else d_low, pick_nearest=True)
    sil_bot = _polar_envelope(v_low, pick_nearest=False)

    # Measure concave rebound (valley followed by bump-up) on the dorsal curve moving root -> tip.
    # Ignore the last 14% of arc length (and 24% on wide silhouette where swept tips arch slightly).
    def _rebound_mm(curve: list[tuple[float, float]], cutoff_frac: float = 0.86) -> float:
        if len(curve) < 4:
            return 0.0
        n_cut = max(3, int(round(len(curve) * cutoff_frac)))
        zs = [p[1] for p in curve[:n_cut]]
        best = 0.0
        running_min = zs[0]
        for z in zs[1:]:
            if z < running_min:
                running_min = z
            elif z - running_min > best:
                best = z - running_min
        return best * 1000.0

    def _turn(
        curve: list[tuple[float, float]], start_frac: float = 0.08, end_frac: float = 0.90
    ) -> tuple[float, list[float] | None, float]:
        if len(curve) < 5:
            return 0.0, None, 0.0
        resampled = _resample_polyline_2d(curve, arc_step_m)
        if len(resampled) < 5:
            return 0.0, None, 0.0
        i0 = min(len(resampled) - 3, max(0, int(round(len(resampled) * start_frac))))
        i1 = max(i0 + 3, min(len(resampled), int(round(len(resampled) * end_frac))))
        body = resampled[i0:i1]
        ys = _smooth_curve_1d([p[0] for p in body], passes=2)
        zs = _smooth_curve_1d([p[1] for p in body], passes=2)
        deg, pt, jump = _turn_and_curvature_jump_deg(list(zip(ys, zs)))
        return deg, ([round(pt[0] * 1000.0, 1), round(pt[1] * 1000.0, 1)] if pt else None), jump

    d_deg, d_pt, d_jump = _turn(sil_top, start_frac=0.08, end_frac=0.90)
    v_deg, v_pt, _ = _turn(sil_bot, start_frac=0.08, end_frac=0.88)
    m_deg, _, m_jump = _turn(mid_top, start_frac=0.08, end_frac=0.90)

    return {
        "sagittal_profile_valid": True,
        "dorsal_junction_max_turn_deg": round(max(d_deg, m_deg), 2),
        "ventral_junction_max_turn_deg": round(v_deg, 2),
        "dorsal_curvature_jump_deg": round(max(d_jump, m_jump), 2),
        "dorsal_rebound_mm": round(_rebound_mm(mid_top, cutoff_frac=0.86), 2),
        "silhouette_rebound_mm": round(_rebound_mm(sil_top, cutoff_frac=0.76), 2),
        "dorsal_kink_yz_mm": d_pt,
        "ventral_kink_yz_mm": v_pt,
    }


def analyze_tail_mesh(
    vertices: Sequence[Point3],
    triangles: Sequence[Tri],
    form: str,
) -> dict:
    """Compute comprehensive curvature, symmetry, anti-flip, and grounding metrics."""
    if form not in FORM_THRESHOLDS:
        raise ValueError(f"Unsupported form: {form}")
    if not vertices or not triangles:
        raise ValueError("Tail mesh has no vertices or triangles")

    cfg = FORM_THRESHOLDS[form]
    verts = [(float(p[0]), float(p[1]), float(p[2])) for p in vertices]

    xs = [p[0] for p in verts]
    ys = [p[1] for p in verts]
    zs = [p[2] for p in verts]

    min_x, max_x = min(xs), max(xs)
    min_y, max_y = min(ys), max(ys)
    min_z, max_z = min(zs), max(zs)

    left_span = abs(min_x)
    right_span = abs(max_x)
    total_span = max_x - min_x
    span_asym = abs(left_span - right_span) / max(left_span, right_span, 1e-6)

    # Identify extreme left & right fluke tips (outermost 3% of each side).
    left_tip_pts = [p for p in verts if p[0] <= min_x + 0.015]
    right_tip_pts = [p for p in verts if p[0] >= max_x - 0.015]
    left_tip = (
        sum(p[0] for p in left_tip_pts) / len(left_tip_pts),
        sum(p[1] for p in left_tip_pts) / len(left_tip_pts),
        sum(p[2] for p in left_tip_pts) / len(left_tip_pts),
    )
    right_tip = (
        sum(p[0] for p in right_tip_pts) / len(right_tip_pts),
        sum(p[1] for p in right_tip_pts) / len(right_tip_pts),
        sum(p[2] for p in right_tip_pts) / len(right_tip_pts),
    )
    fluke_yaw_deg = abs(math.degrees(math.atan2(right_tip[1] - left_tip[1], max(1e-6, right_tip[0] - left_tip[0]))))

    # Central notch: trailing-most point near midline (|x| <= 12 mm) below fluke_z_cap.
    fluke_z_cap = min_z + cfg["fluke_z_max"]
    notch_cands = [p for p in verts if abs(p[0]) <= 0.012 and p[2] <= fluke_z_cap]
    if notch_cands:
        notch_pt = max(notch_cands, key=lambda p: p[1])
        notch_height_mm = notch_pt[2] * 1000.0
    else:
        notch_pt = (0.0, max_y, min_z)
        notch_height_mm = 0.0

    # Triangle normals, anti-flip check, and grounded support pad areas.
    dorsal_nz_min = 1.0
    ventral_nz_max = -1.0
    dorsal_checked = 0
    ventral_checked = 0
    dorsal_flipped = 0
    ventral_flipped = 0
    grounded_area_l_mm2 = 0.0
    grounded_area_r_mm2 = 0.0

    # Interior blade region: centered on the fluke's actual lateral midpoint (`fluke_mid_x`) so
    # laterally swung stress poses (`wag_L` / `wag_R`) still thoroughly verify both blades!
    low_verts = [p for p in verts if p[2] <= fluke_z_cap]
    if low_verts:
        f_min_x = min(p[0] for p in low_verts)
        f_max_x = max(p[0] for p in low_verts)
        fluke_mid_x = 0.5 * (f_min_x + f_max_x)
        fluke_span_x = max(1e-6, f_max_x - f_min_x)
        f_min_y = min(p[1] for p in low_verts)
        f_max_y = max(p[1] for p in low_verts)
        blade_y_start = f_min_y + (f_max_y - f_min_y) * 0.25
        blade_y_end = f_min_y + (f_max_y - f_min_y) * 0.96
    else:
        fluke_mid_x = 0.5 * (min_x + max_x)
        fluke_span_x = max(1e-6, total_span)
        blade_y_start = min_y + (max_y - min_y) * 0.58
        blade_y_end = min_y + (max_y - min_y) * 0.96
    blade_x_min = fluke_span_x * 0.14
    blade_x_max = fluke_span_x * 0.42

    # Track upper/lower faces per (x,y) column on the blades to measure thickness & catch 180-deg or one-sided flips.
    cell_size = 0.016
    blade_cells: dict[tuple[int, int], list[tuple[float, float, float, float]]] = {}
    dorsal_pts: list[Point3] = []
    ventral_pts: list[Point3] = []

    for i0, i1, i2 in triangles:
        p0, p1, p2 = verts[i0], verts[i1], verts[i2]
        ux, uy, uz = p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]
        vx, vy, vz = p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]
        nx = uy * vz - uz * vy
        ny = uz * vx - ux * vz
        nz = ux * vy - uy * vx
        n_len = math.sqrt(nx * nx + ny * ny + nz * nz)
        if n_len < 1e-12:
            continue
        ny_u = ny / n_len
        nz_u = nz / n_len
        cx = (p0[0] + p1[0] + p2[0]) / 3.0
        cy = (p0[1] + p1[1] + p2[1]) / 3.0
        cz = (p0[2] + p1[2] + p2[2]) / 3.0

        if ny_u > 0.12 or nz_u > 0.25:
            dorsal_pts.append((cx, cy, cz))
        if ny_u < -0.12 or nz_u < -0.25:
            ventral_pts.append((cx, cy, cz))

        # Grounded support pad check (all 3 verts within 2.5 mm of ground plane, downward-facing).
        if p0[2] <= 0.0025 and p1[2] <= 0.0025 and p2[2] <= 0.0025 and nz_u < -0.5:
            area_mm2 = 0.5 * abs(nz) * 1e6
            if cx < fluke_mid_x:
                grounded_area_l_mm2 += area_mm2
            elif cx > fluke_mid_x:
                grounded_area_r_mm2 += area_mm2

        rel_x = abs(cx - fluke_mid_x)
        if blade_y_start <= cy <= blade_y_end and blade_x_min <= rel_x <= blade_x_max and cz <= fluke_z_cap and abs(nz_u) >= 0.45:
            key = (int(math.floor(cx / cell_size)), int(math.floor(cy / cell_size)))
            blade_cells.setdefault(key, []).append((cx, cy, cz, nz_u))

    min_blade_thickness_mm = 999.0
    two_sided_cells = 0
    left_two_sided = 0
    right_two_sided = 0
    mid_lobe_thick_samples: list[float] = []
    wing_lo = total_span * 0.22
    wing_hi = total_span * 0.40
    for samples in blade_cells.values():
        up_faces = [s for s in samples if s[3] > 0.0]
        dn_faces = [s for s in samples if s[3] < 0.0]
        if not up_faces or not dn_faces:
            # A single smooth surface with |nz| >= 0.45 has max slope tan(arccos(0.45)) ~= 1.985.
            # Two faces in the same column with identical nz sign yet |dz| > 2.5mm and |dz| > 2.4*dxy
            # must belong to two vertically stacked sheets where one sheet's normals are inverted!
            if len(samples) >= 2:
                stacked_flip = False
                for a_i in range(len(samples)):
                    ax, ay, az, _ = samples[a_i]
                    for b_i in range(a_i + 1, len(samples)):
                        bx, by, bz, _ = samples[b_i]
                        dz = abs(az - bz)
                        if dz > 0.0025 and dz > 2.4 * math.hypot(ax - bx, ay - by):
                            stacked_flip = True
                            break
                    if stacked_flip:
                        break
                if stacked_flip:
                    if not up_faces:
                        dorsal_flipped += 1
                    else:
                        ventral_flipped += 1
            continue
        # In any valid two-sided column on a horizontal fluke, upward-facing dorsal faces must sit
        # strictly above downward-facing ventral faces. If inverted (180-deg flip), up sits below down.
        two_sided_cells += 1
        cell_mean_x = sum(s[0] for s in samples) / len(samples)
        if cell_mean_x < fluke_mid_x:
            left_two_sided += 1
        else:
            right_two_sided += 1
        mean_up_z = sum(s[2] for s in up_faces) / len(up_faces)
        mean_dn_z = sum(s[2] for s in dn_faces) / len(dn_faces)
        signed_thick_mm = (mean_up_z - mean_dn_z) * 1000.0
        min_blade_thickness_mm = min(min_blade_thickness_mm, signed_thick_mm)
        if wing_lo <= abs(cell_mean_x - fluke_mid_x) <= wing_hi and signed_thick_mm > 0.0:
            mid_lobe_thick_samples.append(signed_thick_mm)
        dorsal_checked += 1
        ventral_checked += 1
        dorsal_nz_min = min(dorsal_nz_min, min(s[3] for s in up_faces))
        ventral_nz_max = max(ventral_nz_max, max(s[3] for s in dn_faces))
        if signed_thick_mm <= 0.0:
            dorsal_flipped += 1
            ventral_flipped += 1

    if two_sided_cells == 0 or min_blade_thickness_mm == 999.0:
        min_blade_thickness_mm = 0.0

    sagittal = _extract_sagittal_profiles(
        dorsal_pts,
        ventral_pts,
        junction_z_max=min_z + cfg["junction_z_max"],
        arc_step_m=cfg["arc_step_m"],
        midline_band_m=cfg["midline_band_m"],
    )

    # 4K illustration proportion metrics (heel proximity, reach, peduncle oblateness, fluke planform & dome).
    az0, az1 = cfg["ankle_z_band_m"]
    ankle_pts = [p for p in verts if az0 <= p[2] <= az1]
    ankle_ventral_y_mm = (min(p[1] for p in ankle_pts) * 1000.0) if ankle_pts else 0.0
    ankle_dorsal_y_mm = (max(p[1] for p in ankle_pts) * 1000.0) if ankle_pts else 0.0
    # Measure true narrowest ankle waist via minimum horizontal sub-slice width across `ankle_z_band_m`
    # (avoids inflating the waist reading with flared upper-peduncle or lower-fluke edges).
    waist_slices = []
    n_sub = 5
    step_z = (az1 - az0) / n_sub
    for si in range(n_sub):
        sz0, sz1 = az0 + si * step_z, az0 + (si + 1) * step_z
        sub = [p[0] for p in ankle_pts if sz0 <= p[2] <= sz1]
        if len(sub) >= 6:
            waist_slices.append((max(sub) - min(sub)) * 1000.0)
    ankle_waist_width_mm = min(waist_slices) if waist_slices else (
        ((max(p[0] for p in ankle_pts) - min(p[0] for p in ankle_pts)) * 1000.0) if ankle_pts else 0.0
    )

    pz0, pz1 = cfg["peduncle_mid_z_band_m"]
    mid_ped_pts = [p for p in verts if pz0 <= p[2] <= pz1]
    peduncle_mid_width_mm = ((max(p[0] for p in mid_ped_pts) - min(p[0] for p in mid_ped_pts)) * 1000.0) if mid_ped_pts else 0.0
    peduncle_mid_depth_mm = ((max(p[1] for p in mid_ped_pts) - min(p[1] for p in mid_ped_pts)) * 1000.0) if mid_ped_pts else 0.0
    peduncle_mid_aspect = (peduncle_mid_width_mm / peduncle_mid_depth_mm) if peduncle_mid_depth_mm > 1.0 else 0.0

    # Pure fluke-wing band clear of peduncle waist & ramp slope (|x - mid_x| in [0.20, 0.42] * span,
    # posterior 55% of fluke Y span, z <= fluke_z_cap).
    mid_x = 0.5 * (min_x + max_x)
    wing_y_min = (f_min_y + (f_max_y - f_min_y) * 0.45) if low_verts else blade_y_start
    wing_pts = [
        p for p in verts
        if p[2] <= fluke_z_cap and p[1] >= wing_y_min and wing_lo <= abs(p[0] - mid_x) <= wing_hi
    ]
    if mid_lobe_thick_samples:
        mid_lobe_thick_samples.sort()
        mid_lobe_thickness_mm = mid_lobe_thick_samples[len(mid_lobe_thick_samples) // 2]
    else:
        mid_lobe_thickness_mm = 0.0
    if wing_pts:
        wing_zs = sorted(p[2] for p in wing_pts)
        fluke_dorsal_mid_z_mm = wing_zs[int(0.95 * (len(wing_zs) - 1))] * 1000.0
    else:
        fluke_dorsal_mid_z_mm = 0.0

    # Structure-4K top-down fluke planform metrics (chord / span and central V-notch recess / chord).
    if low_verts and total_span > 1e-4:
        # Fluke leading edge sits strictly on the flared whale-fluke blades (|x - mid_x| >= 0.22 * total_span,
        # strictly clear of Chibi's wide chunky peduncle!).
        blade_all = [p for p in low_verts if abs(p[0] - mid_x) >= 0.22 * total_span]
        if blade_all:
            fluke_lead_y = min(p[1] for p in blade_all)
            fluke_trail_y = max(p[1] for p in blade_all)
            fluke_chord_m = max(1e-5, fluke_trail_y - fluke_lead_y)
            fluke_chord_over_span = fluke_chord_m / total_span
            fluke_notch_depth_m = max(0.0, fluke_trail_y - notch_pt[1])
            fluke_notch_over_chord = fluke_notch_depth_m / fluke_chord_m
        else:
            fluke_chord_over_span = 0.0
            fluke_notch_over_chord = 0.0
    else:
        fluke_chord_over_span = 0.0
        fluke_notch_over_chord = 0.0

    # Trailing-edge monotonicity / anti-scallop check per blade:
    # Intersect triangle edges with constant-u planes (u = 0.04..0.96 + exact tip) so even coarse meshes
    # produce the exact continuous trailing contour y_max(u) without bin-quantization holes.
    # After the mid-lobe belly peak (u in [0.28, 0.58]), y_max(u) must NOT dip and rebound backward
    # near the outer tip (u > 0.70) like a molar tooth / W-scallop.
    trailing_edge_tip_rebound_mm = 0.0
    trailing_peak_us: list[float] = []
    if low_verts and fluke_span_x > 1e-4:
        half_span = 0.5 * fluke_span_x
        n_steps = 25  # grid points u_k = k / n_steps for k = 1..25 (0.04 .. 1.00)
        side_ymax: dict[float, list[float | None]] = {-1.0: [None] * (n_steps + 1), 1.0: [None] * (n_steps + 1)}
        for i0, i1, i2 in triangles:
            t_pts = (verts[i0], verts[i1], verts[i2])
            if t_pts[0][2] > fluke_z_cap and t_pts[1][2] > fluke_z_cap and t_pts[2][2] > fluke_z_cap:
                continue
            for a, b in ((t_pts[0], t_pts[1]), (t_pts[1], t_pts[2]), (t_pts[2], t_pts[0])):
                ua = (a[0] - fluke_mid_x) / half_span
                ub = (b[0] - fluke_mid_x) / half_span
                if ua > ub:
                    a, b, ua, ub = b, a, ub, ua
                du = ub - ua
                k_lo = max(-n_steps, int(math.ceil(ua * n_steps)))
                k_hi = min(n_steps, int(math.floor(ub * n_steps)))
                for k in range(k_lo, k_hi + 1):
                    if k == 0:
                        continue
                    uk = k / n_steps
                    t = (uk - ua) / du if du > 1e-9 else 0.5
                    zh = a[2] + t * (b[2] - a[2])
                    if zh > fluke_z_cap:
                        continue
                    yh = a[1] + t * (b[1] - a[1])
                    sgn = 1.0 if k > 0 else -1.0
                    idx = abs(k)
                    cur = side_ymax[sgn][idx]
                    if cur is None or yh > cur:
                        side_ymax[sgn][idx] = yh
        # Anchor exact outermost tips (u = 1.0)
        for p in low_verts:
            u_abs = abs(p[0] - fluke_mid_x) / half_span
            if u_abs >= 0.985:
                sgn = 1.0 if p[0] >= fluke_mid_x else -1.0
                cur = side_ymax[sgn][n_steps]
                if cur is None or p[1] > cur:
                    side_ymax[sgn][n_steps] = p[1]

        for side_sign in (-1.0, 1.0):
            ym = side_ymax[side_sign]
            peak_cands = [
                (k, ym[k])
                for k in range(1, n_steps + 1)
                if ym[k] is not None and 0.28 <= (k / n_steps) <= 0.58
            ]
            if peak_cands:
                k_peak, y_peak = max(peak_cands, key=lambda kv: kv[1])
                trailing_peak_us.append(k_peak / n_steps)
                running_min = y_peak
                for k in range(k_peak + 1, n_steps + 1):
                    yv = ym[k]
                    if yv is None:
                        continue
                    u_val = k / n_steps
                    if yv < running_min:
                        running_min = yv
                    elif u_val > 0.70:
                        trailing_edge_tip_rebound_mm = max(
                            trailing_edge_tip_rebound_mm,
                            (yv - running_min) * 1000.0,
                        )

    # Side 90° doorstop/ramp slope over horizontal fluke blade: y in [ankle_back + 45 mm, max_y - 25 mm]
    # Restricted strictly to z <= min_z + fluke_z_max so Mature's upper S-curve peduncle arch never leaks in!
    fluke_dorsal_slope_deg = _fluke_dorsal_slope_deg(
        verts,
        y_lo_m=(ankle_dorsal_y_mm / 1000.0) + 0.045,
        y_hi_m=max_y - 0.025,
        z_cap_m=min_z + cfg["fluke_z_max"],
    )

    # Mature S-curve ankle waist tuck: back_y(35%H ≈ 0.553m) - back_y(14%H ≈ 0.221m)
    upper_s_pts = [p[1] for p in verts if 0.525 <= p[2] <= 0.585]
    lower_s_pts = [p[1] for p in verts if 0.195 <= p[2] <= 0.248]
    ankle_dorsal_tuck_mm = round((max(upper_s_pts) - max(lower_s_pts)) * 1000.0, 2) if (upper_s_pts and lower_s_pts) else 0.0

    metrics = {
        "form": form,
        "vertex_count": len(verts),
        "triangle_count": len(triangles),
        "fluke_span_mm": round(total_span * 1000.0, 2),
        "left_span_mm": round(left_span * 1000.0, 2),
        "right_span_mm": round(right_span * 1000.0, 2),
        "span_asymmetry_ratio": round(span_asym, 4),
        "fluke_yaw_deg": round(fluke_yaw_deg, 2),
        "max_posterior_y_mm": round(max_y * 1000.0, 2),
        "ankle_ventral_y_mm": round(ankle_ventral_y_mm, 2),
        "ankle_dorsal_y_mm": round(ankle_dorsal_y_mm, 2),
        "ankle_dorsal_tuck_mm": ankle_dorsal_tuck_mm,
        "ankle_waist_width_mm": round(ankle_waist_width_mm, 2),
        "peduncle_mid_width_mm": round(peduncle_mid_width_mm, 2),
        "peduncle_mid_depth_mm": round(peduncle_mid_depth_mm, 2),
        "peduncle_mid_aspect": round(peduncle_mid_aspect, 3),
        "mid_lobe_thickness_mm": round(mid_lobe_thickness_mm, 2),
        "fluke_dorsal_mid_z_mm": round(fluke_dorsal_mid_z_mm, 2),
        "fluke_dorsal_slope_deg": fluke_dorsal_slope_deg,
        "fluke_chord_over_span": round(fluke_chord_over_span, 4),
        "fluke_notch_depth_over_chord": round(fluke_notch_over_chord, 4),
        "trailing_edge_tip_rebound_mm": round(trailing_edge_tip_rebound_mm, 2),
        "trailing_edge_peak_u": round(sum(trailing_peak_us) / len(trailing_peak_us), 3) if trailing_peak_us else 0.0,
        "tail_depth_y_mm": round((max_y - min_y) * 1000.0, 2),
        "tail_height_z_mm": round((max_z - min_z) * 1000.0, 2),
        "min_z_mm": round(min_z * 1000.0, 3),
        "notch_height_mm": round(notch_height_mm, 2),
        "tip_left_z_mm": round(left_tip[2] * 1000.0, 2),
        "tip_right_z_mm": round(right_tip[2] * 1000.0, 2),
        "grounded_area_left_mm2": round(grounded_area_l_mm2, 1),
        "grounded_area_right_mm2": round(grounded_area_r_mm2, 1),
        "grounded_pads_both_sides": (
            grounded_area_l_mm2 >= cfg["min_grounded_pad_mm2"]
            and grounded_area_r_mm2 >= cfg["min_grounded_pad_mm2"]
        ),
        "blade_cells_checked": len(blade_cells),
        "left_blade_cells_verified": left_two_sided,
        "right_blade_cells_verified": right_two_sided,
        "dorsal_faces_checked": dorsal_checked,
        "ventral_faces_checked": ventral_checked,
        "dorsal_flipped_faces": dorsal_flipped,
        "ventral_flipped_faces": ventral_flipped,
        "dorsal_min_nz": round(dorsal_nz_min, 4) if dorsal_checked else 0.0,
        "ventral_max_nz": round(ventral_nz_max, 4) if ventral_checked else 0.0,
        "min_fluke_thickness_mm": round(min_blade_thickness_mm, 2),
        **sagittal,
    }
    return metrics


def evaluate_motion_frame(metrics: dict, body_intersections: int) -> dict:
    """Verify both moving lobes independently, without applying standing-pose dimensions."""
    flipped = metrics["dorsal_flipped_faces"] + metrics["ventral_flipped_faces"]
    left, right = metrics["left_blade_cells_verified"], metrics["right_blade_cells_verified"]
    thick, floor = metrics["min_fluke_thickness_mm"], metrics["min_z_mm"]
    return {
        "flipped": flipped, "min_thick_mm": thick, "min_z_mm": floor,
        "checked_cells": metrics["dorsal_faces_checked"],
        "left_cells": left, "right_cells": right,
        "body_intersections": body_intersections,
        "pass": body_intersections == 0 and flipped == 0 and min(left, right) >= 2 and thick > 0.5 and floor >= -3.5,
    }


def evaluate_tail_gates(metrics: dict, form: str | None = None) -> dict:
    """Evaluate hard pass/fail alignment gates against the Anime-Game modeling rubric."""
    target_form = form or metrics["form"]
    cfg = FORM_THRESHOLDS[target_form]
    if metrics.get("fluke_profile") == "rounded":
        # The reference rubric requires a raised shoulder. Its minimum sits
        # above the old flat blade's maximum. Keep the slope limit and check
        # the full arch against the rear blueprint in G1b.
        low, high, min_z = (30, 68, 82) if target_form == "chibi" else (32, 72, 96)
        cfg = {
            **cfg,
            "min_mid_lobe_thickness_mm": low,
            "max_mid_lobe_thickness_mm": high,
            "min_fluke_dorsal_mid_z_mm": min_z,
            "max_fluke_dorsal_mid_z_mm": None,
        }
    failures: list[str] = []
    warnings: list[str] = []

    if not metrics.get("sagittal_profile_valid", True):
        failures.append("sagittal_profile_insufficient: too few dorsal/ventral faces below junction_z_max")
    if metrics["dorsal_junction_max_turn_deg"] > cfg["max_dorsal_turn_deg"]:
        failures.append(
            f"dorsal_kink: {metrics['dorsal_junction_max_turn_deg']} deg > {cfg['max_dorsal_turn_deg']} deg"
        )
    elif metrics["dorsal_junction_max_turn_deg"] > cfg.get("target_dorsal_turn_deg", cfg["max_dorsal_turn_deg"]):
        warnings.append(
            f"dorsal_turn_above_target: {metrics['dorsal_junction_max_turn_deg']} deg > {cfg['target_dorsal_turn_deg']} deg"
        )
    if metrics["ventral_junction_max_turn_deg"] > cfg["max_ventral_turn_deg"]:
        failures.append(
            f"ventral_kink: {metrics['ventral_junction_max_turn_deg']} deg > {cfg['max_ventral_turn_deg']} deg"
        )
    max_curv_jump = cfg.get("max_dorsal_curvature_jump_deg")
    if max_curv_jump is not None and metrics.get("dorsal_curvature_jump_deg", 0.0) > max_curv_jump:
        failures.append(
            f"dorsal_curvature_jump: {metrics['dorsal_curvature_jump_deg']} deg > {max_curv_jump} deg"
        )
    if metrics["dorsal_rebound_mm"] > cfg["max_dorsal_rebound_mm"]:
        failures.append(
            f"dorsal_rebound_bump: {metrics['dorsal_rebound_mm']} mm > {cfg['max_dorsal_rebound_mm']} mm"
        )
    if metrics["silhouette_rebound_mm"] > cfg["max_dorsal_rebound_mm"] * 1.4:
        failures.append(
            f"silhouette_rebound_bump: {metrics['silhouette_rebound_mm']} mm > {cfg['max_dorsal_rebound_mm'] * 1.4:.1f} mm"
        )
    if metrics["span_asymmetry_ratio"] > cfg["max_span_asymmetry"]:
        failures.append(
            f"span_asymmetry: {metrics['span_asymmetry_ratio']} > {cfg['max_span_asymmetry']}"
        )
    if metrics["fluke_yaw_deg"] > cfg["max_fluke_yaw_deg"]:
        failures.append(
            f"fluke_yaw_twist: {metrics['fluke_yaw_deg']} deg > {cfg['max_fluke_yaw_deg']} deg"
        )
    if metrics["dorsal_faces_checked"] == 0 or metrics["ventral_faces_checked"] == 0:
        failures.append("blade_sheets_missing: unable to verify both dorsal and ventral fluke surfaces")
    if metrics.get("left_blade_cells_verified", 2) < 2 or metrics.get("right_blade_cells_verified", 2) < 2:
        failures.append(
            f"one_sided_fluke_lobe: L={metrics.get('left_blade_cells_verified')} R={metrics.get('right_blade_cells_verified')}"
        )
    if metrics["dorsal_flipped_faces"] > 0 or metrics["ventral_flipped_faces"] > 0:
        failures.append(
            f"fluke_flip_veto: dorsal_flipped={metrics['dorsal_flipped_faces']} ventral_flipped={metrics['ventral_flipped_faces']}"
        )
    if metrics["min_fluke_thickness_mm"] <= 0.5:
        failures.append(f"collapsed_fluke_sheet: min_thickness={metrics['min_fluke_thickness_mm']} mm")
    if not (cfg["min_z_mm"] <= metrics["min_z_mm"] <= cfg["max_min_z_mm"]):
        failures.append(f"ground_contact_z: {metrics['min_z_mm']} mm outside [{cfg['min_z_mm']}, {cfg['max_min_z_mm']}]")
    if not metrics["grounded_pads_both_sides"]:
        failures.append(
            f"ungrounded_lobe_pad: L={metrics['grounded_area_left_mm2']} mm2, R={metrics['grounded_area_right_mm2']} mm2"
        )
    if metrics["notch_height_mm"] < cfg["min_notch_mm"]:
        failures.append(f"flat_central_notch: {metrics['notch_height_mm']} mm < {cfg['min_notch_mm']} mm")
    if not (cfg["min_span_mm"] <= metrics["fluke_span_mm"] <= cfg["max_span_mm"]):
        failures.append(
            f"fluke_span_range: {metrics['fluke_span_mm']} mm outside [{cfg['min_span_mm']}, {cfg['max_span_mm']}]"
        )
    if not (cfg["min_ankle_ventral_y_mm"] <= metrics["ankle_ventral_y_mm"] <= cfg["max_ankle_ventral_y_mm"]):
        failures.append(
            f"ankle_heel_proximity: {metrics['ankle_ventral_y_mm']} mm outside [{cfg['min_ankle_ventral_y_mm']}, {cfg['max_ankle_ventral_y_mm']}]"
        )
    if not (cfg["min_ankle_dorsal_y_mm"] <= metrics["ankle_dorsal_y_mm"] <= cfg["max_ankle_dorsal_y_mm"]):
        failures.append(
            f"ankle_dorsal_profile: {metrics['ankle_dorsal_y_mm']} mm outside [{cfg['min_ankle_dorsal_y_mm']}, {cfg['max_ankle_dorsal_y_mm']}]"
        )
    if not (cfg["min_max_posterior_y_mm"] <= metrics["max_posterior_y_mm"] <= cfg["max_max_posterior_y_mm"]):
        failures.append(
            f"posterior_reach_range: {metrics['max_posterior_y_mm']} mm outside [{cfg['min_max_posterior_y_mm']}, {cfg['max_max_posterior_y_mm']}]"
        )
    if not (cfg["min_peduncle_mid_width_mm"] <= metrics["peduncle_mid_width_mm"] <= cfg["max_peduncle_mid_width_mm"]):
        failures.append(
            f"peduncle_mid_width: {metrics['peduncle_mid_width_mm']} mm outside [{cfg['min_peduncle_mid_width_mm']}, {cfg['max_peduncle_mid_width_mm']}]"
        )
    if not (cfg["min_peduncle_mid_depth_mm"] <= metrics["peduncle_mid_depth_mm"] <= cfg["max_peduncle_mid_depth_mm"]):
        failures.append(
            f"peduncle_mid_depth: {metrics['peduncle_mid_depth_mm']} mm outside [{cfg['min_peduncle_mid_depth_mm']}, {cfg['max_peduncle_mid_depth_mm']}]"
        )
    if metrics["peduncle_mid_aspect"] < cfg["min_peduncle_mid_aspect"]:
        failures.append(
            f"cross_section_not_oblate: W/D={metrics['peduncle_mid_aspect']} < {cfg['min_peduncle_mid_aspect']}"
        )
    if not (cfg["min_ankle_waist_width_mm"] <= metrics["ankle_waist_width_mm"] <= cfg["max_ankle_waist_width_mm"]):
        failures.append(
            f"ankle_waist_width: {metrics['ankle_waist_width_mm']} mm outside [{cfg['min_ankle_waist_width_mm']}, {cfg['max_ankle_waist_width_mm']}]"
        )
    if not (cfg["min_mid_lobe_thickness_mm"] <= metrics["mid_lobe_thickness_mm"] <= cfg["max_mid_lobe_thickness_mm"]):
        failures.append(
            f"fluke_thickness_range: {metrics['mid_lobe_thickness_mm']} mm outside [{cfg['min_mid_lobe_thickness_mm']}, {cfg['max_mid_lobe_thickness_mm']}]"
        )
    if metrics["fluke_dorsal_mid_z_mm"] < cfg["min_fluke_dorsal_mid_z_mm"]:
        failures.append(
            f"fluke_too_flat: dorsal_mid_z={metrics['fluke_dorsal_mid_z_mm']} mm < {cfg['min_fluke_dorsal_mid_z_mm']} mm"
        )
    max_fluke_z = cfg.get("max_fluke_dorsal_mid_z_mm")
    if max_fluke_z is not None and metrics["fluke_dorsal_mid_z_mm"] > max_fluke_z:
        failures.append(
            f"fluke_doorstop_too_tall: dorsal_mid_z={metrics['fluke_dorsal_mid_z_mm']} mm > {max_fluke_z} mm"
        )
    max_slope = cfg.get("max_fluke_dorsal_slope_deg")
    if max_slope is not None and metrics.get("fluke_dorsal_slope_deg", 0.0) > max_slope:
        failures.append(
            f"fluke_doorstop_slope: {metrics['fluke_dorsal_slope_deg']} deg > {max_slope} deg"
        )
    min_tuck = cfg.get("min_ankle_dorsal_tuck_mm")
    if min_tuck is not None and metrics.get("ankle_dorsal_tuck_mm", 0.0) < min_tuck:
        failures.append(
            f"ankle_scurve_tuck_missing: {metrics.get('ankle_dorsal_tuck_mm', 0.0)} mm < {min_tuck} mm"
        )
    if not (cfg["min_fluke_chord_over_span"] <= metrics["fluke_chord_over_span"] <= cfg["max_fluke_chord_over_span"]):
        failures.append(
            f"fluke_planform_chord_ratio: {metrics['fluke_chord_over_span']} outside [{cfg['min_fluke_chord_over_span']}, {cfg['max_fluke_chord_over_span']}]"
        )
    if metrics["fluke_notch_depth_over_chord"] < cfg["min_fluke_notch_over_chord"]:
        failures.append(
            f"fluke_notch_too_shallow: {metrics['fluke_notch_depth_over_chord']} < {cfg['min_fluke_notch_over_chord']}"
        )
    if metrics["fluke_notch_depth_over_chord"] > cfg.get("max_fluke_notch_over_chord", 0.65):
        failures.append(
            f"fluke_notch_too_deep: {metrics['fluke_notch_depth_over_chord']} > {cfg['max_fluke_notch_over_chord']}"
        )
    max_trail_rebound = cfg.get("max_trailing_edge_rebound_mm", 3.5)
    if metrics.get("trailing_edge_tip_rebound_mm", 0.0) > max_trail_rebound:
        failures.append(
            f"fluke_trailing_scallop: tip_rebound={metrics['trailing_edge_tip_rebound_mm']} mm > {max_trail_rebound} mm"
        )
    for side, key in (("L", "tip_left_z_mm"), ("R", "tip_right_z_mm")):
        if not (cfg["min_tip_z_mm"] <= metrics[key] <= cfg["max_tip_z_mm"]):
            warnings.append(f"tip_{side}_height: {metrics[key]} mm outside ideal [{cfg['min_tip_z_mm']}, {cfg['max_tip_z_mm']}]")

    return {
        "pass": len(failures) == 0,
        "failures": failures,
        "warnings": warnings,
        "thresholds": cfg,
    }
