"""Interactive Local HTML Calibration & 25-Part Audit Workbench for Aqua Avatar.

Generates a standalone local HTML workbench (stored strictly under untracked `.local/`)
combining:
  - Hard-gate dashboard (G1 curvature/anti-flip, G1b 4K pixel-ratio calibration,
    G2 zero-floating/interpenetration & bloomers, rig/BlendShapes, QA, WebGL2)
  - Soft Silhouette IoU & Red-Blue Diff maps (scoring/warning only per Q3)
  - Q1 Hybrid Anchor Calibration table (showing BOTH %H and local-anchor targets vs 3D)
  - Vector SVG schematic blueprints (Side 90°, Rear 180°, Cross-Section & Fluke Planform)
  - Interactive Onion-Skin Opacity Slider & Side-by-Side / Diff viewer across views
  - Structure-4K detail crops (bloomers, tail-hole ruffle, cross-sections, planform) +
    all 25-part crops (plus optional baseline before/after comparison).
"""

from __future__ import annotations

import json
import sys
from html import escape
from pathlib import Path
from typing import Any

from PIL import Image

HARNESS_DIR = Path(__file__).resolve().parent
BLENDER_DIR = HARNESS_DIR.parent / "blender"
for _p in (str(HARNESS_DIR), str(BLENDER_DIR)):
    if _p not in sys.path:
        sys.path.insert(0, _p)

from art_review import CHECKS  # noqa: E402
from ref_calibration import (  # noqa: E402
    SHEET_PANEL_SPECS,
    align_pair_on_canvas,
    audit_reference_contradictions,
    build_svg_planform_and_cross_section,
    build_svg_rear_blueprint,
    build_svg_side_blueprint,
    compute_hybrid_targets,
    compute_silhouette_iou_and_diff,
    evaluate_blueprint_alignment,
    measure_4k_reference_pack,
)

# Per-part crops: (chibi_ren_band, mature_ren_band, ren_stem, ref_key, chibi_ref_band, mature_ref_band)
PART_CROP_BANDS = {
    "proportions": ((0.00, 1.00), (0.00, 1.00), "front", "front", (0.00, 1.00), (0.00, 1.00)),
    "silhouette": ((0.00, 1.00), (0.00, 1.00), "side", "side", (0.00, 1.00), (0.00, 1.00)),
    "face": ((0.00, 1.00), (0.00, 1.00), "face-closeup", "face", (0.00, 1.00), (0.00, 1.00)),
    "eyes": ((0.30, 0.78), (0.28, 0.72), "face-closeup", "face", (0.30, 0.78), (0.28, 0.72)),
    "fringe": ((0.00, 0.36), (0.00, 0.22), "front", "face", (0.00, 0.65), (0.00, 0.65)),
    "hair": ((0.04, 0.62), (0.02, 0.48), "rear", "rear", (0.04, 0.62), (0.02, 0.48)),
    "headband": ((0.00, 0.35), (0.00, 0.21), "angle", "face", (0.00, 0.55), (0.00, 0.55)),
    "ears": ((0.10, 0.44), (0.04, 0.24), "side", "ears", (0.00, 1.00), (0.00, 1.00)),
    "collar": ((0.30, 0.54), (0.16, 0.33), "front", "collar", (0.00, 1.00), (0.00, 1.00)),
    "bodice": ((0.34, 0.60), (0.19, 0.42), "angle", "collar", (0.00, 1.00), (0.00, 1.00)),
    "sleeves": ((0.36, 0.68), (0.20, 0.50), "angle", "front", (0.36, 0.68), (0.20, 0.50)),
    "hands": ((0.46, 0.72), (0.33, 0.54), "front", "front", (0.46, 0.72), (0.33, 0.54)),
    "apron": ((0.44, 0.74), (0.34, 0.58), "front", "apron", (0.00, 1.00), (0.00, 1.00)),
    "hem": ((0.56, 0.84), (0.48, 0.74), "angle", "apron", (0.00, 1.00), (0.00, 1.00)),
    "legs": ((0.64, 1.00), (0.58, 1.00), "front", "front", (0.64, 1.00), (0.58, 1.00)),
    "shoes": ((0.78, 1.00), (0.82, 1.00), "side", "shoes", (0.00, 1.00), (0.00, 1.00)),
    "bow": ((0.00, 1.00), (0.00, 1.00), "root-rear", "tail_rear", (0.00, 0.55), (0.00, 0.50)),
    "root": ((0.00, 1.00), (0.00, 1.00), "root-side", "skeleton_side", (0.00, 1.00), (0.00, 1.00)),
    "opening": ((0.00, 1.00), (0.00, 1.00), "bloomer-hole", "bloomer_tail_in", (0.00, 1.00), (0.00, 1.00)),
    "stem": ((0.40, 1.00), (0.32, 1.00), "rear", "tail_rear", (0.00, 1.00), (0.00, 1.00)),
    "belly": ((0.42, 1.00), (0.34, 1.00), "side", "side", (0.42, 1.00), (0.34, 1.00)),
    "fork": ((0.00, 1.00), (0.00, 1.00), "fluke-top", "fluke_planform", (0.00, 1.00), (0.00, 1.00)),
    "tips": ((0.00, 1.00), (0.00, 1.00), "fluke-side", "side", (0.68, 1.00), (0.76, 1.00)),
    "finish": ((0.00, 1.00), (0.00, 1.00), "hero", "rear3q", (0.00, 1.00), (0.00, 1.00)),
    "motion": ((0.00, 1.00), (0.00, 1.00), "bloomer-lift", "lift_bloomer", (0.00, 1.00), (0.00, 1.00)),
}


