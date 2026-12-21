"""4K Reference Pixel Calibration, Hybrid Anchor Scaling, Silhouette IoU & SVG Schematics.

Pure Python + Pillow (zero numpy/OpenCV dependencies) so it runs identically inside
the repository `uv` lockfile and unit tests without Blender.
Never hardcodes personal paths; resolves 4K reference folder from `.local/references.json`.
"""

from __future__ import annotations

import json
import math
from html import escape
from pathlib import Path
from typing import Any

from PIL import Image, ImageDraw

try:
    from .svg_blueprints import (  # noqa: F401
        audit_reference_contradictions,
        build_svg_planform_and_cross_section,
        build_svg_rear_blueprint,
        build_svg_side_blueprint,
    )
except ImportError:
    from svg_blueprints import (  # noqa: F401
        audit_reference_contradictions,
        build_svg_planform_and_cross_section,
        build_svg_rear_blueprint,
        build_svg_side_blueprint,
    )

# Verified normalized/pixel ROIs on the 6 local 4K reference sheets.
# Used purely for local measurement & cropping; never published.
SHEET_PANEL_SPECS = {
    "chibi": {
        "3view": {"file": "chibi-3view-4k.png", "side": (0.047, 0.014, 0.333, 0.880), "rear3q": (0.338, 0.014, 0.646, 0.880), "rear": (0.672, 0.014, 0.953, 0.880)},
        "5view": {
            "file": "chibi-5view-details-4k.png",
            "front": (0.018, 0.048, 0.214, 0.595), "angle": (0.215, 0.048, 0.415, 0.595), "side": (0.400, 0.048, 0.605, 0.595),
            "rear3q": (0.595, 0.048, 0.790, 0.595), "rear": (0.785, 0.048, 0.985, 0.595),
            "details": {
                "face": (0.012, 0.674, 0.201, 0.938), "ears": (0.216, 0.674, 0.348, 0.938), "collar": (0.363, 0.674, 0.491, 0.938),
                "apron": (0.506, 0.674, 0.666, 0.938), "tail_rear": (0.680, 0.674, 0.844, 0.938), "shoes": (0.858, 0.674, 0.988, 0.938),
            },
        },
        "structure": {
            "file": "chibi-3view-structure-4k.png",
            "cs_upper": (0.684, 0.556, 0.834, 0.654), "cs_mid": (0.854, 0.576, 0.980, 0.646), "fluke_planform": (0.688, 0.665, 0.978, 0.742),
            "bloomer_row": (0.018, 0.360, 0.982, 0.536), "bloomer_hole": (0.278, 0.362, 0.456, 0.534), "bloomer_tail_in": (0.504, 0.362, 0.704, 0.534),
            "skeleton_side": (0.018, 0.560, 0.324, 0.746), "muscle_side": (0.348, 0.560, 0.654, 0.746),
            "lift_bloomer": (0.336, 0.770, 0.692, 0.980), "tail_hole_macro": (0.718, 0.770, 0.980, 0.980),
        },
    },
    "mature": {
        "3view": {"file": "mature-3view-4k.png", "side": (0.043, 0.008, 0.344, 0.945), "rear3q": (0.344, 0.008, 0.662, 0.945), "rear": (0.660, 0.008, 0.964, 0.945)},
        "5view": {
            "file": "mature-5view-details-4k.png",
            "front": (0.025, 0.012, 0.222, 0.660), "angle": (0.232, 0.012, 0.428, 0.660), "side": (0.430, 0.012, 0.608, 0.660),
            "rear3q": (0.608, 0.012, 0.790, 0.660), "rear": (0.785, 0.012, 0.985, 0.660),
            "details": {
                "face": (0.012, 0.700, 0.180, 0.970), "ears": (0.194, 0.700, 0.328, 0.970), "collar": (0.342, 0.700, 0.486, 0.970),
                "apron": (0.500, 0.700, 0.662, 0.970), "tail_rear": (0.676, 0.700, 0.830, 0.970), "shoes": (0.844, 0.700, 0.988, 0.970),
            },
        },
        "structure": {
            "file": "mature-3view-structure-4k.png",
            "cs_upper": (0.670, 0.570, 0.822, 0.690), "cs_mid": (0.824, 0.580, 0.984, 0.675), "fluke_planform": (0.672, 0.680, 0.978, 0.775),
            "bloomer_row": (0.018, 0.388, 0.982, 0.552), "bloomer_hole": (0.295, 0.390, 0.468, 0.550), "bloomer_tail_in": (0.540, 0.390, 0.708, 0.550),
            "skeleton_side": (0.018, 0.574, 0.314, 0.772), "muscle_side": (0.338, 0.574, 0.636, 0.772),
            "lift_bloomer": (0.280, 0.796, 0.684, 0.980), "tail_hole_macro": (0.708, 0.796, 0.980, 0.980),
        },
    },
}


def _is_nonwhite(r: int, g: int, b: int) -> bool:
    return r < 242 or g < 242 or b < 242

def _is_tail_blue(r: int, g: int, b: int) -> bool:
    return (b > r + 26 and b > 105) or (b > r + 14 and b > 165 and g > 140)

def _is_hair_blue(r: int, g: int, b: int) -> bool:
    return b > r + 35 and b > 100 and r < 145

def _is_skin(r: int, g: int, b: int) -> bool:
    return r > 205 and g > 155 and b > 130 and (r - b) > 18 and (r - g) > 8

def _is_shoe_dark(r: int, g: int, b: int) -> bool:
    return b < 110 and r < 80 and g < 80 and (r + g + b) < 230

def _norm_box(w: int, h: int, bn: tuple[float, float, float, float]) -> tuple[int, int, int, int]:
    return (int(round(w * bn[0])), int(round(h * bn[1])), int(round(w * bn[2])), int(round(h * bn[3])))

def _row_spans(px, x0: int, x1: int, y: int, pred) -> tuple[int, int, int] | None:
    xs = [x for x in range(x0, x1) if pred(*px[x, y])]
    return (xs[0], xs[-1], len(xs)) if xs else None


