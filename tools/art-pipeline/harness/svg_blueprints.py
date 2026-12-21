"""Vector SVG calibration blueprints for 4K Reference vs 3D Model alignment.

Pure Python (zero third-party dependencies). Re-exported from `ref_calibration.py`
to keep all harness modules focused and strictly <= 1,000 lines.
"""

from __future__ import annotations

from html import escape
from typing import Any


def build_svg_side_blueprint(
    form: str,
    ref_px: dict[str, Any],
    hybrid: dict[str, Any],
    actual_side_slices: list[dict[str, float]] | None = None,
) -> str:
    """Generate clean vector SVG Side-90° calibration blueprint (4K target vs 3D actual + rulers)."""
    H_mm = hybrid["anchors_mm"]["crown_H_mm"]
    heel_mm = hybrid["anchors_mm"]["heel_back_y_mm"]
    w, h = 440, 340
    y_min, y_max = -120.0, max(540.0, hybrid["targets"]["tail_max_y_mm"]["h_mm"] + 160.0)
    z_max = H_mm * 0.56

    def sx(y_mm: float) -> float:
        return 48.0 + (y_mm - y_min) / (y_max - y_min) * (w - 72.0)

    def sy(z_mm: float) -> float:
        return (h - 42.0) - (z_mm / z_max) * (h - 76.0)

    ref_front, ref_back = [], []
    for s in ref_px["side"]["side_tail_slices"]:
        z = s["z_frac_H"] * H_mm
        if z > z_max:
            continue
        yf = heel_mm + s["front_from_heel_H"] * H_mm
        yb = heel_mm + s["back_from_heel_H"] * H_mm
        ref_front.append(f"{sx(yf):.1f},{sy(z):.1f}")
        ref_back.append(f"{sx(yb):.1f},{sy(z):.1f}")
    ref_poly = " ".join(ref_front + list(reversed(ref_back)))

    act_poly = ""
    if actual_side_slices:
        af, ab = [], []
        for s in actual_side_slices:
            z = float(s["z_m"]) * 1000.0
            if z > z_max:
                continue
            af.append(f"{sx(float(s['min_y_mm'])):.1f},{sy(z):.1f}")
            ab.append(f"{sx(float(s['max_y_mm'])):.1f},{sy(z):.1f}")
        if af:
            act_poly = " ".join(af + list(reversed(ab)))

    heel_x = sx(heel_mm)
    tip_t_x = sx(hybrid["targets"]["tail_max_y_mm"]["h_mm"])
    floor_y = sy(0.0)
    grid_lines = []
    for zf in (0.1, 0.2, 0.3, 0.4, 0.5):
        gy = sy(zf * H_mm)
        grid_lines.append(
            f'<line x1="44" y1="{gy:.1f}" x2="{w-18}" y2="{gy:.1f}" stroke="#e2e8f2" stroke-dasharray="3,3"/>'
            f'<text x="40" y="{gy+4:.1f}" text-anchor="end" font-size="10" fill="#64748b">{int(zf*100)}%H</text>'
        )

    act_svg = (
        f'<polygon points="{act_poly}" fill="rgba(234,88,12,0.18)" stroke="#ea580c" stroke-width="2.2"/>'
        if act_poly else ""
    )
    return (
        f'<svg viewBox="0 0 {w} {h}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="{escape(form)} Side Blueprint">'
        f'<rect width="{w}" height="{h}" rx="10" fill="#fbfdff" stroke="#d7e2f0"/>'
        f'<text x="16" y="22" font-size="13" font-weight="700" fill="#16325b">{escape(form.capitalize())} Side 90° — 4K Target (Blue) vs 3D Actual (Orange)</text>'
        + "".join(grid_lines)
        + f'<line x1="44" y1="{floor_y:.1f}" x2="{w-18}" y2="{floor_y:.1f}" stroke="#334155" stroke-width="1.5"/>'
        + f'<line x1="{heel_x:.1f}" y1="34" x2="{heel_x:.1f}" y2="{floor_y:.1f}" stroke="#dc2626" stroke-dasharray="4,3" stroke-width="1.3"/>'
        + f'<text x="{heel_x+4:.1f}" y="46" font-size="10" fill="#dc2626">Heel y={heel_mm:.0f}mm</text>'
        + f'<line x1="{tip_t_x:.1f}" y1="34" x2="{tip_t_x:.1f}" y2="{floor_y:.1f}" stroke="#0284c7" stroke-dasharray="4,3" stroke-width="1.3"/>'
        + f'<text x="{tip_t_x-4:.1f}" y="58" text-anchor="end" font-size="10" fill="#0284c7">4K Tip {hybrid["targets"]["tail_max_y_mm"]["h_mm"]:.0f}mm</text>'
        + f'<polygon points="{ref_poly}" fill="rgba(14,165,233,0.20)" stroke="#0369a1" stroke-width="2" stroke-dasharray="6,3"/>'
        + act_svg
        + f'<text x="{w-18}" y="{h-12}" text-anchor="end" font-size="10" fill="#475569">H={H_mm:.0f}mm | Reach={hybrid["targets"]["tail_reach_behind_heel_mm"]["h_mm"]:.0f}mm behind heel</text>'
        + "</svg>"
    )