def _crop_norm_img(im: Image.Image, box_norm: tuple[float, float, float, float]) -> Image.Image:
    w, h = im.size
    return im.crop((
        max(0, int(round(w * box_norm[0]))),
        max(0, int(round(h * box_norm[1]))),
        min(w, int(round(w * box_norm[2]))),
        min(h, int(round(h * box_norm[3]))),
    ))


def _crop_render_band(path: Path, y0: float, y1: float, max_side: int = 420) -> Image.Image | None:
    if not path.is_file():
        return None
    with Image.open(path) as raw:
        rgba = raw.convert("RGBA")
    box = rgba.getchannel("A").point(lambda a: 255 if a > 24 else 0).getbbox()
    if box:
        pad = 8
        rgba = rgba.crop((max(0, box[0] - pad), max(0, box[1] - pad), min(rgba.width, box[2] + pad), min(rgba.height, box[3] + pad)))
    if y0 > 0.01 or y1 < 0.99:
        rgba = rgba.crop((0, int(rgba.height * y0), rgba.width, int(rgba.height * y1)))
    sc = min(max_side / max(1, rgba.width), max_side / max(1, rgba.height), 1.0)
    nw, nh = max(1, round(rgba.width * sc)), max(1, round(rgba.height * sc))
    fit = rgba.resize((nw, nh), Image.Resampling.LANCZOS)
    bg = Image.new("RGBA", fit.size, (248, 250, 253, 255))
    return Image.alpha_composite(bg, fit).convert("RGB")


def _save_fit_rgb(im: Image.Image, out_path: Path, max_side: int = 512) -> str:
    rgb = im.convert("RGB")
    sc = min(max_side / max(1, rgb.width), max_side / max(1, rgb.height), 1.0)
    if sc < 1.0:
        rgb = rgb.resize((max(1, round(rgb.width * sc)), max(1, round(rgb.height * sc))), Image.Resampling.LANCZOS)
    out_path.parent.mkdir(parents=True, exist_ok=True)
    rgb.save(out_path)
    return out_path.name


