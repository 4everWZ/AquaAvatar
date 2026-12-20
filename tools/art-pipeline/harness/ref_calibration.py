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
            side_slices = []
            tail_max_x = x_heel
            white_break = max(12, int(0.012 * h_crown))
            for zf in (0.01, 0.03, 0.05, 0.08, 0.12, 0.16, 0.20, 0.25, 0.30, 0.35, 0.40, 0.45):
                yy = int(round(y_sole - zf * h_crown))
                if yy < y0 or yy >= y1:
                    continue
                sx0 = x_heel - 4 if zf <= 0.11 else x_calf - 4
                sx_lim = x1 - 4 if zf <= 0.15 else min(x1 - 12, x_heel + int(0.24 * h_crown))
                # Walk right across contiguous blue/pearlescent tail body (stop on white gutter)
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
                            break
                if tx0 is not None and tx1 is not None and (tx1 - tx0) >= 8:
                    # Extend left slightly across pearlescent ventral belly (not skin, not bg)
                    bx = tx0 - 1
                    while bx > max(x0, sx0 - 12):
                        r, g, b = px3[bx, yy]
                        if _is_skin(r, g, b) or not _is_nonwhite(r, g, b) or b < r - 4 or (r + g + b) >= 735:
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
    ped_depth_mm = (_slice_at(side["side_tail_slices"], z_mid, "depth_H") or 0.12) * H * 1000.0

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
            "peduncle_mid_depth_mm": {"rule": "H", "h_mm": round(ped_depth_mm, 1), "anchor_mm": round(ped_depth_mm, 1), "ratio_H": _slice_at(side["side_tail_slices"], z_mid, "depth_H")},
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


def _extract_foreground_bbox(im: Image.Image) -> tuple[Image.Image, tuple[int, int, int, int]]:
    """Return clean main-figure 1-bit mask ('L' 0/255) and its tight bbox on `im`."""
    rgba = im.convert("RGBA")
    alpha = rgba.getchannel("A")
    amin, _ = alpha.getextrema()
    if amin < 250:
        raw_mask = alpha.point(lambda a: 255 if a > 24 else 0)
    else:
        gray = rgba.convert("L")
        raw_mask = gray.point(lambda v: 255 if v < 244 else 0)
    clean_mask = _largest_component_mask(raw_mask)
    bb = clean_mask.getbbox() or raw_mask.getbbox() or (0, 0, im.width, im.height)
    return clean_mask.crop(bb), bb


def _extract_foreground_mask(im: Image.Image) -> Image.Image:
    """Return 1-bit ('L' 0/255) tight-cropped main-figure foreground mask from RGBA render or white-bg 4K crop."""
    cropped, _ = _extract_foreground_bbox(im)
    return cropped


def _mask_body_centroid_x(mask: Image.Image) -> float:
    """Compute horizontal centroid of main body band (exclude top 14% ahoge & bottom 12% asymmetric tips)."""
    w, h = mask.size
    y0, y1 = int(h * 0.16), max(int(h * 0.16) + 1, int(h * 0.88))
    data = mask.tobytes()
    sx = cnt = 0
    for y in range(y0, y1):
        row = y * w
        for x in range(w):
            if data[row + x] > 127:
                sx += x
                cnt += 1
    return (sx / cnt) if cnt > 0 else (w * 0.5)


def align_pair_on_canvas(
    ref_crop: Image.Image,
    render_img: Image.Image,
    canvas_size: int = 512,
    pad: int = 16,
) -> tuple[Image.Image, Image.Image]:
    """Place tight-cropped Ref & 3D Render onto identical sole-aligned, body-centroid-aligned RGB canvases."""
    m_ref, bb_ref = _extract_foreground_bbox(ref_crop)
    m_ren, bb_ren = _extract_foreground_bbox(render_img)
    bg_rgb = (248, 250, 253)

    def _clean_rgb(im: Image.Image, mask: Image.Image, bb: tuple[int, int, int, int]) -> Image.Image:
        cropped = im.convert("RGBA").crop(bb)
        # Apply main-component mask to alpha so stray neighbor-panel pixels vanish cleanly in onion-skin too
        base = Image.new("RGBA", cropped.size, (*bg_rgb, 255))
        fg = cropped.copy()
        fg.putalpha(Image.composite(cropped.getchannel("A"), Image.new("L", cropped.size, 0), mask))
        return Image.alpha_composite(base, fg).convert("RGB")

    rgb_ref = _clean_rgb(ref_crop, m_ref, bb_ref)
    rgb_ren = _clean_rgb(render_img, m_ren, bb_ren)
    target_h = canvas_size - pad * 2
    cx_canvas = canvas_size * 0.5

    def _fit_place(rgb: Image.Image, mask: Image.Image) -> Image.Image:
        sc = min((canvas_size - pad * 2) / max(1, rgb.width), target_h / max(1, rgb.height))
        nw, nh = max(1, round(rgb.width * sc)), max(1, round(rgb.height * sc))
        res_im = rgb.resize((nw, nh), Image.Resampling.LANCZOS)
        body_cx = _mask_body_centroid_x(mask) * sc
        ox = int(round(cx_canvas - body_cx))
        ox = max(2, min(canvas_size - nw - 2, ox))
        oy = canvas_size - pad - nh
        can = Image.new("RGB", (canvas_size, canvas_size), bg_rgb)
        can.paste(res_im, (ox, oy))
        return can

    return _fit_place(rgb_ref, m_ref), _fit_place(rgb_ren, m_ren)