def build_svg_rear_blueprint(
    form: str,
    ref_px: dict[str, Any],
    hybrid: dict[str, Any],
    actual_rear_slices: list[dict[str, float]] | None = None,
) -> str:
    """Generate clean vector SVG Rear-180° width-profile blueprint (skirt-anchored 4K target vs 3D)."""
    H_mm = hybrid["anchors_mm"]["crown_H_mm"]
    skirt_mm = hybrid["anchors_mm"]["skirt_max_w_mm"]
    w, h = 440, 340
    half_x_max = max(440.0, hybrid["targets"]["fluke_span_mm"]["anchor_mm"] * 0.62)
    z_max = H_mm * 0.56

    def sx(x_mm: float) -> float:
        return w * 0.5 + (x_mm / half_x_max) * (w * 0.43)

    def sy(z_mm: float) -> float:
        return (h - 42.0) - (z_mm / z_max) * (h - 76.0)

    ref_l, ref_r = [], []
    for s in ref_px["rear"]["rear_tail_slices"]:
        z = s["z_frac_H"] * H_mm
        if z > z_max:
            continue
        hw = 0.5 * s["width_over_skirt"] * skirt_mm
        ref_l.append(f"{sx(-hw):.1f},{sy(z):.1f}")
        ref_r.append(f"{sx(hw):.1f},{sy(z):.1f}")
    ref_poly = " ".join(ref_l + list(reversed(ref_r)))

    act_poly = ""
    if actual_rear_slices:
        al, ar = [], []
        for s in actual_rear_slices:
            z = float(s["z_m"]) * 1000.0
            if z > z_max:
                continue
            hw = 0.5 * float(s["width_x_mm"])
            al.append(f"{sx(-hw):.1f},{sy(z):.1f}")
            ar.append(f"{sx(hw):.1f},{sy(z):.1f}")
        if al:
            act_poly = " ".join(al + list(reversed(ar)))

    floor_y = sy(0.0)
    sk_l, sk_r = sx(-skirt_mm * 0.5), sx(skirt_mm * 0.5)
    grid = [
        f'<line x1="24" y1="{sy(zf*H_mm):.1f}" x2="{w-18}" y2="{sy(zf*H_mm):.1f}" stroke="#e2e8f2" stroke-dasharray="3,3"/>'
        f'<text x="22" y="{sy(zf*H_mm)+4:.1f}" font-size="10" fill="#64748b">{int(zf*100)}%</text>'
        for zf in (0.1, 0.2, 0.3, 0.4, 0.5)
    ]
    act_svg = (
        f'<polygon points="{act_poly}" fill="rgba(234,88,12,0.18)" stroke="#ea580c" stroke-width="2.2"/>'
        if act_poly else ""
    )
    return (
        f'<svg viewBox="0 0 {w} {h}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="{escape(form)} Rear Blueprint">'
        f'<rect width="{w}" height="{h}" rx="10" fill="#fbfdff" stroke="#d7e2f0"/>'
        f'<text x="16" y="22" font-size="13" font-weight="700" fill="#16325b">{escape(form.capitalize())} Rear 180° — Skirt-Anchored Width Profile</text>'
        + "".join(grid)
        + f'<line x1="{w*0.5:.1f}" y1="34" x2="{w*0.5:.1f}" y2="{floor_y:.1f}" stroke="#cbd5e1" stroke-dasharray="4,4"/>'
        + f'<line x1="{sk_l:.1f}" y1="42" x2="{sk_l:.1f}" y2="{floor_y:.1f}" stroke="#7c3aed" stroke-dasharray="3,3" stroke-width="1.1"/>'
        + f'<line x1="{sk_r:.1f}" y1="42" x2="{sk_r:.1f}" y2="{floor_y:.1f}" stroke="#7c3aed" stroke-dasharray="3,3" stroke-width="1.1"/>'
        + f'<text x="{sk_r-2:.1f}" y="48" text-anchor="end" font-size="10" fill="#7c3aed">Skirt {skirt_mm:.0f}mm</text>'
        + f'<line x1="24" y1="{floor_y:.1f}" x2="{w-18}" y2="{floor_y:.1f}" stroke="#334155" stroke-width="1.5"/>'
        + f'<polygon points="{ref_poly}" fill="rgba(14,165,233,0.20)" stroke="#0369a1" stroke-width="2" stroke-dasharray="6,3"/>'
        + act_svg
        + f'<text x="{w-18}" y="{h-12}" text-anchor="end" font-size="10" fill="#475569">4K Span: {hybrid["targets"]["fluke_span_mm"]["anchor_mm"]:.0f}mm (anchor) / {hybrid["targets"]["fluke_span_mm"]["h_mm"]:.0f}mm (H)</text>'
        + "</svg>"
    )