def _prepare_form_bundle(
    form: str,
    render_dir: Path,
    metrics: dict[str, Any] | None,
    ref_dir: Path,
    assets_dir: Path,
    baseline_render_dir: Path | None = None,
) -> dict[str, Any]:
    spec = SHEET_PANEL_SPECS[form]
    ref_px = measure_4k_reference_pack(ref_dir, form, ruler_out_dir=assets_dir)

    # Extract 3D anchors from metrics (fallback to documented defaults when inspecting legacy metrics.json)
    anchors = (metrics or {}).get("body_anchors") or (
        {"crown_z_m": 1.050, "heel_back_y_m": 0.058, "skirt_max_w_m": 0.576, "head_w_m": 0.340}
        if form == "chibi"
        else {"crown_z_m": 1.580, "heel_back_y_m": 0.098, "skirt_max_w_m": 0.660, "head_w_m": 0.255}
    )
    hybrid = compute_hybrid_targets(ref_px, anchors, form)

    g1 = (metrics or {}).get("g1_tail_metrics") or {}
    actual_slices = (metrics or {}).get("tail_slices") or []
    g1b_blueprint = (
        evaluate_blueprint_alignment(form, ref_px, hybrid, actual_slices, g1)
        if actual_slices and g1
        else None
    )
    svg_side = build_svg_side_blueprint(form, ref_px, hybrid, actual_slices)
    svg_rear = build_svg_rear_blueprint(form, ref_px, hybrid, actual_slices)
    svg_struct = build_svg_planform_and_cross_section(form, ref_px, g1)

    # Save standalone SVG files next to workbench
    (assets_dir / f"{form}_blueprint_side.svg").write_text(svg_side, encoding="utf-8")
    (assets_dir / f"{form}_blueprint_rear.svg").write_text(svg_rear, encoding="utf-8")
    (assets_dir / f"{form}_blueprint_structure.svg").write_text(svg_struct, encoding="utf-8")

    # Open 4K sheets once for view crops, IoU diffs, structure-4k plates, and 25-part crops
    im3 = Image.open(ref_dir / spec["3view"]["file"]).convert("RGB")
    im5 = Image.open(ref_dir / spec["5view"]["file"]).convert("RGB")
    ims = Image.open(ref_dir / spec["structure"]["file"]).convert("RGB")

    try:
        views_spec = [
            ("front", "Front 0°", im5, spec["5view"]["front"], "front.png"),
            ("side", "Side 90°", im3, spec["3view"]["side"], "side.png"),
            ("rear3q", "Rear 3/4 135°", im3, spec["3view"]["rear3q"], "back-angle.png"),
            ("rear", "Rear 180°", im3, spec["3view"]["rear"], "rear.png"),
        ]
        view_cards = []
        for vid, label, src_im, box_n, ren_file in views_spec:
            ref_crop = _crop_norm_img(src_im, box_n)
            ref_name = _save_fit_rgb(ref_crop, assets_dir / f"{form}_ref_{vid}.png", 520)
            ren_path = render_dir / ren_file
            ren_name = diff_name = base_name = onion_ref_name = onion_ren_name = None
            iou_res = None
            if ren_path.is_file():
                ren_fit = _crop_render_band(ren_path, 0.0, 1.0, 520)
                if ren_fit:
                    ren_name = _save_fit_rgb(ren_fit, assets_dir / f"{form}_ren_{vid}.png", 520)
                with Image.open(ren_path) as raw_ren:
                    diff_p = assets_dir / f"{form}_diff_{vid}.png"
                    iou_res = compute_silhouette_iou_and_diff(ref_crop, raw_ren, out_diff_path=diff_p)
                    diff_name = diff_p.name
                    on_ref, on_ren = align_pair_on_canvas(ref_crop, raw_ren, canvas_size=480)
                    onion_ref_name = _save_fit_rgb(on_ref, assets_dir / f"{form}_onion_ref_{vid}.png", 480)
                    onion_ren_name = _save_fit_rgb(on_ren, assets_dir / f"{form}_onion_ren_{vid}.png", 480)
            if baseline_render_dir and (baseline_render_dir / ren_file).is_file():
                bfit = _crop_render_band(baseline_render_dir / ren_file, 0.0, 1.0, 520)
                if bfit:
                    base_name = _save_fit_rgb(bfit, assets_dir / f"{form}_base_{vid}.png", 520)
            view_cards.append({
                "id": vid, "label": label, "ref_img": ref_name, "ren_img": ren_name,
                "base_img": base_name, "diff_img": diff_name,
                "onion_ref": onion_ref_name or ref_name, "onion_ren": onion_ren_name or ren_name,
                "iou": iou_res,
            })

        # Structure-4K & anti-floating plates (each card gets its true matching reference & distinct 3D shot!)
        side_crop_full = _crop_norm_img(im3, spec["3view"]["side"])
        hair_side_ref = side_crop_full.crop((0, 0, side_crop_full.width, int(side_crop_full.height * (0.58 if form == "chibi" else 0.48))))
        struct_cards = []
        for sid, title, ref_src_im, ren_candidates, ren_band, note in (
            ("fluke_planform", "Fluke Planform — Authoritative Horizontal Shape", _crop_norm_img(ims, spec["structure"]["fluke_planform"]), ("fluke-top.png",), (0.0, 1.0), "双叶外形与水平朝向严格以此水平俯视图为准"),
            ("bloomer_row", "Under-Skirt Bloomers & Tail-Hole Layering (Cutaway)", _crop_norm_img(ims, spec["structure"]["bloomer_row"]), ("bloomer-hole.png", "bloomer-lift.png"), (0.0, 1.0), "Q2 裙内南瓜灯笼裤与尾孔分层（剖视验证零穿底模）"),
            ("lift_bloomer", "Lifted-Tail Bloomer Connection & Flexibility", _crop_norm_img(ims, spec["structure"]["lift_bloomer"]), ("bloomer-lift.png", "pose-lift.png"), (0.0, 1.0), "仅参考灯笼裤衔接、腹面过渡与柔韧性（不照搬仰视扭曲尾叶）"),
            ("tail_hole_macro", "Tail-Hole Ruffled Collar Macro", _crop_norm_img(ims, spec["structure"]["tail_hole_macro"]), ("bloomer-hole.png", "root-rear.png"), (0.14, 0.72), "荷叶松紧环紧贴尾根、尾顶零探出腰头"),
            ("skeleton_side", "Pelvis-to-Tail Side Anatomy", _crop_norm_img(ims, spec["structure"]["skeleton_side"]), ("root-side.png", "fluke-side.png"), (0.0, 1.0), "骨盆至尾根顺畅过渡与腰结下方严密收口"),
            ("hair_back", "Back-of-Head Hair & Bows (Anti-Floating)", hair_side_ref, ("hair-side.png", "side.png"), (0.0, 1.0), "对照 3view-4k 侧视头背与耳结/发结（零悬空、后凸收紧）"),
        ):
            r_out = _save_fit_rgb(ref_src_im, assets_dir / f"{form}_struct_ref_{sid}.png", 480)
            ren_out = None
            for cand in ren_candidates:
                cp = render_dir / cand
                if cp.is_file():
                    cf = _crop_render_band(cp, ren_band[0], ren_band[1], 480)
                    if cf:
                        ren_out = _save_fit_rgb(cf, assets_dir / f"{form}_struct_ren_{sid}.png", 480)
                        break
            struct_cards.append({"id": sid, "title": title, "note": note, "ref_img": r_out, "ren_img": ren_out})

        # Build 25-part cropped comparison gallery
        ref_lookup: dict[str, Image.Image] = {
            "front": _crop_norm_img(im5, spec["5view"]["front"]),
            "side": side_crop_full,
            "rear3q": _crop_norm_img(im3, spec["3view"]["rear3q"]),
            "rear": _crop_norm_img(im3, spec["3view"]["rear"]),
            **{k: _crop_norm_img(im5, box) for k, box in spec["5view"]["details"].items()},
            "fluke_planform": _crop_norm_img(ims, spec["structure"]["fluke_planform"]),
            "skeleton_side": _crop_norm_img(ims, spec["structure"]["skeleton_side"]),
            "bloomer_tail_in": _crop_norm_img(ims, spec["structure"]["bloomer_tail_in"]),
            "lift_bloomer": _crop_norm_img(ims, spec["structure"]["lift_bloomer"]),
        }
        part_cards = []
        for idx, (pkey, plabel, criterion, _shot) in enumerate(CHECKS, 1):
            c_ren, m_ren, ren_stem, ref_key, c_ref, m_ref = PART_CROP_BANDS[pkey]
            ry0, ry1 = c_ren if form == "chibi" else m_ren
            fy0, fy1 = c_ref if form == "chibi" else m_ref
            ref_src = ref_lookup[ref_key]
            if fy0 > 0.01 or fy1 < 0.99:
                ref_part = ref_src.crop((0, int(ref_src.height * fy0), ref_src.width, int(ref_src.height * fy1)))
            else:
                ref_part = ref_src
            ref_fn = _save_fit_rgb(ref_part, assets_dir / f"{form}_part_ref_{pkey}.png", 340)
            ren_fn = base_fn = None
            rp = render_dir / f"{ren_stem}.png"
            if not rp.is_file() and pkey == "opening":
                rp = render_dir / "root-angle.png"
            if not rp.is_file() and pkey == "motion":
                rp = render_dir / "pose-lift.png"
            if rp.is_file():
                r_crop = _crop_render_band(rp, ry0, ry1, 340)
                if r_crop:
                    ren_fn = _save_fit_rgb(r_crop, assets_dir / f"{form}_part_ren_{pkey}.png", 340)
            if baseline_render_dir:
                bp = baseline_render_dir / f"{ren_stem}.png"
                if not bp.is_file() and pkey == "opening":
                    bp = baseline_render_dir / "root-angle.png"
                if not bp.is_file() and pkey == "motion":
                    bp = baseline_render_dir / "pose-lift.png"
                if bp.is_file():
                    b_crop = _crop_render_band(bp, ry0, ry1, 340)
                    if b_crop:
                        base_fn = _save_fit_rgb(b_crop, assets_dir / f"{form}_part_base_{pkey}.png", 340)
            part_cards.append({
                "index": idx, "key": pkey, "label": plabel, "criterion": criterion,
                "shot": rp.stem, "ref_img": ref_fn, "ren_img": ren_fn, "base_img": base_fn,
            })
    finally:
        im3.close()
        im5.close()
        ims.close()

    # Build Hybrid Anchor Comparison Rows (Actual 3D vs 4K %H Target vs 4K Local Anchor Target)
    t = hybrid["targets"]
    heel_mm = hybrid["anchors_mm"]["heel_back_y_mm"]
    act_reach = (g1.get("max_posterior_y_mm", 0.0) - heel_mm) if g1 else None
    act_aspect = (
        round(g1["peduncle_mid_width_mm"] / g1["peduncle_mid_depth_mm"], 2)
        if g1 and g1.get("peduncle_mid_depth_mm", 0) > 1.0
        else None
    )
    act_hair_y = ((metrics or {}).get("g2_hair_bounds") or {}).get("rear_hair_max_y_mm")
    act_bow_w = ((metrics or {}).get("body_anchors") or {}).get("waist_bow_w_mm")
    act_chord_span = g1.get("fluke_chord_over_span")
    act_notch_ratio = g1.get("fluke_notch_depth_over_chord")

    def _row(name: str, rule: str, tgt_h: Any, tgt_anc: Any, actual: Any, unit: str = "mm", tol_pct: float = 0.16) -> dict:
        ref_val = tgt_anc if rule.startswith("anchor") else tgt_h
        err_str = "—"
        ok = None
        if isinstance(actual, (int, float)) and isinstance(ref_val, (int, float)) and abs(ref_val) > 1e-6:
            delta = actual - ref_val
            pct = delta / ref_val
            err_str = f"{delta:+.1f}{unit} ({pct*100:+.1f}%)" if unit == "mm" else f"{delta:+.3f} ({pct*100:+.1f}%)"
            ok = abs(pct) <= tol_pct
        return {
            "metric": name,
            "rule": rule,
            "target_H": f"{tgt_h}{unit}" if tgt_h is not None else "—",
            "target_anchor": f"{tgt_anc}{unit}" if tgt_anc is not None else "—",
            "actual": f"{round(actual, 2)}{unit}" if isinstance(actual, (int, float)) else "—",
            "error": err_str,
            "ok": ok,
        }

    cal_rows = [
        _row("Tail Reach Behind Heel (Side 90°)", "H ratio", t["tail_reach_behind_heel_mm"]["h_mm"], t["tail_reach_behind_heel_mm"]["anchor_mm"], round(act_reach, 1) if act_reach is not None else None, "mm", 0.18),
        _row("Tail Max Posterior Y (World)", "H ratio", t["tail_max_y_mm"]["h_mm"], t["tail_max_y_mm"]["anchor_mm"], g1.get("max_posterior_y_mm"), "mm", 0.15),
        _row("Ankle Dorsal Back Y (Side 90°)", "H ratio", t["ankle_dorsal_y_mm"]["h_mm"], t["ankle_dorsal_y_mm"]["anchor_mm"], g1.get("ankle_dorsal_y_mm"), "mm", 0.18),
        _row("Peduncle Mid Depth Y (Side 90°)", "H ratio", t["peduncle_mid_depth_mm"]["h_mm"], t["peduncle_mid_depth_mm"]["anchor_mm"], g1.get("peduncle_mid_depth_mm"), "mm", 0.22),
        _row("Fluke Span X (Rear 180°)", "anchor_skirt", t["fluke_span_mm"]["h_mm"], t["fluke_span_mm"]["anchor_mm"], g1.get("fluke_span_mm"), "mm", 0.12),
        _row("Ankle Waist Width X (Rear 180°)", "anchor_skirt", t["ankle_waist_width_mm"]["h_mm"], t["ankle_waist_width_mm"]["anchor_mm"], g1.get("ankle_waist_width_mm"), "mm", 0.22),
        _row("Peduncle Mid Width X (Rear 180°)", "anchor_skirt", t["peduncle_mid_width_mm"]["h_mm"], t["peduncle_mid_width_mm"]["anchor_mm"], g1.get("peduncle_mid_width_mm"), "mm", 0.20),
        _row("Waist Bow Width X (Rear 180°)", "anchor_skirt", t["waist_bow_width_mm"]["h_mm"], t["waist_bow_width_mm"]["anchor_mm"], act_bow_w, "mm", 0.22),
        _row("Rear Hair Max Y (Side 90°)", "H ratio", t["hair_max_y_mm"]["h_mm"], t["hair_max_y_mm"]["anchor_mm"], act_hair_y, "mm", 0.18),
        _row("Mid Peduncle Cross-Section W/D", "structure_4k", t["cross_section_mid_aspect"]["target"], t["cross_section_mid_aspect"]["target"], act_aspect, "", 0.28),
        _row("Fluke Planform Chord / Span", "structure_4k", t["fluke_chord_over_span"]["target"], t["fluke_chord_over_span"]["target"], act_chord_span, "", 0.28),
        _row("Fluke Central Notch / Chord", "structure_4k", t["fluke_notch_depth_over_chord"]["target"], t["fluke_notch_depth_over_chord"]["target"], act_notch_ratio, "", 0.35),
    ]

    contradictions = audit_reference_contradictions(form, ref_px, hybrid)
    return {
        "form": form,
        "anchors_mm": hybrid["anchors_mm"],
        "cal_rows": cal_rows,
        "g1b_blueprint": g1b_blueprint,
        "contradictions": contradictions,
        "svg_side": svg_side,
        "svg_rear": svg_rear,
        "svg_struct": svg_struct,
        "ruler_img": f"{form}_3view_ruler.png",
        "baseline_label": (
            f"Baseline ({baseline_render_dir.parent.name})"
            if baseline_render_dir is not None
            else "Baseline"
        ),
        "view_cards": view_cards,
        "struct_cards": struct_cards,
        "part_cards": part_cards,
        "metrics": metrics or {},
    }


