"""Hard Gate G1b: 4K Blueprint Fidelity checks for Aqua Chibi & Mature whale tails.

Pure Python (zero third-party dependencies). Re-exported from `ref_calibration.py`
to keep all harness modules focused and strictly <= 1,000 lines.
"""

from __future__ import annotations

from typing import Any


def _interp_slice(slices: list[dict[str, Any]], z_frac: float, key: str) -> float | None:
    pts = sorted((float(s["z_frac_H"]), float(s[key])) for s in slices if key in s)
    if not pts:
        return None
    if z_frac <= pts[0][0]:
        return pts[0][1] if (pts[0][0] - z_frac) <= 0.03 else None
    if z_frac >= pts[-1][0]:
        return pts[-1][1] if (z_frac - pts[-1][0]) <= 0.03 else None
    for (z0, v0), (z1, v1) in zip(pts, pts[1:]):
        if z0 <= z_frac <= z1:
            t = (z_frac - z0) / max(1e-6, z1 - z0)
            return v0 + (v1 - v0) * t
    return None


def evaluate_blueprint_alignment(
    form: str,
    ref_px: dict[str, Any],
    hybrid: dict[str, Any],
    actual_slices: list[dict[str, float]],
    g1_metrics: dict[str, Any],
) -> dict[str, Any]:
    """Hard Gate G1b: verify the orange 3D tail slices actually obey the blue dashed 4K blueprints.

    Enforces:
      1. Side 90° posterior reach vs 4K tip target.
      2. Side 90° peduncle thickness & dorsal contour (mean + per-slice bounds).
      2b. Side 90° lower heel-front proximity (3%H / 5%H / 8%H — rejects 45–70 mm voids behind heels).
      2c. Side 90° horizontal fluke dorsal profile (rejects steep diagonal ramp flukes).
      3. Rear 180° fluke-shoulder & peduncle width profile.
      4. Rear 180° fluke span & Structure-4K horizontal planform chord/span ratio.
    """
    H_mm = float(hybrid["anchors_mm"]["crown_H_mm"])
    heel_mm = float(hybrid["anchors_mm"]["heel_back_y_mm"])
    skirt_mm = float(hybrid["anchors_mm"]["skirt_max_w_mm"])
    failures: list[str] = []
    checks: list[dict[str, Any]] = []

    # 1. Side 90° posterior reach (4K tip target vs 3D max_posterior_y_mm)
    tip_target = float(hybrid["targets"]["tail_max_y_mm"]["h_mm"])
    tip_actual = float(g1_metrics.get("max_posterior_y_mm", 0.0))
    tip_err_pct = (tip_actual - tip_target) / max(1.0, tip_target)
    tip_ok = abs(tip_err_pct) <= 0.09
    checks.append({
        "metric": "side_max_y_reach",
        "target_mm": round(tip_target, 1),
        "actual_mm": round(tip_actual, 1),
        "err_pct": round(tip_err_pct * 100.0, 1),
        "pass": tip_ok,
    })
    if not tip_ok:
        failures.append(f"blueprint_side_reach: {tip_actual:.1f}mm vs 4K {tip_target:.1f}mm ({tip_err_pct*100:+.1f}%)")

    # 2. Side 90° peduncle thickness & dorsal contour (both mean AND per-slice worst bounds!)
    side_z_band = (0.16, 0.20, 0.25) if form == "chibi" else (0.16, 0.20, 0.25, 0.30, 0.35, 0.40)
    side_slices = ref_px["side"]["side_tail_slices"]
    depth_ratios, back_errs = [], []
    for zf in side_z_band:
        ref_d_h = _interp_slice(side_slices, zf, "depth_H")
        ref_b_h = _interp_slice(side_slices, zf, "back_from_heel_H")
        act_d = _interp_slice(actual_slices, zf, "depth_y_mm")
        act_b = _interp_slice(actual_slices, zf, "max_y_mm")
        if ref_d_h and act_d is not None:
            ref_d = ref_d_h * H_mm
            dr = (act_d - ref_d) / max(1.0, ref_d)
            depth_ratios.append(dr)
            if not (-0.22 <= dr <= 0.28):
                failures.append(f"blueprint_side_depth_{int(round(zf*100))}pctH: {act_d:.1f}mm vs 4K {ref_d:.1f}mm ({dr*100:+.1f}%)")
        if ref_b_h is not None and act_b is not None:
            ref_b = heel_mm + ref_b_h * H_mm
            be = act_b - ref_b
            back_errs.append(be)
            if abs(be) > 38.0:
                failures.append(f"blueprint_side_back_{int(round(zf*100))}pctH: {act_b:.1f}mm vs 4K {ref_b:.1f}mm ({be:+.1f}mm)")
    if depth_ratios:
        mean_depth_err = sum(depth_ratios) / len(depth_ratios)
        d_ok = -0.14 <= mean_depth_err <= 0.16
        checks.append({"metric": "side_peduncle_depth_mean", "err_pct": round(mean_depth_err * 100.0, 1), "pass": d_ok})
        if not d_ok:
            failures.append(f"blueprint_side_depth_shrunk: mean_err={mean_depth_err*100:+.1f}% outside [-14%, +16%]")
    if back_errs:
        mean_back_err = sum(back_errs) / len(back_errs)
        b_ok = abs(mean_back_err) <= 28.0
        checks.append({"metric": "side_dorsal_back_y_mean", "err_mm": round(mean_back_err, 1), "pass": b_ok})
        if not b_ok:
            failures.append(f"blueprint_side_back_y: mean_err={mean_back_err:+.1f}mm exceeds +-28mm")

    # 2b. Side 90° lower heel-front proximity (tightened so a heel void OR bloated forward pouch fails G1b!)
    heel_caps = (
        ((0.03, 28.0), (0.05, 26.0), (0.08, 28.0))
        if form == "chibi"
        else ((0.03, 28.0), (0.05, 26.0), (0.08, 28.0))
    )
    heel_abs_cap_3pct = 28.0 if form == "chibi" else 38.0
    for zf, cap_mm in heel_caps:
        ref_f_h = _interp_slice(side_slices, zf, "front_from_heel_H")
        act_f = _interp_slice(actual_slices, zf, "min_y_mm")
        if ref_f_h is not None and act_f is not None:
            ref_f = heel_mm + ref_f_h * H_mm
            gap_err = act_f - ref_f
            abs_behind_heel = act_f - heel_mm
            abs_ok = True if zf > 0.035 else (abs_behind_heel <= heel_abs_cap_3pct)
            # At 3%H allow sleek heel-hugging curves down to heel+12mm even when 4K curves farther back,
            # while still rejecting any forward-protruding chin/pouch (< heel+12mm at 3%H or < ref-30mm at 5/8%H).
            pouch_fail = (act_f < min(ref_f - 30.0, heel_mm + 12.0)) if zf <= 0.035 else (gap_err < -30.0)
            ok_hf = (not pouch_fail) and (gap_err <= cap_mm) and abs_ok
            checks.append({
                "metric": f"side_heel_front_{int(round(zf*100))}pctH",
                "target_mm": round(ref_f, 1),
                "actual_mm": round(act_f, 1),
                "err_mm": round(gap_err, 1),
                "behind_heel_mm": round(abs_behind_heel, 1),
                "pass": ok_hf,
            })
            if not abs_ok:
                failures.append(
                    f"blueprint_side_heel_ground_{int(round(zf*100))}pctH: front={act_f:.1f}mm exceeds heel+{heel_abs_cap_3pct:.0f}mm ({heel_mm + heel_abs_cap_3pct:.1f}mm)"
                )
            if gap_err > cap_mm:
                failures.append(
                    f"blueprint_side_heel_void_{int(round(zf*100))}pctH: front={act_f:.1f}mm vs 4K {ref_f:.1f}mm ({gap_err:+.1f}mm > {cap_mm:.0f}mm)"
                )
            elif pouch_fail:
                failures.append(
                    f"blueprint_side_heel_pouch_{int(round(zf*100))}pctH: front={act_f:.1f}mm vs 4K {ref_f:.1f}mm ({gap_err:+.1f}mm < -30mm)"
                )

    # 2c. Side 90° horizontal fluke blade reach (sampled in true 3D horizontal fluke plane, NOT 2D perspective-high 7-11%H!)
    fluke_dorsal_specs = (
        ((0.03, -34.0, 38.0), (0.05, -36.0, 38.0))
        if form == "chibi"
        else ((0.015, -34.0, 38.0), (0.03, -42.0, 38.0))
    )
    for zf, lo_mm, hi_mm in fluke_dorsal_specs:
        ref_b_h = _interp_slice(side_slices, zf, "back_from_heel_H")
        act_b = _interp_slice(actual_slices, zf, "max_y_mm")
        if ref_b_h is not None and act_b is not None:
            ref_b = heel_mm + ref_b_h * H_mm
            err_mm = act_b - ref_b
            ok_fd = lo_mm <= err_mm <= hi_mm
            lbl_pct = f"{zf*100:.1f}".rstrip("0").rstrip(".")
            checks.append({
                "metric": f"side_fluke_dorsal_{lbl_pct}pctH",
                "target_mm": round(ref_b, 1),
                "actual_mm": round(act_b, 1),
                "err_mm": round(err_mm, 1),
                "pass": ok_fd,
            })
            if not ok_fd:
                failures.append(
                    f"blueprint_side_fluke_dorsal_{lbl_pct}pctH: back={act_b:.1f}mm vs 4K {ref_b:.1f}mm ({err_mm:+.1f}mm outside [{lo_mm:+.0f}, {hi_mm:+.0f}]mm)"
                )

    # 3. Rear 180° horizontal fluke-blade & peduncle width profile
    rear_slices = ref_px["rear"]["rear_tail_slices"]
    sh_zs = (0.03, 0.05) if form == "chibi" else (0.03,)
    rounded = g1_metrics.get("fluke_profile") == "rounded"
    if rounded:
        sh_zs = (0.03, 0.05, 0.07, 0.09, 0.11) if form == "chibi" else (0.03, 0.05, 0.07, 0.09)
    ped_zs = (0.22, 0.30, 0.35) if form == "chibi" else (0.26, 0.35, 0.40, 0.45)
    for zf, metric_pfx, fail_pfx, lo_t, hi_t in [
        *((z, "rear_fluke_w", "blueprint_rear_fluke", -0.18, 0.22) for z in sh_zs),
        *((z, "rear_peduncle_w", "blueprint_rear_peduncle", -0.18, 0.24) for z in ped_zs),
    ]:
        ref_w_sk = _interp_slice(rear_slices, zf, "width_over_skirt")
        act_w = _interp_slice(actual_slices, zf, "width_x_mm")
        if rounded and zf in sh_zs:
            # Interpolating from the narrow peduncle or from neighbouring
            # slices can hide a missing shoulder measurement.
            if not any(s["z_frac_H"] == zf and s.get("width_over_skirt") for s in rear_slices) or not any(
                s["z_frac_H"] == zf and s.get("width_x_mm") for s in actual_slices
            ):
                failures.append(f"blueprint_rear_fluke_missing: no width at {zf:.0%}H")
                continue
        if ref_w_sk and act_w is not None:
            ref_w = ref_w_sk * skirt_mm
            err_p = (act_w - ref_w) / max(1.0, ref_w)
            ok_s = lo_t <= err_p <= hi_t
            lbl_pct = f"{zf*100:.1f}".rstrip("0").rstrip(".")
            checks.append({
                "metric": f"{metric_pfx}_{lbl_pct}pctH",
                "target_mm": round(ref_w, 1),
                "actual_mm": round(act_w, 1),
                "err_pct": round(err_p * 100.0, 1),
                "pass": ok_s,
            })
            if not ok_s:
                failures.append(f"{fail_pfx}_{lbl_pct}pctH: {act_w:.1f}mm vs 4K {ref_w:.1f}mm ({err_p*100:+.1f}%)")

    # 4. Rear 180° fluke span & Structure-4K horizontal fluke planform chord/span
    span_t = float(hybrid["targets"]["fluke_span_mm"]["anchor_mm"])
    span_a = float(g1_metrics.get("fluke_span_mm", 0.0))
    span_err = (span_a - span_t) / max(1.0, span_t)
    span_ok = abs(span_err) <= 0.10
    checks.append({
        "metric": "rear_fluke_span",
        "target_mm": round(span_t, 1),
        "actual_mm": round(span_a, 1),
        "err_pct": round(span_err * 100.0, 1),
        "pass": span_ok,
    })
    if not span_ok:
        failures.append(f"blueprint_rear_fluke_span: {span_a:.1f}mm vs 4K {span_t:.1f}mm ({span_err*100:+.1f}%)")

    cs_t = (ref_px.get("structure", {}).get("fluke_planform") or {}).get("chord_over_span")
    cs_a = g1_metrics.get("fluke_chord_over_span")
    if isinstance(cs_t, (int, float)) and isinstance(cs_a, (int, float)) and cs_t > 0.05 and cs_a > 0.05:
        cs_err = (cs_a - cs_t) / cs_t
        cs_ok = -0.22 <= cs_err <= 0.28
        checks.append({
            "metric": "planform_chord_over_span",
            "target": round(cs_t, 3),
            "actual": round(cs_a, 3),
            "err_pct": round(cs_err * 100.0, 1),
            "pass": cs_ok,
        })
        if not cs_ok:
            failures.append(f"blueprint_planform_chord_span: {cs_a:.3f} vs 4K {cs_t:.3f} ({cs_err*100:+.1f}%)")

    return {"pass": len(failures) == 0, "failures": failures, "checks": checks}