def build_svg_planform_and_cross_section(form: str, ref_px: dict[str, Any], actual_metrics: dict[str, Any] | None = None) -> str:
    """Generate vector schematic of Structure-4K cross-section oblateness + horizontal fluke planform."""
    w, h = 440, 312
    st = ref_px["structure"]
    asp_u = float(st.get("cross_section_upper_aspect") or 1.4)
    asp_m = float(st.get("cross_section_mid_aspect") or 1.6)
    fp = st.get("fluke_planform") or {}
    c_over_s = float(fp.get("chord_over_span") or 0.30)
    n_over_c = float(fp.get("notch_depth_over_chord") or 0.36)

    cy_el = 72.0
    rx1, ry1 = 44.0, min(36.0, 44.0 / max(0.8, asp_u))
    rx2, ry2 = 44.0, min(34.0, 44.0 / max(0.8, asp_m))
    act_aspect_svg = ""
    if actual_metrics and actual_metrics.get("peduncle_mid_depth_mm", 0) > 1.0:
        act_asp = float(actual_metrics["peduncle_mid_width_mm"]) / float(actual_metrics["peduncle_mid_depth_mm"])
        ry_act = min(38.0, 44.0 / max(0.6, act_asp))
        act_aspect_svg = (
            f'<ellipse cx="325" cy="{cy_el:.1f}" rx="44" ry="{ry_act:.1f}" fill="none" stroke="#ea580c" stroke-width="2"/>'
            f'<text x="325" y="138" text-anchor="middle" font-size="10" font-weight="600" fill="#ea580c">3D Mid W/D={act_asp:.2f}</text>'
        )

    span_px = 310.0
    chord_px = max(48.0, min(92.0, span_px * c_over_s))
    cx, top_y = w * 0.5, 162.0
    notch_y = top_y + chord_px * (1.0 - n_over_c)
    tip_y = top_y + chord_px * 0.92
    belly_y = top_y + chord_px * 1.02
    path_d = (
        f"M {cx - 22:.1f},{top_y:.1f} "
        f"C {cx - 36:.1f},{top_y + chord_px*0.24:.1f} {cx - span_px*0.33:.1f},{top_y + chord_px*0.18:.1f} {cx - span_px*0.50:.1f},{tip_y:.1f} "
        f"C {cx - span_px*0.36:.1f},{top_y + chord_px*0.86:.1f} {cx - span_px*0.24:.1f},{belly_y:.1f} {cx - span_px*0.14:.1f},{belly_y:.1f} "
        f"C {cx - span_px*0.05:.1f},{belly_y:.1f} {cx - 5:.1f},{notch_y + 8:.1f} {cx:.1f},{notch_y:.1f} "
        f"C {cx + 5:.1f},{notch_y + 8:.1f} {cx + span_px*0.05:.1f},{belly_y:.1f} {cx + span_px*0.14:.1f},{belly_y:.1f} "
        f"C {cx + span_px*0.24:.1f},{belly_y:.1f} {cx + span_px*0.36:.1f},{top_y + chord_px*0.86:.1f} {cx + span_px*0.50:.1f},{tip_y:.1f} "
        f"C {cx + span_px*0.33:.1f},{top_y + chord_px*0.18:.1f} {cx + 36:.1f},{top_y + chord_px*0.24:.1f} {cx + 22:.1f},{top_y:.1f} Z"
    )
    return (
        f'<svg viewBox="0 0 {w} {h}" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="{escape(form)} Structure Schematic">'
        f'<rect width="{w}" height="{h}" rx="10" fill="#fbfdff" stroke="#d7e2f0"/>'
        f'<text x="16" y="22" font-size="13" font-weight="700" fill="#16325b">{escape(form.capitalize())} Structure-4K — Cross-Sections &amp; Horizontal Flukes</text>'
        f'<ellipse cx="115" cy="{cy_el:.1f}" rx="{rx1:.1f}" ry="{ry1:.1f}" fill="rgba(14,165,233,0.16)" stroke="#0369a1" stroke-width="2" stroke-dasharray="5,3"/>'
        f'<text x="115" y="124" text-anchor="middle" font-size="10" fill="#0369a1">Upper CS W/D={asp_u:.2f}</text>'
        f'<ellipse cx="325" cy="{cy_el:.1f}" rx="{rx2:.1f}" ry="{ry2:.1f}" fill="rgba(14,165,233,0.16)" stroke="#0369a1" stroke-width="2" stroke-dasharray="5,3"/>'
        f'<text x="325" y="124" text-anchor="middle" font-size="10" fill="#0369a1">4K Mid CS W/D={asp_m:.2f}</text>'
        + act_aspect_svg
        + f'<path d="{path_d}" fill="rgba(14,165,233,0.22)" stroke="#0369a1" stroke-width="2"/>'
        + f'<circle cx="{cx:.1f}" cy="{notch_y:.1f}" r="3.5" fill="#dc2626"/>'
        + f'<text x="16" y="{h-14}" font-size="10" fill="#475569">Horizontal Fluke Planform: Chord/Span={c_over_s:.2f} | Notch/Chord={n_over_c:.2f} | Bloomer tail-hole (Q2)</text>'
        + "</svg>"
    )