def _render_form_html(bundle: dict[str, Any], asset_prefix: str) -> str:
    form = bundle["form"]
    m = bundle["metrics"]
    g1_gate = m.get("g1_tail_gate") or {}
    g1 = m.get("g1_tail_metrics") or {}
    floating = m.get("g2_floating_check") or {}
    bloomer = m.get("g2_bloomer_check") or {}
    hair_b = m.get("g2_hair_bounds") or {}
    g1b = bundle.get("g1b_blueprint") or {}

    def _pill(label: str, ok: Any) -> str:
        cls = "pass" if ok is True else ("fail" if ok is False else "warn")
        txt = "PASS" if ok is True else ("FAIL" if ok is False else "N/A")
        return f'<span class="pill {cls}">{escape(label)}: {txt}</span>'

    pills = "".join([
        _pill("G1 Curvature & 4K Tail", g1_gate.get("pass")),
        _pill("G1b 4K Blueprint Fidelity", g1b.get("pass")),
        _pill("G2 Rig/Weights/Keys", m.get("g2_pass")),
        _pill("G2 Zero-Floating", floating.get("pass")),
        _pill("G2 Hair Bounds", hair_b.get("pass")),
        _pill("G2 Bloomers & Tail-Hole", bloomer.get("pass")),
        _pill("Stress Poses", m.get("g2_stress_pass")),
    ])

    failures = list(g1_gate.get("failures") or [])
    if g1b.get("pass") is False:
        failures.extend(str(x) for x in (g1b.get("failures") or []))
    if floating.get("pass") is False:
        for item in (floating.get("floating_groups") or [])[:6]:
            failures.append(f"floating: {item.get('group')} gap={item.get('min_gap_mm')}mm -> {item.get('nearest_core')}")
    if hair_b.get("pass") is False:
        failures.append(f"hair_bounds: rear_max_y={hair_b.get('rear_hair_max_y_mm')}mm > limit {hair_b.get('limit_y_mm')}mm")
    if bloomer.get("pass") is False:
        failures.append(f"bloomer: {bloomer.get('error') or bloomer.get('failures')}")
    fail_html = (
        '<div class="alert-box"><strong>Hard-Gate Failures:</strong><ul>'
        + "".join(f"<li>{escape(str(f))}</li>" for f in failures)
        + "</ul></div>"
        if failures else '<div class="ok-box">All recorded hard geometric &amp; 4K pixel-ratio gates PASSED.</div>'
    )

    # Hybrid anchor table
    tr_rows = []
    for r in bundle["cal_rows"]:
        st_cls = "pass" if r["ok"] is True else ("fail" if r["ok"] is False else "warn")
        st_txt = "OK" if r["ok"] is True else ("DELTA" if r["ok"] is False else "INFO")
        tr_rows.append(
            f"<tr><td>{escape(r['metric'])}</td><td><code>{escape(r['rule'])}</code></td>"
            f"<td>{escape(r['target_H'])}</td><td>{escape(r['target_anchor'])}</td>"
            f"<td><strong>{escape(r['actual'])}</strong></td><td>{escape(r['error'])}</td>"
            f'<td><span class="pill {st_cls}">{st_txt}</span></td></tr>'
        )

    # Interactive Multi-View Comparison Stage (Side-by-side + Onion-Skin + Red-Blue Diff)
    view_html = []
    for vc in bundle["view_cards"]:
        iou = vc["iou"] or {}
        iou_badge = (
            f'<span class="pill {"pass" if iou.get("status") == "good" else ("warn" if iou.get("status") == "warn" else "fail")}">'
            f'Full IoU: {iou.get("full_iou", 0)*100:.1f}% | Lower IoU: {iou.get("lower_tail_iou", 0)*100:.1f}% | '
            f'Fluke IoU: {iou.get("fluke_zone_iou", 0)*100:.1f}% (Diff: {iou.get("fluke_zone_error", 0)*100:.1f}%)</span>'
            if iou else ""
        )
        base_lbl = bundle.get("baseline_label") or "Baseline"
        base_block = (
            f'<figure><figcaption>{escape(base_lbl)}</figcaption><img src="{asset_prefix}{escape(vc["base_img"])}" loading="lazy"></figure>'
            if vc["base_img"] else ""
        )
        onion_block = (
            f'<div class="onion-wrap"><div class="onion-box">'
            f'<img class="onion-base" src="{asset_prefix}{escape(vc["onion_ref"])}" alt="aligned ref">'
            f'<img class="onion-top" src="{asset_prefix}{escape(vc["onion_ren"])}" alt="aligned render" style="opacity:0.5">'
            f'</div><div class="onion-ctrl"><span>Onion Opacity <b class="op-val">50%</b></span>'
            f'<input type="range" min="0" max="100" value="50" oninput="setOnion(this, this.value)">'
            f'<button type="button" onclick="setOnion(this,0)">Ref</button>'
            f'<button type="button" onclick="setOnion(this,50)">50%</button>'
            f'<button type="button" onclick="setOnion(this,100)">3D</button></div></div>'
            if vc["ren_img"] else ""
        )
        diff_block = (
            f'<figure><figcaption>Red-Blue Diff (Red=Ref only, Blue=3D only)</figcaption><img src="{asset_prefix}{escape(vc["diff_img"])}" loading="lazy"></figure>'
            if vc["diff_img"] else ""
        )
        ren_block = (
            f'<figure><figcaption>3D Render</figcaption><img src="{asset_prefix}{escape(vc["ren_img"])}" loading="lazy"></figure>'
            if vc["ren_img"] else '<div class="missing">Render missing</div>'
        )
        view_html.append(
            f'<div class="view-card"><div class="vc-head"><h3>{escape(vc["label"])}</h3>{iou_badge}</div>'
            f'<div class="vc-grid"><figure><figcaption>4K Reference</figcaption><img src="{asset_prefix}{escape(vc["ref_img"])}" loading="lazy"></figure>'
            f"{base_block}{ren_block}<figure><figcaption>Interactive Onion-Skin</figcaption>{onion_block}</figure>{diff_block}</div></div>"
        )

    # Structure-4K plates
    struct_html = "".join(
        f'<div class="struct-card"><h4>{escape(sc["title"])}</h4>'
        f'<p class="crit">{escape(sc.get("note", ""))}</p><div class="pair">'
        f'<figure><figcaption>4K Reference</figcaption><img src="{asset_prefix}{escape(sc["ref_img"])}" loading="lazy"></figure>'
        f'<figure><figcaption>3D Verification Shot</figcaption>'
        + (f'<img src="{asset_prefix}{escape(sc["ren_img"])}" loading="lazy">' if sc["ren_img"] else '<div class="missing">Pending render</div>')
        + "</figure></div></div>"
        for sc in bundle["struct_cards"]
    )

    # Reference Sheet Contradictions & Authority Matrix
    contra_rows = "".join(
        f"<tr><td><strong>{escape(c['topic'])}</strong></td><td>{escape(c['conflict'])}</td><td>{escape(c['resolution'])}</td></tr>"
        for c in (bundle.get("contradictions") or [])
    )
    contra_section = (
        f'<section class="card"><h2>Reference Sheet Contradictions &amp; Authority Matrix (参考图矛盾显式披露)</h2>'
        f'<table><thead><tr><th>Discrepancy Topic</th><th>Observed Conflict Across 4K Sheets / .blend</th><th>Adopted Authority &amp; Resolution</th></tr></thead>'
        f'<tbody>{contra_rows}</tbody></table></section>'
        if contra_rows else ""
    )

    # 25-Part gallery
    parts_html = []
    for pc in bundle["part_cards"]:
        b_fig = (
            f'<figure><figcaption>Baseline</figcaption><img src="{asset_prefix}{escape(pc["base_img"])}" loading="lazy"></figure>'
            if pc["base_img"] else ""
        )
        r_fig = (
            f'<figure><figcaption>Current ({escape(pc["shot"])})</figcaption><img src="{asset_prefix}{escape(pc["ren_img"])}" loading="lazy"></figure>'
            if pc["ren_img"] else '<figure><figcaption>Missing</figcaption><div class="missing">N/A</div></figure>'
        )
        parts_html.append(
            f'<article class="part-card" id="{form}-{escape(pc["key"])}">'
            f'<h4>{pc["index"]:02d}. {escape(pc["label"])} <small>({escape(pc["key"])})</small></h4>'
            f'<p class="crit">{escape(pc["criterion"])}</p><div class="part-grid">'
            f'<figure><figcaption>4K Ref</figcaption><img src="{asset_prefix}{escape(pc["ref_img"])}" loading="lazy"></figure>'
            f"{b_fig}{r_fig}</div></article>"
        )

    # Floating diagnostics table
    f_groups = floating.get("floating_groups") or floating.get("checked_groups") or []
    float_rows = "".join(
        f"<tr><td>{escape(str(fg.get('group')))}</td><td>{fg.get('verts', 0)}</td>"
        f"<td><strong>{fg.get('min_gap_mm', 0)} mm</strong></td><td>{escape(str(fg.get('nearest_core', '—')))}</td>"
        f'<td><span class="pill {"pass" if fg.get("pass", True) else "fail"}">{"OK" if fg.get("pass", True) else "FLOAT"}</span></td></tr>'
        for fg in f_groups[:20]
    )
    float_section = (
        f'<section class="card"><h2>3D Floating &amp; Attachment Diagnostics</h2>'
        f'<table><thead><tr><th>Assembly / Mesh</th><th>Verts</th><th>Gap to Core</th><th>Nearest Core</th><th>Gate</th></tr></thead>'
        f'<tbody>{float_rows}</tbody></table></section>'
        if float_rows else ""
    )

    anc = bundle["anchors_mm"]
    return f"""
<section class="form-pane" data-form="{form}">
  <div class="card">
    <h2>{form.capitalize()} — Hard Gates &amp; 4K Calibration Summary</h2>
    <div class="pills">{pills}</div>
    {fail_html}
    <p class="meta">Local 3D Anchors: Crown H = <strong>{anc["crown_H_mm"]} mm</strong> | Heel Back Y = <strong>{anc["heel_back_y_mm"]} mm</strong> | Skirt Max W = <strong>{anc["skirt_max_w_mm"]} mm</strong> | Head W = <strong>{anc["head_w_mm"]} mm</strong> | G1 Dorsal Turn = <strong>{g1.get("dorsal_junction_max_turn_deg", "—")}°</strong> | Flips = <strong>{g1.get("dorsal_flipped_faces", "—")}/{g1.get("ventral_flipped_faces", "—")}</strong></p>
  </div>

  <section class="card">
    <h2>Vector SVG Schematic Blueprints (4K Pixel-Calibrated vs 3D Model)</h2>
    <div class="svg-grid">
      <div class="svg-wrap">{bundle["svg_side"]}</div>
      <div class="svg-wrap">{bundle["svg_rear"]}</div>
      <div class="svg-wrap">{bundle["svg_struct"]}</div>
    </div>
    <details><summary>Inspect 4K Pixel Ruler Verification Overlay</summary>
      <img class="ruler-img" src="{asset_prefix}{escape(bundle["ruler_img"])}" loading="lazy" alt="4K pixel ruler">
    </details>
  </section>

  <section class="card">
    <h2>Q1 Hybrid Anchor Calibration Table (%H Target &amp; Local Anchor Target vs 3D Actual)</h2>
    <table>
      <thead><tr><th>Landmark / Metric</th><th>Calibration Rule</th><th>4K Target (%H)</th><th>4K Target (Anchor)</th><th>3D Actual</th><th>Error</th><th>Status</th></tr></thead>
      <tbody>{"".join(tr_rows)}</tbody>
    </table>
  </section>

  {contra_section}

  {float_section}

  <section class="card">
    <h2>Multi-Angle Alignment, Onion-Skin Slider &amp; Red-Blue Silhouette Diff (Soft Score)</h2>
    {"".join(view_html)}
  </section>

  <section class="card">
    <h2>Structure-4K Detail Plates (Bloomers, Tail-Hole Ruffle, Fluke Planform, Back Hair)</h2>
    <div class="struct-grid">{struct_html}</div>
  </section>

  <section class="card">
    <h2>Complete 25-Part Detail Comparison Gallery</h2>
    <div class="parts-grid">{"".join(parts_html)}</div>
  </section>
</section>
"""