def compute_silhouette_iou_and_diff(
    ref_crop: Image.Image,
    render_img: Image.Image,
    out_diff_path: Path | None = None,
    canvas_size: int = 384,
    lower_tail_band: float = 0.45,
) -> dict[str, Any]:
    """Compute bottom-sole & body-centroid aligned full-body & lower-tail Silhouette IoU + Red-Blue Diff PNG."""
    m_ref = _extract_foreground_mask(ref_crop)
    m_ren = _extract_foreground_mask(render_img)

    target_h = canvas_size - 24
    cx_canvas = canvas_size * 0.5

    def _place(mask: Image.Image) -> Image.Image:
        sc = min((canvas_size - 24) / max(1, mask.width), target_h / max(1, mask.height))
        nw, nh = max(1, round(mask.width * sc)), max(1, round(mask.height * sc))
        resized = mask.resize((nw, nh), Image.Resampling.NEAREST)
        body_cx = _mask_body_centroid_x(mask) * sc
        ox = max(2, min(canvas_size - nw - 2, int(round(cx_canvas - body_cx))))
        can = Image.new("L", (canvas_size, canvas_size), 0)
        can.paste(resized, (ox, canvas_size - 12 - nh))
        return can

    c_ref = _place(m_ref)
    c_ren = _place(m_ren)
    b_ref = c_ref.tobytes()
    b_ren = c_ren.tobytes()

    inter = union = ref_only = ren_only = 0
    low_y0 = int(canvas_size * (1.0 - lower_tail_band))
    low_inter = low_union = 0

    diff_rgb = bytearray(canvas_size * canvas_size * 3)
    for y in range(canvas_size):
        row = y * canvas_size
        is_low = y >= low_y0
        for x in range(canvas_size):
            i = row + x
            r1 = b_ref[i] > 127
            r2 = b_ren[i] > 127
            o = i * 3
            if r1 and r2:
                inter += 1
                union += 1
                if is_low:
                    low_inter += 1
                    low_union += 1
                diff_rgb[o : o + 3] = b"\x58\x64\x88"  # Overlap: slate
            elif r1:
                ref_only += 1
                union += 1
                if is_low:
                    low_union += 1
                diff_rgb[o : o + 3] = b"\xe5\x39\x4c"  # Ref-only: crimson red
            elif r2:
                ren_only += 1
                union += 1
                if is_low:
                    low_union += 1
                diff_rgb[o : o + 3] = b"\x22\x78\xeb"  # Render-only: vivid blue
            else:
                diff_rgb[o : o + 3] = b"\xf8\xfa\xfd"  # Clean background

    if out_diff_path is not None:
        out_diff_path.parent.mkdir(parents=True, exist_ok=True)
        diff_im = Image.frombytes("RGB", (canvas_size, canvas_size), bytes(diff_rgb))
        d = ImageDraw.Draw(diff_im)
        d.line((0, low_y0, canvas_size, low_y0), fill="#9aa8bd", width=1)
        diff_im.save(out_diff_path)

    full_iou = inter / max(1, union)
    low_iou = low_inter / max(1, low_union)
    return {
        "full_iou": round(full_iou, 4),
        "lower_tail_iou": round(low_iou, 4),
        "ref_only_ratio": round(ref_only / max(1, union), 4),
        "render_only_ratio": round(ren_only / max(1, union), 4),
        "status": "good" if full_iou >= 0.78 else ("warn" if full_iou >= 0.65 else "alert"),
    }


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
    # Coordinate transform: y_world_mm in [-160, 620] -> X; z_world_mm in [-20, 0.62*H_mm] -> Y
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

    # Top row: Upper & Mid Cross-sections with guaranteed vertical clearance above labels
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

    # Bottom row: Horizontal top-down fluke planform (authoritative per Structure-4K Row 3 Right)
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