def measure_4k_reference_pack(ref_dir: Path, form: str, ruler_out_dir: Path | None = None) -> dict[str, Any]:
    """Measure exact pixel ratios from 3view-4k, 5view-details-4k, and 3view-structure-4k."""
    if form not in SHEET_PANEL_SPECS:
        raise ValueError(f"Unsupported form: {form}")
    spec = SHEET_PANEL_SPECS[form]
    p3 = ref_dir / spec["3view"]["file"]
    ps = ref_dir / spec["structure"]["file"]
    if not p3.is_file() or not ps.is_file():
        raise FileNotFoundError(f"Missing 4K sheets in {ref_dir}: {p3.name} / {ps.name}")

    result: dict[str, Any] = {"form": form}

    # --- 1. Measure 3-view (Side 90° + Rear 180°) ---
    with Image.open(p3) as raw3:
        im3 = raw3.convert("RGB")
    w3, h3 = im3.size
    px3 = im3.load()
    ov3 = im3.copy() if ruler_out_dir else None
    d3 = ImageDraw.Draw(ov3) if ov3 else None

    for pname in ("side", "rear"):
        x0, y0, x1, y1 = _norm_box(w3, h3, spec["3view"][pname])
        row_info = {}
        for y in range(y0, y1):
            sp = _row_spans(px3, x0, x1, y, _is_nonwhite)
            if sp and sp[2] >= 6:
                row_info[y] = sp
        ys_present = sorted(row_info.keys())
        y_ahoge = ys_present[0]
        y_bot_approx = ys_present[-1]
        approx_h = y_bot_approx - y_ahoge

        min_hair_w = 240 if form == "chibi" else 160
        y_crown = y_ahoge + int(0.10 * approx_h)
        for y in range(y_ahoge + int(0.08 * approx_h), y_ahoge + int(0.30 * approx_h)):
            sp_b = _row_spans(px3, x0, x1, y, _is_hair_blue)
            if sp_b and (sp_b[1] - sp_b[0]) >= min_hair_w and sp_b[2] >= min_hair_w * 0.60:
                y_crown = y
                break

        if pname == "side":
            # Locate calf/shin skin X span first so shoe search stays directly beneath the ankle
            # and NEVER latches onto the dark outline at the bottom of the whale tail!
            calf_l_xs, calf_r_xs = [], []
            for zf in (0.12, 0.16, 0.20, 0.24):
                yy = int(round(y_bot_approx - zf * approx_h))
                sp = _row_spans(px3, x0, x0 + int((x1 - x0) * 0.65), yy, _is_skin)
                if sp and sp[2] >= max(6, int(0.010 * approx_h)):
                    calf_l_xs.append(sp[0])
                    calf_r_xs.append(sp[1])
            x_calf_l = min(calf_l_xs) if calf_l_xs else x0 + int((x1 - x0) * 0.18)
            x_calf = max(calf_r_xs) if calf_r_xs else x0 + int((x1 - x0) * 0.44)

            shoe_lo = max(x0, x_calf_l - int(0.18 * approx_h))
            shoe_hi = min(x1, x_calf + int(0.018 * approx_h))
            min_shoe_px = max(14, int(0.032 * approx_h))
            min_shoe_w = max(24, int(0.055 * approx_h))
            gap_break = max(16, int(0.025 * approx_h))
            shoe_rows = []
            for y in range(y_bot_approx - int(0.14 * approx_h), y_bot_approx + 1):
                xs_d = [x for x in range(shoe_lo, shoe_hi) if _is_shoe_dark(*px3[x, y])]
                if len(xs_d) < min_shoe_px:
                    continue
                runs = []
                rs = rp = xs_d[0]
                rc = 1
                for x in xs_d[1:]:
                    if x - rp > gap_break:
                        runs.append((rs, rp, rc))
                        rs, rc = x, 1
                    else:
                        rc += 1
                    rp = x
                runs.append((rs, rp, rc))
                best_run = max(runs, key=lambda r: r[2])
                if (best_run[1] - best_run[0]) >= min_shoe_w:
                    shoe_rows.append((y, best_run))
            if shoe_rows:
                y_sole = shoe_rows[-1][0]
                h_crown = max(1, y_sole - y_crown)
                low_shoe = [sp for y, sp in shoe_rows if y >= y_sole - int(0.055 * h_crown)]
                x_toe = min(sp[0] for sp in low_shoe)
                x_heel = max(sp[1] for sp in low_shoe)
            else:
                y_sole = y_bot_approx
                h_crown = max(1, y_sole - y_crown)
                fb_sp = row_info.get(y_sole, (x0 + (x1 - x0) // 4, x0 + (x1 - x0) // 2, 1))
                x_toe, x_heel = fb_sp[0], min(shoe_hi, fb_sp[1])
            x_mid = int(round(0.5 * (x_toe + x_heel)))

            # Hair max backward protrusion (stay strictly inside side panel left of neighbor!)
            hz0, hz1 = (0.40, 0.90) if form == "chibi" else (0.58, 0.92)
            hair_x_lim = min(x1 - 20, x_heel + int((0.28 if form == "chibi" else 0.20) * h_crown))
            hair_back_max = x_mid
            for y in range(int(y_sole - hz1 * h_crown), int(y_sole - hz0 * h_crown)):
                sp_h = _row_spans(px3, x0, hair_x_lim, y, _is_hair_blue)
                if sp_h and sp_h[1] > hair_back_max:
                    hair_back_max = sp_h[1]

            # Stratified tail side slices (front/back strictly relative to TRUE shoe heel)
            # Chibi's navy dress skirt & hair completely occlude the tail above 25%H in Side 90°,
            # so sample only the visible unoccluded tail range to keep the blue blueprint artifact-free.
            side_slices = []
            tail_max_x = x_heel
            white_break = max(12, int(0.012 * h_crown))
            side_zfs = (
                (0.01, 0.03, 0.05, 0.08, 0.12, 0.16, 0.20, 0.25)
                if form == "chibi"
                else (0.01, 0.03, 0.05, 0.08, 0.12, 0.16, 0.20, 0.25, 0.30, 0.35, 0.40, 0.45)
            )
            for zf in side_zfs:
                yy = int(round(y_sole - zf * h_crown))
                if yy < y0 or yy >= y1:
                    continue
                sx0 = x_heel - 4 if zf <= 0.11 else x_calf - 4
                sx_lim = x1 - 4 if zf <= 0.15 else min(x1 - 12, x_heel + int(0.24 * h_crown))
                # Collect contiguous tail runs across [sx0, sx_lim] so a tiny 2px shoe/skirt outline
                # at sx0 never aborts the scan before reaching the main whale-tail body.
                runs: list[tuple[int, int]] = []
                in_tail, w_gap, tx0, tx1 = False, 0, None, None
                for x in range(max(x0, sx0), sx_lim):
                    r, g, b = px3[x, yy]
                    is_tb = _is_tail_blue(r, g, b)
                    if not in_tail:
                        if is_tb:
                            in_tail, tx0, tx1, w_gap = True, x, x, 0
                    elif _is_nonwhite(r, g, b) and (zf <= 0.15 or is_tb or (x - tx1) <= 10):
                        tx1, w_gap = x, 0
                    else:
                        w_gap += 1
                        if w_gap >= white_break:
                            if tx0 is not None and tx1 is not None and (tx1 - tx0) >= 10:
                                runs.append((tx0, tx1))
                            in_tail, w_gap, tx0, tx1 = False, 0, None, None
                if in_tail and tx0 is not None and tx1 is not None and (tx1 - tx0) >= 10:
                    runs.append((tx0, tx1))
                if runs:
                    tx0, tx1 = max(runs, key=lambda r: r[1] - r[0])
                    # Extend left smoothly across pearlescent lavender-white ventral belly (stopping at skin, shoe, or bg)
                    bx = tx0 - 1
                    min_bx = max(x0, (x_heel - 2) if zf <= 0.11 else (sx0 - 12))
                    while bx > min_bx:
                        r, g, b = px3[bx, yy]
                        if _is_skin(r, g, b) or _is_shoe_dark(r, g, b) or (r >= 247 and g >= 247 and b >= 247) or b < r - 4:
                            break
                        tx0, bx = bx, bx - 1
                    if zf <= 0.15 and tx1 > tail_max_x:
                        tail_max_x = tx1
                    side_slices.append({
                        "z_frac_H": zf,
                        "front_from_heel_H": round((tx0 - x_heel) / h_crown, 4),
                        "back_from_heel_H": round((tx1 - x_heel) / h_crown, 4),
                        "depth_H": round((tx1 - tx0) / h_crown, 4),
                    })
                    if d3:
                        d3.line((tx0, yy, tx1, yy), fill="#00d8e0", width=2)

            if d3:
                d3.line((x0, y_crown, x1, y_crown), fill="#00aa00", width=2)
                d3.line((x0, y_sole, x1, y_sole), fill="#ee0000", width=2)
                d3.line((x_heel, y_crown, x_heel, y_sole + 12), fill="#cc0000", width=2)
                d3.line((hair_back_max, y_crown, hair_back_max, y_sole + 12), fill="#0077ff", width=2)
                d3.line((tail_max_x, y_crown, tail_max_x, y_sole + 12), fill="#009966", width=2)

            result["side"] = {
                "H_crown_px": h_crown,
                "shoe_len_H": round((x_heel - x_toe) / h_crown, 4),
                "hair_back_from_heel_H": round((hair_back_max - x_heel) / h_crown, 4),
                "tail_tip_from_heel_H": round((tail_max_x - x_heel) / h_crown, 4),
                "tail_tip_from_mid_H": round((tail_max_x - x_mid) / h_crown, 4),
                "side_tail_slices": side_slices,
            }
        else:
            mid_head_y = y_crown + int(0.12 * approx_h)
            sp_head = _row_spans(px3, x0, x1, mid_head_y, _is_hair_blue)
            cx = int(round(0.5 * (sp_head[0] + sp_head[1]))) if sp_head else (x0 + x1) // 2

            sole_cands = []
            for y in range(y_bot_approx - int(0.08 * approx_h), y_bot_approx + 1):
                sp_d = _row_spans(px3, cx - int(0.18 * approx_h), cx + int(0.18 * approx_h), y, _is_shoe_dark)
                if sp_d and sp_d[2] >= 12:
                    sole_cands.append(y)
            fluke_bot_y = y_bot_approx
            for y in range(y_bot_approx, y_bot_approx - int(0.08 * approx_h), -1):
                sp_f = _row_spans(px3, x0, x1, y, lambda r, g, b: b > r + 40 and (r + g + b) < 520)
                if sp_f and sp_f[2] >= 25:
                    fluke_bot_y = y
                    break
            y_sole = max(sole_cands[-1] if sole_cands else fluke_bot_y, fluke_bot_y)
            h_crown = y_sole - y_crown

            sk_z0, sk_z1 = (0.21, 0.36) if form == "chibi" else (0.31, 0.45)
            skirt_w = 0
            skirt_y = y_sole
            for y in range(int(y_sole - sk_z1 * h_crown), int(y_sole - sk_z0 * h_crown)):
                sp = row_info.get(y)
                if sp and (sp[1] - sp[0]) > skirt_w:
                    skirt_w = sp[1] - sp[0]
                    skirt_y = y
            sp_sk = row_info.get(skirt_y)
            if sp_sk:
                cx = int(round(0.5 * (sp_sk[0] + sp_sk[1])))

            # Waist bow width: sample true bow-loop vertical band inside central torso window
            # (strictly inside sleeve cuff X so cuffs never bleed in, while crossing hair/knot creases cleanly).
            def _is_bow_satin(r: int, g: int, b: int) -> bool:
                return r > 188 and g > 182 and b > 200 and (b - r) < 48

            bw_z0, bw_z1 = (0.45, 0.51) if form == "chibi" else (0.63, 0.69)
            bow_half_lim = int((0.165 if form == "chibi" else 0.105) * h_crown)
            bow_w = 0
            bow_y = y_sole
            for y in range(int(y_sole - bw_z1 * h_crown), int(y_sole - bw_z0 * h_crown)):
                sp_b = _row_spans(px3, max(x0, cx - bow_half_lim), min(x1, cx + bow_half_lim), y, _is_bow_satin)
                if sp_b and sp_b[2] >= 24 and (sp_b[1] - sp_b[0]) > bow_w:
                    bow_w = sp_b[1] - sp_b[0]
                    bow_y = y

            hr_z0, hr_z1 = (0.46, 0.82) if form == "chibi" else (0.64, 0.88)
            hair_w = 0
            for y in range(int(y_sole - hr_z1 * h_crown), int(y_sole - hr_z0 * h_crown)):
                sp_hr = _row_spans(px3, x0, x1, y, _is_hair_blue)
                if sp_hr and (sp_hr[1] - sp_hr[0]) > hair_w:
                    hair_w = sp_hr[1] - sp_hr[0]

            hd_z = 0.82 if form == "chibi" else 0.92
            sp_hd = _row_spans(px3, x0, x1, int(round(y_sole - hd_z * h_crown)), _is_hair_blue)
            head_w = (sp_hd[1] - sp_hd[0]) if sp_hd else 0

            def _central_blue_span(y: int, max_half: int) -> tuple[int, int] | None:
                if not any(_is_tail_blue(*px3[xx, y]) for xx in range(cx - 10, cx + 11)):
                    xs_b = [x for x in range(max(x0, cx - max_half), min(x1, cx + max_half)) if _is_tail_blue(*px3[x, y])]
                    return (xs_b[0], xs_b[-1]) if len(xs_b) >= 10 else None
                lx = rx = cx
                for step, bound, is_left in ((-1, max(x0, cx - max_half), True), (1, min(x1, cx + max_half), False)):
                    gap = 0
                    for x in range(cx, bound, step):
                        if _is_tail_blue(*px3[x, y]):
                            if is_left:
                                lx = x
                            else:
                                rx = x
                            gap = 0
                        else:
                            gap += 1
                            if gap > 14:
                                break
                return (lx, rx) if (rx - lx) >= 10 else None

            rear_slices = []
            max_fluke_w = 0
            for zf in (0.015, 0.03, 0.05, 0.07, 0.09, 0.11, 0.14, 0.18, 0.22, 0.26, 0.30, 0.35, 0.40, 0.45):
                yy = int(round(y_sole - zf * h_crown))
                if yy < y0 or yy >= y1:
                    continue
                lim = (x1 - x0) // 2 if zf <= 0.14 else int(skirt_w * 0.34)
                sp_t = _central_blue_span(yy, lim)
                if sp_t:
                    tx0, tx1 = sp_t
                    tw = tx1 - tx0
                    if zf <= 0.14 and tw > max_fluke_w:
                        max_fluke_w = tw
                    rear_slices.append({
                        "z_frac_H": zf,
                        "width_H": round(tw / h_crown, 4),
                        "width_over_skirt": round(tw / max(1, skirt_w), 4),
                    })
                    if d3:
                        d3.line((tx0, yy, tx1, yy), fill="#00d8e0", width=2)

            # Mid-lobe vertical height at u = 0.28 of fluke span
            lobe_tops = []
            for sign in (-1, 1):
                lx = int(round(cx + sign * 0.28 * max_fluke_w))
                ys_l = [y for y in range(int(y_sole - 0.18 * h_crown), y_sole + 6) if _is_tail_blue(*px3[lx, y])]
                if ys_l:
                    lobe_tops.append((y_sole - ys_l[0]) / h_crown)
                    if d3:
                        d3.line((lx, ys_l[0], lx, ys_l[-1]), fill="#ff00aa", width=2)

            if d3:
                d3.line((x0, y_crown, x1, y_crown), fill="#00aa00", width=2)
                d3.line((x0, y_sole, x1, y_sole), fill="#ee0000", width=2)
                d3.line((cx - bow_w // 2, bow_y, cx + bow_w // 2, bow_y), fill="#ff6600", width=3)

            result["rear"] = {
                "H_crown_px": h_crown,
                "head_w_H": round(head_w / h_crown, 4),
                "hair_max_w_H": round(hair_w / h_crown, 4),
                "hair_w_over_head": round(hair_w / max(1, head_w), 4),
                "bow_w_H": round(bow_w / h_crown, 4),
                "bow_w_over_skirt": round(bow_w / max(1, skirt_w), 4),
                "bow_z_H": round((y_sole - bow_y) / h_crown, 4),
                "skirt_max_w_H": round(skirt_w / h_crown, 4),
                "skirt_max_z_H": round((y_sole - skirt_y) / h_crown, 4),
                "fluke_span_H": round(max_fluke_w / h_crown, 4),
                "fluke_span_over_skirt": round(max_fluke_w / max(1, skirt_w), 4),
                "mid_lobe_top_z_H": round(sum(lobe_tops) / max(1, len(lobe_tops)), 4),
                "rear_tail_slices": rear_slices,
            }

    if ov3 and ruler_out_dir:
        ruler_out_dir.mkdir(parents=True, exist_ok=True)
        ov3.resize((w3 // 2, h3 // 2), Image.Resampling.LANCZOS).save(ruler_out_dir / f"{form}_3view_ruler.png")

    # --- 2. Measure structure-4k cross-sections & border-free top-down fluke planform ---
    with Image.open(ps) as raws:
        ims = raws.convert("RGB")
    ws, hs = ims.size
    pxs = ims.load()

    def _tight_bbox(box_norm, pred):
        bx0, by0, bx1, by1 = _norm_box(ws, hs, box_norm)
        xs, ys = [], []
        for y in range(by0, by1):
            for x in range(bx0, bx1):
                if pred(*pxs[x, y]):
                    xs.append(x)
                    ys.append(y)
        return (min(xs), min(ys), max(xs), max(ys)) if xs else None

    cs_u = _tight_bbox(spec["structure"]["cs_upper"], lambda r, g, b: r < 232 or g < 232 or b < 232)
    cs_m = _tight_bbox(spec["structure"]["cs_mid"], lambda r, g, b: r < 232 or g < 232 or b < 232)
    flk = _tight_bbox(spec["structure"]["fluke_planform"], _is_tail_blue)

    struct_out: dict[str, Any] = {}
    if cs_u:
        struct_out["cross_section_upper_aspect"] = round((cs_u[2] - cs_u[0]) / max(1, cs_u[3] - cs_u[1]), 3)
    if cs_m:
        struct_out["cross_section_mid_aspect"] = round((cs_m[2] - cs_m[0]) / max(1, cs_m[3] - cs_m[1]), 3)
    if flk:
        fx0, fy0, fx1, fy1 = flk
        fw, fh = max(1, fx1 - fx0), max(1, fy1 - fy0)
        fcx = (fx0 + fx1) // 2
        stalk_xs = [x for x in range(fx0, fx1) if _is_tail_blue(*pxs[x, fy0 + 6])]
        stalk_w = (stalk_xs[-1] - stalk_xs[0]) if len(stalk_xs) >= 4 else 0
        # Walk upward from fy1 at fcx to find the crisp central V-notch apex
        notch_y = fy1
        for y in range(fy1, fy0, -1):
            if sum(1 for dx in (-2, -1, 0, 1, 2) if _is_tail_blue(*pxs[fcx + dx, y])) >= 3:
                notch_y = y
                break
        planform_curve = []
        half_span = fw * 0.5
        for frac in (0.0, 0.15, 0.30, 0.45, 0.60, 0.75, 0.90):
            xx = int(round(fcx + frac * half_span))
            ys_c = [y for y in range(fy0, fy1 + 1) if _is_tail_blue(*pxs[xx, y])]
            if ys_c:
                planform_curve.append({
                    "u_half_span": frac,
                    "lead_y_over_span": round((ys_c[0] - fy0) / fw, 4),
                    "trail_y_over_span": round((ys_c[-1] - fy0) / fw, 4),
                    "chord_over_span": round((ys_c[-1] - ys_c[0]) / fw, 4),
                })
        struct_out["fluke_planform"] = {
            "chord_over_span": round(fh / fw, 4),
            "stalk_w_over_span": round(stalk_w / fw, 4),
            "notch_depth_over_chord": round((fy1 - notch_y) / fh, 4),
            "notch_depth_over_span": round((fy1 - notch_y) / fw, 4),
            "curve": planform_curve,
        }
    result["structure"] = struct_out
    return result


def compute_hybrid_targets(ref_px: dict[str, Any], model_anchors: dict[str, float], form: str) -> dict[str, Any]:
    """Compute Q1 hybrid anchor targets: vertical/reach/gap by H ratio, lateral widths by local anchors.

    Returns rows showing BOTH `%H` target and local-anchor target side-by-side for full transparency.
    """
    H = float(model_anchors["crown_z_m"])
    heel_y = float(model_anchors["heel_back_y_m"])
    skirt_w = float(model_anchors["skirt_max_w_m"])
    head_w = float(model_anchors.get("head_w_m", skirt_w * 0.6))

    side = ref_px["side"]
    rear = ref_px["rear"]
    struct = ref_px["structure"]

    def _slice_at(slices: list[dict], z_target: float, key: str) -> float | None:
        if not slices:
            return None
        best = min(slices, key=lambda s: abs(s["z_frac_H"] - z_target))
        return float(best[key]) if abs(best["z_frac_H"] - z_target) <= 0.045 else None

    z_waist = 0.18 if form == "chibi" else 0.20
    z_mid = 0.28 if form == "chibi" else 0.35
    z_mid_side = 0.20 if form == "chibi" else 0.35
    z_upper = 0.35 if form == "chibi" else 0.45

    fluke_span_h_mm = rear["fluke_span_H"] * H * 1000.0
    fluke_span_anc_mm = rear["fluke_span_over_skirt"] * skirt_w * 1000.0

    waist_h_mm = (_slice_at(rear["rear_tail_slices"], z_waist, "width_H") or 0.10) * H * 1000.0
    waist_anc_mm = (_slice_at(rear["rear_tail_slices"], z_waist, "width_over_skirt") or 0.20) * skirt_w * 1000.0

    mid_w_h_mm = (_slice_at(rear["rear_tail_slices"], z_mid, "width_H") or 0.16) * H * 1000.0
    mid_w_anc_mm = (_slice_at(rear["rear_tail_slices"], z_mid, "width_over_skirt") or 0.32) * skirt_w * 1000.0

    upper_w_h_mm = (_slice_at(rear["rear_tail_slices"], z_upper, "width_H") or 0.18) * H * 1000.0
    upper_w_anc_mm = (_slice_at(rear["rear_tail_slices"], z_upper, "width_over_skirt") or 0.40) * skirt_w * 1000.0

    bow_w_h_mm = rear["bow_w_H"] * H * 1000.0
    bow_w_anc_mm = rear["bow_w_over_skirt"] * skirt_w * 1000.0

    hair_w_h_mm = rear["hair_max_w_H"] * H * 1000.0
    hair_w_anc_mm = rear["hair_w_over_head"] * head_w * 1000.0

    tail_reach_behind_heel_mm = side["tail_tip_from_heel_H"] * H * 1000.0
    tail_max_y_mm = heel_y * 1000.0 + tail_reach_behind_heel_mm
    hair_max_y_mm = heel_y * 1000.0 + side["hair_back_from_heel_H"] * H * 1000.0
    ankle_dorsal_back_mm = heel_y * 1000.0 + (_slice_at(side["side_tail_slices"], z_waist, "back_from_heel_H") or 0.06) * H * 1000.0
    ped_depth_mm = (_slice_at(side["side_tail_slices"], z_mid_side, "depth_H") or 0.12) * H * 1000.0

    return {
        "form": form,
        "anchors_mm": {
            "crown_H_mm": round(H * 1000.0, 1),
            "heel_back_y_mm": round(heel_y * 1000.0, 1),
            "skirt_max_w_mm": round(skirt_w * 1000.0, 1),
            "head_w_mm": round(head_w * 1000.0, 1),
        },
        "targets": {
            "tail_reach_behind_heel_mm": {"rule": "H", "h_mm": round(tail_reach_behind_heel_mm, 1), "anchor_mm": round(tail_reach_behind_heel_mm, 1), "ratio_H": side["tail_tip_from_heel_H"]},
            "tail_max_y_mm": {"rule": "H", "h_mm": round(tail_max_y_mm, 1), "anchor_mm": round(tail_max_y_mm, 1), "ratio_H": round(tail_max_y_mm / (H * 1000.0), 4)},
            "ankle_dorsal_y_mm": {"rule": "H", "h_mm": round(ankle_dorsal_back_mm, 1), "anchor_mm": round(ankle_dorsal_back_mm, 1), "ratio_H": _slice_at(side["side_tail_slices"], z_waist, "back_from_heel_H")},
            "peduncle_mid_depth_mm": {"rule": "H", "h_mm": round(ped_depth_mm, 1), "anchor_mm": round(ped_depth_mm, 1), "ratio_H": _slice_at(side["side_tail_slices"], z_mid_side, "depth_H")},
            "fluke_span_mm": {"rule": "anchor_skirt", "h_mm": round(fluke_span_h_mm, 1), "anchor_mm": round(fluke_span_anc_mm, 1), "ratio_H": rear["fluke_span_H"], "ratio_anchor": rear["fluke_span_over_skirt"]},
            "ankle_waist_width_mm": {"rule": "anchor_skirt", "h_mm": round(waist_h_mm, 1), "anchor_mm": round(waist_anc_mm, 1), "ratio_H": _slice_at(rear["rear_tail_slices"], z_waist, "width_H"), "ratio_anchor": _slice_at(rear["rear_tail_slices"], z_waist, "width_over_skirt")},
            "peduncle_mid_width_mm": {"rule": "anchor_skirt", "h_mm": round(mid_w_h_mm, 1), "anchor_mm": round(mid_w_anc_mm, 1), "ratio_H": _slice_at(rear["rear_tail_slices"], z_mid, "width_H"), "ratio_anchor": _slice_at(rear["rear_tail_slices"], z_mid, "width_over_skirt")},
            "peduncle_upper_width_mm": {"rule": "anchor_skirt", "h_mm": round(upper_w_h_mm, 1), "anchor_mm": round(upper_w_anc_mm, 1), "ratio_H": _slice_at(rear["rear_tail_slices"], z_upper, "width_H"), "ratio_anchor": _slice_at(rear["rear_tail_slices"], z_upper, "width_over_skirt")},
            "waist_bow_width_mm": {"rule": "anchor_skirt", "h_mm": round(bow_w_h_mm, 1), "anchor_mm": round(bow_w_anc_mm, 1), "ratio_H": rear["bow_w_H"], "ratio_anchor": rear["bow_w_over_skirt"]},
            "hair_max_y_mm": {"rule": "H", "h_mm": round(hair_max_y_mm, 1), "anchor_mm": round(hair_max_y_mm, 1), "ratio_H": side["hair_back_from_heel_H"]},
            "hair_max_w_mm": {"rule": "anchor_head", "h_mm": round(hair_w_h_mm, 1), "anchor_mm": round(hair_w_anc_mm, 1), "ratio_H": rear["hair_max_w_H"], "ratio_anchor": rear["hair_w_over_head"]},
            "cross_section_upper_aspect": {"rule": "structure_4k", "target": struct.get("cross_section_upper_aspect")},
            "cross_section_mid_aspect": {"rule": "structure_4k", "target": struct.get("cross_section_mid_aspect")},
            "fluke_chord_over_span": {"rule": "structure_4k", "target": (struct.get("fluke_planform") or {}).get("chord_over_span")},
            "fluke_notch_depth_over_chord": {"rule": "structure_4k", "target": (struct.get("fluke_planform") or {}).get("notch_depth_over_chord")},
        },
    }


def _largest_component_mask(mask: Image.Image) -> Image.Image:
    """Drop isolated border bleed fragments (< 2% of main figure) via fast downscaled CC filtering."""
    w, h = mask.size
    if w <= 8 or h <= 8:
        return mask
    # Run connected-component labeling on a compact grid (max 256px) for pure-Python speed, then mask full-res
    scale = min(1.0, 220.0 / max(w, h))
    sw, sh = max(4, round(w * scale)), max(4, round(h * scale))
    small = mask.resize((sw, sh), Image.Resampling.NEAREST)
    data = small.tobytes()
    visited = bytearray(sw * sh)
    comps: list[tuple[int, list[int], bool]] = []
    for idx in range(sw * sh):
        if data[idx] <= 127 or visited[idx]:
            continue
        stack = [idx]
        visited[idx] = 1
        pts: list[int] = []
        touches_lr = False
        while stack:
            cur = stack.pop()
            pts.append(cur)
            cx, cy = cur % sw, cur // sw
            if cx == 0 or cx == sw - 1:
                touches_lr = True
            for nx, ny in ((cx - 1, cy), (cx + 1, cy), (cx, cy - 1), (cx, cy + 1)):
                if 0 <= nx < sw and 0 <= ny < sh:
                    ni = ny * sw + nx
                    if data[ni] > 127 and not visited[ni]:
                        visited[ni] = 1
                        stack.append(ni)
        comps.append((len(pts), pts, touches_lr))
    if len(comps) <= 1:
        return mask
    comps.sort(key=lambda c: -c[0])
    main_area = comps[0][0]
    keep = bytearray(sw * sh)
    for area, pts, touches_lr in comps:
        # Always keep main figure; discard small edge-bleed slivers from adjacent reference panels
        if area == main_area or (not touches_lr and area >= max(6, int(main_area * 0.008))) or area >= int(main_area * 0.15):
            for p in pts:
                keep[p] = 255
    keep_im = Image.frombytes("L", (sw, sh), bytes(keep)).resize((w, h), Image.Resampling.NEAREST)
    mb, kb = mask.tobytes(), keep_im.tobytes()
    out = bytes(255 if (mb[i] > 127 and kb[i] > 127) else 0 for i in range(w * h))
    return Image.frombytes("L", (w, h), out)


def _fill_interior_holes(raw_mask: Image.Image) -> Image.Image:
    """Fill enclosed white interior clothing/face/socks via exterior border flood-fill."""
    w, h = raw_mask.size
    if w <= 4 or h <= 4:
        return raw_mask
    scale = min(1.0, 480.0 / max(w, h))
    sw, sh = max(4, round(w * scale)), max(4, round(h * scale))
    small = raw_mask.resize((sw, sh), Image.Resampling.NEAREST) if scale < 1.0 else raw_mask
    data = small.tobytes()
    ext = bytearray(sw * sh)
    stack: list[int] = []
    for x in range(sw):
        if data[x] <= 127:
            ext[x] = 1
            stack.append(x)
        bi = (sh - 1) * sw + x
        if data[bi] <= 127 and not ext[bi]:
            ext[bi] = 1
            stack.append(bi)
    for y in range(1, sh - 1):
        li = y * sw
        if data[li] <= 127 and not ext[li]:
            ext[li] = 1
            stack.append(li)
        ri = li + sw - 1
        if data[ri] <= 127 and not ext[ri]:
            ext[ri] = 1
            stack.append(ri)
    while stack:
        cur = stack.pop()
        cx, cy = cur % sw, cur // sw
        if cx > 0 and not ext[cur - 1] and data[cur - 1] <= 127:
            ext[cur - 1] = 1; stack.append(cur - 1)
        if cx + 1 < sw and not ext[cur + 1] and data[cur + 1] <= 127:
            ext[cur + 1] = 1; stack.append(cur + 1)
        if cy > 0 and not ext[cur - sw] and data[cur - sw] <= 127:
            ext[cur - sw] = 1; stack.append(cur - sw)
        if cy + 1 < sh and not ext[cur + sw] and data[cur + sw] <= 127:
            ext[cur + sw] = 1; stack.append(cur + sw)
    filled = Image.frombytes("L", (sw, sh), bytes(0 if e else 255 for e in ext))
    if scale < 1.0:
        filled_full = filled.resize((w, h), Image.Resampling.NEAREST)
        rb, fb = raw_mask.tobytes(), filled_full.tobytes()
        return Image.frombytes("L", (w, h), bytes(255 if (rb[i] > 127 or fb[i] > 127) else 0 for i in range(w * h)))
    return filled


def _find_true_crown_y(raw_mask: Image.Image) -> int:
    """Locate true head crown Y via sustained filled-pixel density (immune to wide ahoge curls/loops)."""
    w, h = raw_mask.size
    data = raw_mask.tobytes()
    counts = [sum(1 for x in range(w) if data[y * w + x] > 127) for y in range(h)]
    upper = sorted(counts[: max(1, h // 2)])
    ref_w = upper[int(0.85 * (len(upper) - 1))] if upper else 1
    thr = max(6, int(ref_w * 0.42))
    run_need = max(3, int(round(h * 0.015)))
    consec = 0
    for y, c in enumerate(counts):
        if c >= thr:
            consec += 1
            if consec >= run_need:
                return y - run_need + 1
        else:
            consec = 0
    return 0


def _extract_foreground_bbox(im: Image.Image) -> tuple[Image.Image, tuple[int, int, int, int]]:
    """Return clean solid main-figure 1-bit mask ('L' 0/255) and its tight bbox on `im`."""
    rgba = im.convert("RGBA")
    alpha = rgba.getchannel("A")
    amin, _ = alpha.getextrema()
    if amin < 250:
        raw_mask = alpha.point(lambda a: 255 if a > 24 else 0)
        clean_mask = _largest_component_mask(raw_mask)
        bb = clean_mask.getbbox() or raw_mask.getbbox() or (0, 0, im.width, im.height)
        return clean_mask.crop(bb), bb

    gray = rgba.convert("L")
    raw_fg = gray.point(lambda v: 255 if v < 244 else 0)
    clean_raw = _largest_component_mask(raw_fg)
    solid_mask = _largest_component_mask(_fill_interior_holes(raw_fg))
    bb = clean_raw.getbbox() or solid_mask.getbbox() or (0, 0, im.width, im.height)
    rc = clean_raw.crop(bb)
    sc = solid_mask.crop(bb)
    # Keep closed ahoge loops above the true head crown unfilled (never flood-fill sky inside ahoge!)
    crown_y = min(_find_true_crown_y(rc), int(rc.height * 0.16))
    if crown_y > 0:
        w = rc.width
        sc = Image.frombytes("L", sc.size, rc.tobytes()[: crown_y * w] + sc.tobytes()[crown_y * w :])
    return sc, bb


def _extract_foreground_mask(im: Image.Image) -> Image.Image:
    """Return 1-bit ('L' 0/255) tight-cropped main-figure foreground mask from RGBA render or white-bg 4K crop."""
    cropped, _ = _extract_foreground_bbox(im)
    return cropped


def _mask_crown_and_centroid(mask: Image.Image) -> tuple[int, float]:
    """Locate true crown Y (skipping thin/looped ahoge curls) and upper-body horizontal centroid (tail-invariant)."""
    w, h = mask.size
    crown_y = _find_true_crown_y(mask)
    data = mask.tobytes()
    body_h = max(1, h - crown_y)
    # Upper-body band (head + torso, 12%..56% below crown) keeps Side 90° anchored to body/head, not tail reach!
    y0 = min(h - 1, crown_y + int(body_h * 0.12))
    y1 = max(y0 + 1, min(h, crown_y + int(body_h * 0.56)))
    sx = cnt = 0
    for y in range(y0, y1):
        row = y * w
        for x in range(w):
            if data[row + x] > 127:
                sx += x
                cnt += 1
    return crown_y, ((sx / cnt) if cnt > 0 else (w * 0.5))


def align_pair_on_canvas(
    ref_crop: Image.Image,
    render_img: Image.Image,
    canvas_size: int = 512,
    pad: int = 16,
) -> tuple[Image.Image, Image.Image]:
    """Place tight-cropped Ref & 3D Render onto identical sole- & crown-height aligned RGB canvases."""
    m_ref, bb_ref = _extract_foreground_bbox(ref_crop)
    m_ren, bb_ren = _extract_foreground_bbox(render_img)
    bg_rgb = (248, 250, 253)

    def _clean_rgb(im: Image.Image, mask: Image.Image, bb: tuple[int, int, int, int]) -> Image.Image:
        cropped = im.convert("RGBA").crop(bb)
        base = Image.new("RGBA", cropped.size, (*bg_rgb, 255))
        fg = cropped.copy()
        fg.putalpha(Image.composite(cropped.getchannel("A"), Image.new("L", cropped.size, 0), mask))
        return Image.alpha_composite(base, fg).convert("RGB")

    rgb_ref = _clean_rgb(ref_crop, m_ref, bb_ref)
    rgb_ren = _clean_rgb(render_img, m_ren, bb_ren)
    cr_ref, cx_ref = _mask_crown_and_centroid(m_ref)
    cr_ren, cx_ren = _mask_crown_and_centroid(m_ren)
    bh_ref = max(1, m_ref.height - cr_ref)
    bh_ren = max(1, m_ren.height - cr_ren)
    # Reserve top headroom for ahoge while normalizing crown-to-sole height identically across ref & 3D
    max_ahoge = max(cr_ref / bh_ref, cr_ren / bh_ren)
    avail_h = canvas_size - pad * 2
    target_bh = avail_h / max(1.0, 1.0 + max_ahoge)
    cx_canvas = canvas_size * 0.5

    def _fit_place(rgb: Image.Image, bh: int, cx_body: float) -> Image.Image:
        sc = min((canvas_size - pad * 2) / max(1, rgb.width), target_bh / bh)
        nw, nh = max(1, round(rgb.width * sc)), max(1, round(rgb.height * sc))
        res_im = rgb.resize((nw, nh), Image.Resampling.LANCZOS)
        ox = max(2, min(canvas_size - nw - 2, int(round(cx_canvas - cx_body * sc))))
        oy = max(2, canvas_size - pad - nh)
        can = Image.new("RGB", (canvas_size, canvas_size), bg_rgb)
        can.paste(res_im, (ox, oy))
        return can

    return _fit_place(rgb_ref, bh_ref, cx_ref), _fit_place(rgb_ren, bh_ren, cx_ren)


def compute_silhouette_iou_and_diff(
    ref_crop: Image.Image,
    render_img: Image.Image,
    out_diff_path: Path | None = None,
    canvas_size: int = 384,
    lower_tail_band: float = 0.45,
    fluke_band: float = 0.20,
) -> dict[str, Any]:
    """Compute crown-to-sole & upper-body aligned full, lower-tail, and fluke-zone Silhouette IoU + Diff PNG."""
    m_ref = _extract_foreground_mask(ref_crop)
    m_ren = _extract_foreground_mask(render_img)
    cr_ref, cx_ref = _mask_crown_and_centroid(m_ref)
    cr_ren, cx_ren = _mask_crown_and_centroid(m_ren)
    bh_ref = max(1, m_ref.height - cr_ref)
    bh_ren = max(1, m_ren.height - cr_ren)
    max_ahoge = max(cr_ref / bh_ref, cr_ren / bh_ren)
    avail_h = canvas_size - 24
    target_bh = avail_h / max(1.0, 1.0 + max_ahoge)
    cx_canvas = canvas_size * 0.5

    def _place(mask: Image.Image, bh: int, cx_body: float) -> Image.Image:
        sc = min((canvas_size - 24) / max(1, mask.width), target_bh / bh)
        nw, nh = max(1, round(mask.width * sc)), max(1, round(mask.height * sc))
        resized = mask.resize((nw, nh), Image.Resampling.NEAREST)
        ox = max(2, min(canvas_size - nw - 2, int(round(cx_canvas - cx_body * sc))))
        can = Image.new("L", (canvas_size, canvas_size), 0)
        can.paste(resized, (ox, max(2, canvas_size - 12 - nh)))
        return can

    c_ref = _place(m_ref, bh_ref, cx_ref)
    c_ren = _place(m_ren, bh_ren, cx_ren)
    b_ref = c_ref.tobytes()
    b_ren = c_ren.tobytes()

    sole_y = canvas_size - 12
    low_y0 = max(0, int(round(sole_y - target_bh * lower_tail_band)))
    fluke_y0 = max(0, int(round(sole_y - target_bh * fluke_band)))
    inter = union = ref_only = ren_only = 0
    low_inter = low_union = fluke_inter = fluke_union = 0

    diff_rgb = bytearray(canvas_size * canvas_size * 3)
    for y in range(canvas_size):
        row = y * canvas_size
        is_low = y >= low_y0
        is_flk = y >= fluke_y0
        for x in range(canvas_size):
            i = row + x
            r1 = b_ref[i] > 127
            r2 = b_ren[i] > 127
            o = i * 3
            if r1 and r2:
                inter += 1; union += 1
                if is_low: low_inter += 1; low_union += 1
                if is_flk: fluke_inter += 1; fluke_union += 1
                diff_rgb[o : o + 3] = b"\x58\x64\x88"  # Overlap: slate
            elif r1:
                ref_only += 1; union += 1
                if is_low: low_union += 1
                if is_flk: fluke_union += 1
                diff_rgb[o : o + 3] = b"\xe5\x39\x4c"  # Ref-only: crimson red
            elif r2:
                ren_only += 1; union += 1
                if is_low: low_union += 1
                if is_flk: fluke_union += 1
                diff_rgb[o : o + 3] = b"\x22\x78\xeb"  # Render-only: vivid blue
            else:
                diff_rgb[o : o + 3] = b"\xf8\xfa\xfd"  # Clean background

    if out_diff_path is not None:
        out_diff_path.parent.mkdir(parents=True, exist_ok=True)
        diff_im = Image.frombytes("RGB", (canvas_size, canvas_size), bytes(diff_rgb))
        d = ImageDraw.Draw(diff_im)
        d.line((0, low_y0, canvas_size, low_y0), fill="#9aa8bd", width=1)
        d.line((0, fluke_y0, canvas_size, fluke_y0), fill="#0ea5e9", width=1)
        diff_im.save(out_diff_path)

    full_iou = inter / max(1, union)
    low_iou = low_inter / max(1, low_union)
    fluke_iou = fluke_inter / max(1, fluke_union)
    return {
        "full_iou": round(full_iou, 4),
        "full_error": round(1.0 - full_iou, 4),
        "lower_tail_iou": round(low_iou, 4),
        "lower_tail_error": round(1.0 - low_iou, 4),
        "fluke_zone_iou": round(fluke_iou, 4),
        "fluke_zone_error": round(1.0 - fluke_iou, 4),
        "ref_only_ratio": round(ref_only / max(1, union), 4),
        "render_only_ratio": round(ren_only / max(1, union), 4),
        "status": "good" if full_iou >= 0.78 else ("warn" if full_iou >= 0.65 else "alert"),
    }


def evaluate_blueprint_alignment(
    form: str,
    ref_px: dict[str, Any],
    hybrid: dict[str, Any],
    actual_slices: list[dict[str, float]],
    g1_metrics: dict[str, Any],
) -> dict[str, Any]:
    """Hard Gate G1b: verify the orange 3D tail slices actually obey the blue dashed 4K blueprints.

    Closes the tail-13 loophole where hardcoded thresholds passed green while Side 90° depth/reach
    or Rear 180° fluke-shoulder curves visibly shrank inside the 4K blue target polygon.
    """
    H_mm = float(hybrid["anchors_mm"]["crown_H_mm"])
    heel_mm = float(hybrid["anchors_mm"]["heel_back_y_mm"])
    skirt_mm = float(hybrid["anchors_mm"]["skirt_max_w_mm"])
    failures: list[str] = []
    checks: list[dict[str, Any]] = []

    def _interp_actual(z_frac: float, key: str) -> float | None:
        pts = sorted((float(s["z_frac_H"]), float(s[key])) for s in actual_slices if key in s)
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

    def _interp_ref(slices: list[dict], z_frac: float, key: str) -> float | None:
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

    # 1. Side 90° posterior reach (4K tip target vs 3D max_posterior_y_mm)
    tip_target = float(hybrid["targets"]["tail_max_y_mm"]["h_mm"])
    tip_actual = float(g1_metrics.get("max_posterior_y_mm", 0.0))
    tip_err_pct = (tip_actual - tip_target) / max(1.0, tip_target)
    tip_ok = abs(tip_err_pct) <= 0.09
    checks.append({"metric": "side_max_y_reach", "target_mm": round(tip_target, 1), "actual_mm": round(tip_actual, 1), "err_pct": round(tip_err_pct * 100.0, 1), "pass": tip_ok})
    if not tip_ok:
        failures.append(f"blueprint_side_reach: {tip_actual:.1f}mm vs 4K {tip_target:.1f}mm ({tip_err_pct*100:+.1f}%)")

    # 2. Side 90° peduncle thickness & dorsal contour (both mean AND per-slice worst bounds!)
    side_z_band = (0.16, 0.20, 0.25) if form == "chibi" else (0.16, 0.20, 0.25, 0.30, 0.35, 0.40)
    side_slices = ref_px["side"]["side_tail_slices"]
    depth_ratios, back_errs = [], []
    for zf in side_z_band:
        ref_d_h = _interp_ref(side_slices, zf, "depth_H")
        ref_b_h = _interp_ref(side_slices, zf, "back_from_heel_H")
        act_d = _interp_actual(zf, "depth_y_mm")
        act_b = _interp_actual(zf, "max_y_mm")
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

    # 2b. Side 90° lower heel-bend & horizontal fluke extension (prevents giant 80-180mm void behind heel!)
    heel_caps = ((0.03, 76.0), (0.05, 62.0), (0.08, 60.0)) if form == "chibi" else ((0.03, 82.0), (0.05, 66.0), (0.08, 66.0))
    for zf, cap_mm in heel_caps:
        ref_f_h = _interp_ref(side_slices, zf, "front_from_heel_H")
        act_f = _interp_actual(zf, "min_y_mm")
        if ref_f_h is not None and act_f is not None:
            ref_f = heel_mm + ref_f_h * H_mm
            gap_err = act_f - ref_f
            ok_hf = gap_err <= cap_mm
            checks.append({"metric": f"side_heel_front_{int(round(zf*100))}pctH", "target_mm": round(ref_f, 1), "actual_mm": round(act_f, 1), "err_mm": round(gap_err, 1), "pass": ok_hf})
            if not ok_hf:
                failures.append(f"blueprint_side_heel_void_{int(round(zf*100))}pctH: front={act_f:.1f}mm vs 4K {ref_f:.1f}mm ({gap_err:+.1f}mm > {cap_mm:.0f}mm)")

    # 3. Rear 180° fluke-shoulder & peduncle width profile — catches both sunken shoulders AND shrunken upper peduncle!
    rear_slices = ref_px["rear"]["rear_tail_slices"]
    sh_zs = (0.05, 0.07, 0.09, 0.11) if form == "chibi" else (0.05, 0.07, 0.09)
    ped_zs = (0.22, 0.30, 0.35) if form == "chibi" else (0.26, 0.35, 0.40, 0.45)
    for zf, metric_pfx, fail_pfx, lo_t, hi_t in [
        *((z, "rear_fluke_w", "blueprint_rear_fluke", -0.18, 0.22) for z in sh_zs),
        *((z, "rear_peduncle_w", "blueprint_rear_peduncle", -0.18, 0.24) for z in ped_zs),
    ]:
        ref_w_sk = _interp_ref(rear_slices, zf, "width_over_skirt")
        act_w = _interp_actual(zf, "width_x_mm")
        if ref_w_sk and act_w is not None:
            ref_w = ref_w_sk * skirt_mm
            err_p = (act_w - ref_w) / max(1.0, ref_w)
            ok_s = lo_t <= err_p <= hi_t
            checks.append({"metric": f"{metric_pfx}_{int(round(zf*100))}pctH", "target_mm": round(ref_w, 1), "actual_mm": round(act_w, 1), "err_pct": round(err_p * 100.0, 1), "pass": ok_s})
            if not ok_s:
                failures.append(f"{fail_pfx}_{int(round(zf*100))}pctH: {act_w:.1f}mm vs 4K {ref_w:.1f}mm ({err_p*100:+.1f}%)")

    # 4. Rear 180° fluke span & Structure-4K horizontal fluke planform chord/span
    span_t = float(hybrid["targets"]["fluke_span_mm"]["anchor_mm"])
    span_a = float(g1_metrics.get("fluke_span_mm", 0.0))
    span_err = (span_a - span_t) / max(1.0, span_t)
    span_ok = abs(span_err) <= 0.10
    checks.append({"metric": "rear_fluke_span", "target_mm": round(span_t, 1), "actual_mm": round(span_a, 1), "err_pct": round(span_err * 100.0, 1), "pass": span_ok})
    if not span_ok:
        failures.append(f"blueprint_rear_fluke_span: {span_a:.1f}mm vs 4K {span_t:.1f}mm ({span_err*100:+.1f}%)")

    cs_t = (ref_px.get("structure", {}).get("fluke_planform") or {}).get("chord_over_span")
    cs_a = g1_metrics.get("fluke_chord_over_span")
    if isinstance(cs_t, (int, float)) and isinstance(cs_a, (int, float)) and cs_t > 0.05 and cs_a > 0.05:
        cs_err = (cs_a - cs_t) / cs_t
        cs_ok = -0.22 <= cs_err <= 0.28
        checks.append({"metric": "planform_chord_over_span", "target": round(cs_t, 3), "actual": round(cs_a, 3), "err_pct": round(cs_err * 100.0, 1), "pass": cs_ok})
        if not cs_ok:
            failures.append(f"blueprint_planform_chord_span: {cs_a:.3f} vs 4K {cs_t:.3f} ({cs_err*100:+.1f}%)")

    return {"pass": len(failures) == 0, "failures": failures, "checks": checks}