WORKBENCH_CSS = """
*{box-sizing:border-box}body{margin:0;background:#eef3fa;color:#122847;font:14px/1.55 "Segoe UI","Microsoft YaHei",sans-serif}
header{background:linear-gradient(120deg,#10264a,#1d4b8f);color:#fff;padding:18px 24px;position:sticky;top:0;z-index:10;box-shadow:0 2px 10px rgba(10,25,50,.18)}
header h1{margin:0 0 6px;font-size:20px}header .sub{opacity:.88;font-size:13px;margin:0}
.tabs{display:flex;gap:10px;margin-top:12px}.tab-btn{border:0;border-radius:8px;padding:7px 16px;font-weight:700;cursor:pointer;background:rgba(255,255,255,.16);color:#fff}
.tab-btn.active{background:#fff;color:#10264a}
main{width:min(1440px,96%);margin:18px auto 48px}
.card{background:#fff;border:1px solid #d7e2f0;border-radius:12px;padding:16px 20px;margin-bottom:16px;box-shadow:0 1px 4px rgba(15,35,70,.04)}
h2{margin:0 0 12px;font-size:16px;color:#143666;border-bottom:1px solid #e6edf7;padding-bottom:6px}
h3,h4{margin:0 0 8px;color:#193e72}.pills{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px}
.pill{display:inline-block;padding:3px 10px;border-radius:99px;font-size:12px;font-weight:700}
.pill.pass{background:#dcfce7;color:#166534}.pill.fail{background:#fee2e2;color:#991b1b}.pill.warn{background:#fef3c7;color:#92400e}
.alert-box{background:#fff1f2;border:1px solid #fecdd3;border-radius:8px;padding:10px 14px;color:#9f1239;margin:8px 0}
.ok-box{background:#f0fdf4;border:1px solid #bbf7d0;border-radius:8px;padding:10px 14px;color:#166534;margin:8px 0}
.meta{color:#475569;font-size:13px;margin:8px 0 0}
table{width:100%;border-collapse:collapse;font-size:13px}th,td{padding:7px 9px;border-bottom:1px solid #e7eef8;text-align:left}
th{background:#f5f8fd;color:#1e3a5f;font-weight:700}code{background:#eef4fc;padding:1px 5px;border-radius:4px;font-size:12px}
.svg-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(380px,1fr));gap:12px}.svg-wrap svg{width:100%;height:auto;display:block}
.ruler-img{width:100%;height:auto;border-radius:8px;border:1px solid #d7e2f0;margin-top:8px}
.view-card{border:1px solid #e1eaf5;border-radius:10px;padding:12px;margin-bottom:14px;background:#fafcff}
.vc-head{display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px}
.vc-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(230px,1fr));gap:10px}
figure{margin:0;background:#fff;border:1px solid #e2eaf4;border-radius:8px;padding:6px;text-align:center}
figcaption{font-size:12px;font-weight:600;color:#475569;margin-bottom:5px}
figure img{width:100%;height:290px;object-fit:contain;display:block;border-radius:4px}
.onion-wrap{display:flex;flex-direction:column;gap:6px}
.onion-box{position:relative;height:262px;background:#f8fafd;border-radius:4px;overflow:hidden}
.onion-box img{position:absolute;inset:0;width:100%;height:100%;object-fit:contain}
.onion-ctrl{background:#10264a;color:#fff;font-size:11px;padding:4px 7px;border-radius:6px;display:flex;align-items:center;gap:5px}
.onion-ctrl input{flex:1;min-width:60px}
.onion-ctrl button{border:0;border-radius:4px;padding:2px 6px;font-size:10px;font-weight:700;cursor:pointer;background:rgba(255,255,255,.18);color:#fff}
.onion-ctrl button:hover{background:#fff;color:#10264a}
.struct-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(420px,1fr));gap:12px}
.struct-card{border:1px solid #e1eaf5;border-radius:10px;padding:10px;background:#fafcff}.pair{display:grid;grid-template-columns:1fr 1fr;gap:8px}
.pair figure img{height:220px}
.parts-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(420px,1fr));gap:12px}
.part-card{border:1px solid #e1eaf5;border-radius:10px;padding:10px;background:#fafcff}.crit{font-size:12px;color:#475569;margin:0 0 8px}
.part-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(120px,1fr));gap:8px}.part-grid figure img{height:185px}
.missing{height:180px;display:flex;align-items:center;justify-content:center;color:#94a3b8;font-size:12px;background:#f8fafc}
.form-pane{display:none}.form-pane.active{display:block}
"""