def audit_reference_contradictions(form: str, ref_px: dict[str, Any], hybrid: dict[str, Any]) -> list[dict[str, str]]:
    """Collect explicit geometric & visual contradictions across 4K reference sheets vs 3D anchors."""
    side = ref_px["side"]
    rear = ref_px["rear"]
    st = ref_px["structure"]
    z_mid = 0.28 if form == "chibi" else 0.35
    side_mid = min(side["side_tail_slices"], key=lambda s: abs(s["z_frac_H"] - z_mid)) if side["side_tail_slices"] else None
    rear_mid = min(rear["rear_tail_slices"], key=lambda s: abs(s["z_frac_H"] - z_mid)) if rear["rear_tail_slices"] else None
    wd_3view = round(rear_mid["width_H"] / side_mid["depth_H"], 2) if (side_mid and rear_mid and side_mid["depth_H"] > 0.02) else None
    wd_struct = st.get("cross_section_mid_aspect")
    anc = hybrid["anchors_mm"]
    skirt_h_model = round(anc["skirt_max_w_mm"] / max(1.0, anc["crown_H_mm"]), 3)
    skirt_h_4k = round(float(rear.get("skirt_max_w_H", 0.0)), 3)
    notch_4k = (st.get("fluke_planform") or {}).get("notch_depth_over_chord")

    items = [
        {
            "topic": "水平双叶外形 vs 抬尾仰视图 (Structure-4K Row 3 vs Row 4)",
            "conflict": "Structure-4K 第 4 排中图（抬尾仰视）把尾叶画得偏窄尖且略带侧翻扭转，与第 3 排右图（水平俯视宽新月双叶）及 3view-4k 背视明显矛盾。",
            "resolution": "严格遵从用户补充澄清：双叶形状与严格水平朝向仅以 Structure-4K 第 3 排水平俯视图为准；第 4 排仰视图仅用于灯笼裤尾孔衔接结构、腹面过渡与尾部柔韧性。",
        },
        {
            "topic": "尾柄截面扁度 (3view-4k 侧/背投影 vs Structure-4K 截面图)",
            "conflict": f"Structure-4K 截面示意图测得中段扁度 W/D={wd_struct}，但 3view-4k 正侧深度与正背宽度直接比值仅 W/D={wd_3view if wd_3view is not None else 'N/A'}（两张 4K 设定图存在明显几何自相矛盾）。",
            "resolution": "在 3D 中采用折中扁椭圆截面（W/D≈1.45–1.60），既体现鲸尾水平肌群结构又避免背视过胖或侧视过扁。",
        },
        {
            "topic": "尾巴中缝矩形强高光 (3view/5view 立绘 vs 自然光照要求)",
            "conflict": "3view-4k 与 5view-details-4k 背视在尾背正中画有极强的矩形条状高光，属平面插画风格化处理，在 3D 旋转视角下会显假。",
            "resolution": "遵从用户明确要求：不还原该矩形高光条，统一使用自然定向卡通光影与蓝白平滑渐变。",
        },
        {
            "topic": "现有精修 .blend 躯干/裙摆比例 vs 4K 身高比 (%H vs 局部锚点)",
            "conflict": f"现有 .blend 裙宽/身高比 = {skirt_h_model:.3f} vs 4K 背视 = {skirt_h_4k:.3f}（且 Mature 3D 站姿采用双手前叠而非 5view-4k 双臂下垂），导致按身高 %H 与按裙宽锚定得出的横向目标相差约 {abs(hybrid['targets']['fluke_span_mm']['h_mm'] - hybrid['targets']['fluke_span_mm']['anchor_mm']):.0f} mm。",
            "resolution": "严格执行 Q1 混合锚点标定：垂直高度/后伸/间隙按 %H，尾翼展/尾柄宽/腰结等横向尺度按 .blend 局部裙宽锚定，并在上表同时披露两列数值；Front 0° 剪影 IoU 仅作评分提示。",
        },
        {
            "topic": "中央缺口深度 (Structure-4K 俯视 vs 文字规范)",
            "conflict": f"{form.capitalize()} Structure-4K 水平尾叶实测中央缺口/弦长 = {notch_4k}（Chibi 约 0.50 偏深心形，Mature 约 0.29 偏浅柔心形，与 docs/mature-art.md「浅缺口」一致）。",
            "resolution": "双形态分别按各自 Structure-4K 水平俯视缺口比精标，不再对 Mature 套用过深的 V 型深叉。",
        },
    ]
    return items