def build_audit_workbench(
    *,
    title: str,
    out_html: Path,
    ref_dir: Path,
    forms_inputs: dict[str, dict[str, Any]],
) -> dict[str, Any]:
    """Build complete interactive HTML calibration workbench + SVG blueprints + IoU diff assets.

    `forms_inputs` maps form ('chibi' | 'mature') -> {
        'render_dir': Path,
        'metrics': dict | None,
        'baseline_render_dir': Path | None,
    }
    """
    out_html.parent.mkdir(parents=True, exist_ok=True)
    assets_dir = out_html.parent / f"{out_html.stem}_assets"
    assets_dir.mkdir(parents=True, exist_ok=True)
    asset_prefix = f"{assets_dir.name}/"

    bundles = {}
    panes_html = []
    tab_btns = []
    summary = {}

    for idx, (form, cfg) in enumerate(forms_inputs.items()):
        bundle = _prepare_form_bundle(
            form=form,
            render_dir=Path(cfg["render_dir"]),
            metrics=cfg.get("metrics"),
            ref_dir=ref_dir,
            assets_dir=assets_dir,
            baseline_render_dir=Path(cfg["baseline_render_dir"]) if cfg.get("baseline_render_dir") else None,
        )
        bundles[form] = bundle
        pane = _render_form_html(bundle, asset_prefix)
        if idx == 0:
            pane = pane.replace('class="form-pane"', 'class="form-pane active"', 1)
        panes_html.append(pane)
        tab_btns.append(
            f'<button class="tab-btn{" active" if idx == 0 else ""}" onclick="switchForm(\'{form}\', this)">'
            f'{form.capitalize()} Audit</button>'
        )
        summary[form] = {
            "anchors_mm": bundle["anchors_mm"],
            "g1b_blueprint": bundle["g1b_blueprint"],
            "ious": {vc["id"]: vc["iou"] for vc in bundle["view_cards"] if vc["iou"]},
            "cal_rows": bundle["cal_rows"],
            "contradictions": bundle["contradictions"],
        }

    html = f"""<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<link rel="icon" href="data:,">
<title>{escape(title)}</title><style>{WORKBENCH_CSS}</style></head>
<body>
<header>
  <h1>{escape(title)}</h1>
  <p class="sub">4K Pixel-Calibrated Hybrid Anchor Workbench (Q1 %H + Local Anchor | Q2 Bloomers &amp; Tail-Hole | Q3 Hard Geometry Gates + Soft Silhouette IoU)</p>
  <div class="tabs">{"".join(tab_btns)}</div>
</header>
<main>{"".join(panes_html)}</main>
<script>
function switchForm(form, btn) {{
  document.querySelectorAll('.form-pane').forEach(p => p.classList.toggle('active', p.dataset.form === form));
  document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
  btn.classList.add('active');
}}
function setOnion(el, val) {{
  const wrap = el.closest('.onion-wrap');
  const v = Math.max(0, Math.min(100, Number(val)));
  wrap.querySelector('.onion-top').style.opacity = v / 100;
  wrap.querySelector('input[type="range"]').value = v;
  wrap.querySelector('.op-val').textContent = Math.round(v) + '%';
}}
</script>
</body></html>"""

    out_html.write_text(html, encoding="utf-8")
    summary_path = out_html.parent / f"{out_html.stem}_summary.json"
    summary_path.write_text(json.dumps(summary, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return {"html": str(out_html), "summary_json": str(summary_path), "summary": summary}
