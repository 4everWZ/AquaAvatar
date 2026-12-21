"""Unit tests for the Aqua Anime-Game Modeling Alignment Harness (no Blender needed)."""

from __future__ import annotations

import math
import sys
import tempfile
import unittest
from pathlib import Path

from PIL import Image

HARNESS_DIR = Path(__file__).resolve().parents[1] / "harness"
sys.path.insert(0, str(HARNESS_DIR))

from audit_workbench import build_audit_workbench  # noqa: E402
from ref_calibration import (  # noqa: E402
    align_pair_on_canvas,
    build_svg_planform_and_cross_section,
    build_svg_rear_blueprint,
    build_svg_side_blueprint,
    compute_hybrid_targets,
    compute_silhouette_iou_and_diff,
    evaluate_blueprint_alignment,
)
from run_harness import _verify_webgl2_render, build_alignment_sheet, build_motion_sheet, evaluate_skill_qa_gate  # noqa: E402
from tail_metrics import analyze_tail_mesh, evaluate_motion_frame, evaluate_tail_gates  # noqa: E402


def _make_synthetic_tail(
    *,
    kink_bump_m: float = 0.0,
    yaw_deg: float = 0.0,
    flip_flukes: bool = False,
    lift_z_m: float = 0.0,
    shallow_lizard: bool = False,
    doorstop_ramp: bool = False,
    stiff_pipe: bool = False,
    non_oblate: bool = False,
    shallow_notch: bool = False,
    deep_notch: bool = False,
    molar_scallop: bool = False,
    form: str = "chibi",
) -> tuple[list[tuple[float, float, float]], list[tuple[int, int, int]]]:
    """Generate a closed smooth parametric whale-tail mesh matching 4K pixel-calibrated J/S proportions."""
    scale = 1.0 if form == "chibi" else 1.44
    n_rows = 48
    n_seg = 48
    verts: list[tuple[float, float, float]] = []
    tris: list[tuple[int, int, int]] = []
    yaw = math.radians(yaw_deg)
    cy_pivot = (0.28 if not shallow_lizard else 0.40) * scale

    for r in range(n_rows):
        t = r / (n_rows - 1)  # 0 at pelvic root -> 1 at fluke trailing edge
        if shallow_lizard:
            # Defective shallow diagonal skinny ramp sticking far backward
            cy = (0.08 + 0.46 * t) * scale
            cz = (0.45 * ((1.0 - t) ** 1.35) + 0.012) * scale
            half_x = (0.072 * (1.0 - 0.35 * math.sin(math.pi * min(1.0, t / 0.72)))) * scale
            fan = max(0.0, (t - 0.62) / 0.38)
            fan_s = fan * fan * (3.0 - 2.0 * fan)
            half_x = half_x * (1.0 - fan_s) + (0.215 * scale) * fan_s
            half_d = (0.068 * ((1.0 - t) ** 1.3) * (1.0 - fan_s) + 0.005 * (1.0 - t * 0.4)) * scale
        else:
            # 4K 3view-4k calibrated steep anime whale tail with S-curve ankle waist tuck,
            # silky concave J-bend, and sleek horizontal crescent flukes!
            if form == "chibi":
                u_bend = max(0.0, (t - 0.52) / 0.48)
                cy = 0.130 + 0.014 * math.sin(min(1.0, t / 0.52) * math.pi * 0.5) + 0.258 * (u_bend ** 1.60)
                if doorstop_ramp:
                    cz = 0.405 * ((1.0 - t) ** 1.56) + 0.024
                else:
                    # Smooth C2 drop into sleek horizontal blade (no hard C0 clamp!)
                    cz = 0.395 * ((1.0 - t) ** 2.35) + 0.022 * (1.0 - 0.30 * u_bend)
                ped_w = 0.080 + 0.044 * math.exp(-(((t - 0.18) / 0.15) ** 2))
                fan = max(0.0, (t - 0.69) / 0.31)
                fan_s = fan * fan * (3.0 - 2.0 * fan)
                half_x = ped_w * (1.0 - fan_s) + 0.300 * fan_s
                blade_half = (0.032 if doorstop_ramp else 0.016) * (1.0 - 0.48 * fan)
                half_d = (0.095 if not non_oblate else 0.165) * (1.0 - 0.35 * (t ** 1.1)) * (1.0 - fan_s) + blade_half * fan_s
            else:
                u_bend = max(0.0, (t - 0.50) / 0.50)
                if stiff_pipe:
                    s_arch = 0.020 * math.sin(min(1.0, t / 0.56) * math.pi)
                    cy = 0.180 + s_arch + 0.240 * (u_bend ** 1.55)
                else:
                    # Pronounced S-curve: proud upper arch @ 35%H (back_y~300mm), tucked ankle waist @ 14%H (back_y~225mm)
                    s_arch = 0.046 * math.exp(-(((t - 0.22) / 0.14) ** 2)) - 0.024 * math.exp(-(((t - 0.52) / 0.11) ** 2))
                    cy = 0.178 + s_arch + 0.268 * (u_bend ** 1.50)
                if doorstop_ramp:
                    cz = 0.900 * ((1.0 - t) ** 1.80) + 0.025
                else:
                    cz = 0.890 * ((1.0 - t) ** 2.75) + 0.024 * (1.0 - 0.35 * u_bend)
                ped_w = 0.050 + 0.058 * math.exp(-(((t - 0.22) / 0.16) ** 2))
                fan = max(0.0, (t - 0.64) / 0.36)
                fan_s = fan * fan * (3.0 - 2.0 * fan)
                half_x = ped_w * (1.0 - fan_s) + 0.366 * fan_s
                blade_half = (0.034 if doorstop_ramp else 0.017) * (1.0 - 0.48 * fan)
                half_d = (0.095 if not non_oblate else 0.165) * (1.0 - 0.36 * (t ** 1.15)) * (1.0 - fan_s) + blade_half * fan_s

        for j in range(n_seg):
            ang = 2.0 * math.pi * j / n_seg
            s, c = math.sin(ang), math.cos(ang)  # s=lateral, c=+1 dorsal, c=-1 ventral
            x = half_x * s
            a = abs(s)
            # Structure-4K swept crescent trailing edge + deep central heart notch
            if shallow_notch:
                sweep = fan_s * (0.015 * scale * (1.0 - a) + 0.005 * scale * a)
            else:
                belly = math.exp(-(((a - 0.44) / 0.30) ** 2))
                notch_amp = 0.064 if (form == "chibi" or deep_notch) else 0.012
                notch_cut = notch_amp * scale * math.exp(-((a / 0.19) ** 2))
                if molar_scallop:
                    # Inject defective molar-tooth / W-scallop dent at u~0.76 + rear horn at u=1.0
                    dent = 0.016 * scale * math.exp(-(((a - 0.76) / 0.11) ** 2))
                    horn = 0.028 * scale * (max(0.0, (a - 0.68) / 0.32) ** 2)
                    sweep = fan_s * (0.044 * scale * belly - dent + horn - notch_cut)
                elif shallow_lizard:
                    sweep = fan_s * (0.055 * scale * (a ** 1.6))
                else:
                    tip_fwd = 0.022 * scale * (max(0.0, (a - 0.46) / 0.54) ** 2)
                    sweep = fan_s * (0.048 * scale * belly - tip_fwd - notch_cut)
            y = cy + half_d * c * (1.0 - fan_s * 0.85) + sweep
            # Sleek hydrodynamic cross-section + delicate horizontal mid-lobe camber
            foil = 1.0 - fan_s * 0.24 * (a ** 1.7)
            z_thick = half_d * c * foil * (0.35 + 0.65 * fan_s)
            dome_amp = (0.036 if doorstop_ramp else 0.008) if form == "chibi" else (0.045 if doorstop_ramp else 0.010)
            dome_z = fan_s * dome_amp * math.exp(-(((a - 0.36) / 0.28) ** 2)) * (0.35 + 0.65 * max(0.0, c)) * (1.0 - 0.55 * fan)
            notch = fan_s * 0.014 * scale * math.exp(-((a / 0.20) ** 2)) * (1.0 - max(0.0, c) * 0.6)
            tip_arch = fan_s * 0.006 * scale * (a ** 2.4) * (1.0 - max(0.0, c) * 0.5)
            z = cz + z_thick + dome_z + notch + tip_arch
            # Smoothly seat lower belly pads onto z = 0 without creating a hard step
            pad = fan_s * math.exp(-(((a - 0.45) / 0.30) ** 2))
            v_w = max(0.0, -c)
            z = max(0.0, z * (1.0 - min(1.0, 1.45 * pad * v_w)))
            # Optional injected dorsal kink/bump right at peduncle-fluke junction
            if kink_bump_m > 0.0 and c > 0.0:
                dip = -0.5 * kink_bump_m * math.exp(-(((t - 0.62) / 0.035) ** 2))
                hump = kink_bump_m * math.exp(-(((t - 0.72) / 0.038) ** 2))
                z += (dip + hump) * c
            z = max(0.0, z) + lift_z_m

            # Optional horizontal yaw twist on fluke
            ang_t = yaw * fan_s
            xr = x * math.cos(ang_t) + (y - cy_pivot) * math.sin(ang_t)
            yr = cy_pivot - x * math.sin(ang_t) + (y - cy_pivot) * math.cos(ang_t)
            verts.append((xr, yr, z))

    for r in range(n_rows - 1):
        for j in range(n_seg):
            k = (j + 1) % n_seg
            a = r * n_seg + j
            b = r * n_seg + k
            c_idx = (r + 1) * n_seg + k
            d = (r + 1) * n_seg + j
            if flip_flukes and r >= int(n_rows * 0.6):
                tris.append((a, c_idx, b))
                tris.append((a, d, c_idx))
            else:
                tris.append((a, b, c_idx))
                tris.append((a, c_idx, d))
    return verts, tris


class ModelingHarnessTests(unittest.TestCase):
    def test_moving_flukes_must_clear_floor_and_keep_two_valid_sides_per_lobe(self):
        metrics = analyze_tail_mesh(*_make_synthetic_tail(), "chibi")
        self.assertTrue(evaluate_motion_frame(metrics, 0)["pass"])
        self.assertFalse(evaluate_motion_frame(metrics, 1)["pass"])
        for key, value in (
            ("left_blade_cells_verified", 1), ("right_blade_cells_verified", 1),
            ("min_fluke_thickness_mm", 0.5), ("min_z_mm", -3.51),
            ("dorsal_flipped_faces", 1), ("ventral_flipped_faces", 1),
        ):
            with self.subTest(key=key):
                self.assertFalse(evaluate_motion_frame({**metrics, key: value}, 0)["pass"])

    def test_rounded_flukes_require_relief_and_preserve_existing_vetoes(self):
        for form, low, high, height in (("chibi", 30, 68, 82), ("mature", 32, 72, 96)):
            with self.subTest(form=form):
                flat = analyze_tail_mesh(*_make_synthetic_tail(form=form), form)
                self.assertTrue(evaluate_tail_gates(flat)["pass"])
                rounded = dict(flat, fluke_profile="rounded", mid_lobe_thickness_mm=low,
                               fluke_dorsal_mid_z_mm=height)
                self.assertTrue(evaluate_tail_gates(rounded)["pass"])
                for name, value in (
                    ("mid_lobe_thickness_mm", low - 1),
                    ("mid_lobe_thickness_mm", high + 1),
                    ("fluke_dorsal_mid_z_mm", height - 1),
                    ("fluke_dorsal_slope_deg", 17.6),
                    ("dorsal_flipped_faces", 1),
                    ("ventral_flipped_faces", 1),
                    ("grounded_pads_both_sides", False),
                ):
                    self.assertFalse(evaluate_tail_gates({**rounded, name: value})["pass"], name)
                self.assertTrue(evaluate_tail_gates(flat)["pass"])

    def test_smooth_symmetric_tail_passes_all_gates(self):
        for form in ("chibi", "mature"):
            with self.subTest(form=form):
                verts, tris = _make_synthetic_tail(form=form)
                metrics = analyze_tail_mesh(verts, tris, form)
                gate = evaluate_tail_gates(metrics, form)
                self.assertTrue(gate["pass"], f"{form} smooth tail failed: {gate['failures']} | {metrics}")
                self.assertEqual(metrics["dorsal_flipped_faces"], 0)
                self.assertEqual(metrics["ventral_flipped_faces"], 0)
                self.assertLess(metrics["fluke_yaw_deg"], 2.0)

    def test_kinked_junction_fails_kink_and_rebound_gate(self):
        verts, tris = _make_synthetic_tail(kink_bump_m=0.032, form="chibi")
        metrics = analyze_tail_mesh(verts, tris, "chibi")
        gate = evaluate_tail_gates(metrics, "chibi")
        self.assertFalse(gate["pass"])
        joined = " ".join(gate["failures"])
        self.assertTrue(
            "dorsal_kink" in joined or "dorsal_rebound_bump" in joined or "silhouette_rebound_bump" in joined,
            f"Expected kink/rebound failure, got: {gate['failures']}",
        )

    def test_yawed_fluke_fails_twist_gate(self):
        verts, tris = _make_synthetic_tail(yaw_deg=23.0, form="chibi")
        metrics = analyze_tail_mesh(verts, tris, "chibi")
        gate = evaluate_tail_gates(metrics, "chibi")
        self.assertFalse(gate["pass"])
        self.assertTrue(any("fluke_yaw_twist" in f for f in gate["failures"]), gate["failures"])

    def test_flipped_fluke_normals_trigger_veto(self):
        verts, tris = _make_synthetic_tail(flip_flukes=True, form="chibi")
        metrics = analyze_tail_mesh(verts, tris, "chibi")
        gate = evaluate_tail_gates(metrics, "chibi")
        self.assertFalse(gate["pass"])
        self.assertTrue(any("fluke_flip_veto" in f for f in gate["failures"]), gate["failures"])

    def test_floating_tail_fails_grounding_gate(self):
        verts, tris = _make_synthetic_tail(lift_z_m=0.025, form="chibi")
        metrics = analyze_tail_mesh(verts, tris, "chibi")
        gate = evaluate_tail_gates(metrics, "chibi")
        self.assertFalse(gate["pass"])
        self.assertTrue(any("ground_contact_z" in f for f in gate["failures"]), gate["failures"])

    def test_alignment_sheet_composes_rgba_renders(self):
        with tempfile.TemporaryDirectory() as tmp:
            rdir = Path(tmp)
            for name in ("front.png", "side.png", "fluke-side.png", "pose-wag-L.png"):
                im = Image.new("RGBA", (128, 128), (0, 0, 0, 0))
                for y in range(24, 104):
                    for x in range(32, 96):
                        im.putpixel((x, y), (40, 110, 230, 255))
                im.save(rdir / name)
            out = build_alignment_sheet(rdir, rdir / "alignment_sheet.png", "Test", "G1=PASS")
            self.assertIsNotNone(out)
            self.assertTrue(out.is_file())
            with Image.open(out) as sheet:
                self.assertEqual(sheet.mode, "RGB")
                self.assertGreater(sheet.width, 800)

    def test_swung_laterally_offset_flipped_fluke_still_triggers_veto(self):
        verts, tris = _make_synthetic_tail(flip_flukes=True, form="chibi")
        # Shift entire tail laterally by +0.28m (simulating high-amplitude wag_L)
        swung = [(x + 0.28, y, z) for (x, y, z) in verts]
        metrics = analyze_tail_mesh(swung, tris, "chibi")
        self.assertGreaterEqual(metrics["dorsal_faces_checked"], 4)
        self.assertGreater(metrics["dorsal_flipped_faces"], 0)
        gate = evaluate_tail_gates(metrics, "chibi")
        self.assertFalse(gate["pass"])
        self.assertTrue(any("fluke_flip_veto" in f for f in gate["failures"]), gate["failures"])

    def test_skill_qa_gate_blocks_broken_qa_or_export(self):
        bad_qa = {
            "qa_check_tail": {"returncode": 0, "result": {"pass": False, "errors": ["zero_area_uv"]}},
            "rig_check_tail": {"returncode": 0, "result": {"ok": True, "pass": True, "skin": {"Aqua Q reference caudal skin": {"unweighted": 0, "over_4": 0, "not_normalized": 0}}}},
            "check_export_glb": {"returncode": 0, "result": {"pass": True, "errors": []}},
        }
        res_qa = evaluate_skill_qa_gate(bad_qa, "chibi")
        self.assertFalse(res_qa["pass"])
        self.assertTrue(any("qa_check_tail_failed" in f for f in res_qa["failures"]))

        bad_export = {
            "qa_check_tail": {"returncode": 0, "result": {"pass": True, "errors": []}},
            "rig_check_tail": {"returncode": 0, "result": {"ok": True, "pass": False, "skin": {"Aqua Mature | Pelvis-to-flukes": {"unweighted": 0, "over_4": 0, "not_normalized": 0}}}},
            "check_export_glb": {"returncode": 1, "result": {"pass": False, "errors": ["missing_morphs"]}},
        }
        res_exp = evaluate_skill_qa_gate(bad_export, "mature")
        self.assertFalse(res_exp["pass"])
        self.assertTrue(any("check_export_glb_failed" in f for f in res_exp["failures"]))

        good_mature = {
            "qa_check_tail": {"returncode": 0, "result": {"pass": True, "errors": []}},
            "rig_check_tail": {"returncode": 0, "result": {"ok": True, "pass": False, "skin": {"Aqua Mature | Pelvis-to-flukes": {"unweighted": 0, "over_4": 0, "not_normalized": 0}}}},
            "check_export_glb": {"returncode": 0, "result": {"pass": True, "errors": []}},
        }
        self.assertTrue(evaluate_skill_qa_gate(good_mature, "mature")["pass"])
        self.assertTrue(evaluate_skill_qa_gate({"skipped": True}, "chibi")["pass"])

    def test_motion_sheet_composes_frames(self):
        with tempfile.TemporaryDirectory() as tmp:
            mdir = Path(tmp) / "motion"
            mdir.mkdir()
            for i in range(6):
                Image.new("RGBA", (64, 64), (30, 90, 220, 255)).save(mdir / f"{i:02d}.png")
            out = build_motion_sheet(mdir, Path(tmp) / "motion_sheet.png", "Test", "chibi")
            self.assertIsNotNone(out)
            self.assertTrue(out.is_file())

    def test_one_sided_flipped_lobe_triggers_flip_veto(self):
        verts, tris = _make_synthetic_tail(form="chibi")
        bad_tris = []
        for i0, i1, i2 in tris:
            p0, p1, p2 = verts[i0], verts[i1], verts[i2]
            cx = (p0[0] + p1[0] + p2[0]) / 3.0
            cz = (p0[2] + p1[2] + p2[2]) / 3.0
            ux, uy, uz = p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]
            vx, vy, vz = p2[0] - p0[0], p2[1] - p0[1], p2[2] - p0[2]
            nz = ux * vy - uy * vx
            if cx < -0.04 and cz < 0.14 and nz > 0.0:
                bad_tris.append((i0, i2, i1))
            else:
                bad_tris.append((i0, i1, i2))
        metrics = analyze_tail_mesh(verts, bad_tris, "chibi")
        gate = evaluate_tail_gates(metrics, "chibi")
        self.assertFalse(gate["pass"])
        self.assertGreater(metrics["dorsal_flipped_faces"], 0)
        self.assertTrue(
            any("fluke_flip_veto" in f for f in gate["failures"]),
            f"Expected fluke_flip_veto on one-sided flipped lobe, got: {gate['failures']}",
        )

    def test_insufficient_sagittal_faces_fail_gate(self):
        verts = [(0.0, 0.0, 0.0), (0.1, 0.0, 0.0), (0.0, 0.1, 0.05), (-0.1, 0.0, 0.0)]
        tris = [(0, 1, 2), (0, 2, 3)]
        metrics = analyze_tail_mesh(verts, tris, "chibi")
        gate = evaluate_tail_gates(metrics, "chibi")
        self.assertFalse(metrics["sagittal_profile_valid"])
        self.assertFalse(gate["pass"])
        self.assertTrue(any("sagittal_profile_insufficient" in f for f in gate["failures"]), gate["failures"])

    def test_verify_webgl2_fails_when_glb_missing(self):
        with tempfile.TemporaryDirectory() as tmp:
            missing_glb = Path(tmp) / "does_not_exist.glb"
            res = _verify_webgl2_render(missing_glb, Path(tmp) / "renders", "chibi")
            self.assertFalse(res["pass"])
            self.assertEqual(res["reason"], "glb_missing")

    def test_shallow_skinny_lizard_tail_fails_proportion_gates(self):
        for form in ("chibi", "mature"):
            with self.subTest(form=form):
                verts, tris = _make_synthetic_tail(shallow_lizard=True, form=form)
                metrics = analyze_tail_mesh(verts, tris, form)
                gate = evaluate_tail_gates(metrics, form)
                self.assertFalse(gate["pass"], f"{form} shallow lizard ramp unexpectedly passed: {metrics}")
                joined = " ".join(gate["failures"])
                for expected in ("ankle_heel_proximity", "posterior_reach_range", "fluke_span_range", "fluke_thickness_range"):
                    self.assertIn(expected, joined, f"{form} missing {expected} in {gate['failures']}")

    def test_non_oblate_and_shallow_notch_fail_4k_structure_gates(self):
        v_round, t_round = _make_synthetic_tail(non_oblate=True, form="mature")
        g_round = evaluate_tail_gates(analyze_tail_mesh(v_round, t_round, "mature"), "mature")
        self.assertFalse(g_round["pass"])
        self.assertTrue(any("cross_section_not_oblate" in f for f in g_round["failures"]), g_round["failures"])

        v_sh, t_sh = _make_synthetic_tail(shallow_notch=True, form="chibi")
        g_sh = evaluate_tail_gates(analyze_tail_mesh(v_sh, t_sh, "chibi"), "chibi")
        self.assertFalse(g_sh["pass"])
        self.assertTrue(any("fluke_notch_too_shallow" in f for f in g_sh["failures"]), g_sh["failures"])

        v_dp, t_dp = _make_synthetic_tail(deep_notch=True, form="mature")
        g_dp = evaluate_tail_gates(analyze_tail_mesh(v_dp, t_dp, "mature"), "mature")
        self.assertFalse(g_dp["pass"])
        self.assertTrue(any("fluke_notch_too_deep" in f for f in g_dp["failures"]), g_dp["failures"])

    def test_molar_scalloped_trailing_edge_fails_gate(self):
        for form in ("chibi", "mature"):
            with self.subTest(form=form):
                verts, tris = _make_synthetic_tail(molar_scallop=True, form=form)
                metrics = analyze_tail_mesh(verts, tris, form)
                self.assertGreater(metrics["trailing_edge_tip_rebound_mm"], 3.5)
                gate = evaluate_tail_gates(metrics, form)
                self.assertFalse(gate["pass"])
                self.assertTrue(
                    any("fluke_trailing_scallop" in f for f in gate["failures"]),
                    f"{form} missing fluke_trailing_scallop in {gate['failures']}",
                )
        # One-sided molar scallop (only right blade scalloped, left blade smooth) MUST also fail!
        v_ok, tris = _make_synthetic_tail(molar_scallop=False, form="chibi")
        v_bad, _ = _make_synthetic_tail(molar_scallop=True, form="chibi")
        v_one = [vb if vo[0] > 0.0 else vo for vo, vb in zip(v_ok, v_bad)]
        m_one = analyze_tail_mesh(v_one, tris, "chibi")
        self.assertGreater(m_one["trailing_edge_tip_rebound_mm"], 3.5)
        g_one = evaluate_tail_gates(m_one, "chibi")
        self.assertFalse(g_one["pass"])
        self.assertTrue(any("fluke_trailing_scallop" in f for f in g_one["failures"]), g_one["failures"])

    def test_doorstop_ramp_curvature_jump_and_scurve_tuck_gates(self):
        # 1. Steep thick doorstop/ramp fluke MUST fail slope and/or doorstop height gates on both forms
        for form in ("chibi", "mature"):
            with self.subTest(doorstop=form):
                verts, tris = _make_synthetic_tail(doorstop_ramp=True, form=form)
                metrics = analyze_tail_mesh(verts, tris, form)
                gate = evaluate_tail_gates(metrics, form)
                self.assertFalse(gate["pass"], f"{form} doorstop ramp unexpectedly passed: {metrics}")
                joined = " ".join(gate["failures"])
                self.assertTrue(
                    "fluke_doorstop_slope" in joined or "fluke_doorstop_too_tall" in joined or "fluke_thickness_range" in joined,
                    f"{form} missing doorstop failure in {gate['failures']} | metrics={metrics}",
                )

        # 2. Abrupt curvature jump kink MUST fail fine-step continuity/turn gate
        v_kink, t_kink = _make_synthetic_tail(kink_bump_m=0.036, form="mature")
        m_kink = analyze_tail_mesh(v_kink, t_kink, "mature")
        g_kink = evaluate_tail_gates(m_kink, "mature")
        self.assertFalse(g_kink["pass"])
        self.assertTrue(
            any(k in " ".join(g_kink["failures"]) for k in ("dorsal_curvature_jump", "dorsal_kink", "dorsal_rebound_bump")),
            f"Expected curvature jump / kink failure, got {g_kink['failures']}",
        )

        # 3. Mature stiff vertical pipe lacking S-curve waist tuck MUST fail ankle_scurve_tuck_missing
        v_pipe, t_pipe = _make_synthetic_tail(stiff_pipe=True, form="mature")
        m_pipe = analyze_tail_mesh(v_pipe, t_pipe, "mature")
        g_pipe = evaluate_tail_gates(m_pipe, "mature")
        self.assertFalse(g_pipe["pass"])
        self.assertLess(m_pipe["ankle_dorsal_tuck_mm"], 40.0)
        self.assertTrue(
            any("ankle_scurve_tuck_missing" in f for f in g_pipe["failures"]),
            f"Expected ankle_scurve_tuck_missing, got {g_pipe['failures']}",
        )

    def test_hybrid_anchor_calibration_svg_and_silhouette_iou(self):
        fake_ref = {
            "side": {
                "tail_tip_from_heel_H": 0.285,
                "hair_back_from_heel_H": 0.170,
                "side_tail_slices": [
                    {"z_frac_H": 0.05, "front_from_heel_H": 0.0, "back_from_heel_H": 0.25, "depth_H": 0.25},
                    {"z_frac_H": 0.18, "front_from_heel_H": 0.01, "back_from_heel_H": 0.08, "depth_H": 0.16},
                    {"z_frac_H": 0.28, "front_from_heel_H": 0.00, "back_from_heel_H": 0.08, "depth_H": 0.17},
                ],
            },
            "rear": {
                "fluke_span_H": 0.59,
                "fluke_span_over_skirt": 1.06,
                "bow_w_H": 0.38,
                "bow_w_over_skirt": 0.68,
                "hair_max_w_H": 0.58,
                "hair_w_over_head": 1.35,
                "rear_tail_slices": [
                    {"z_frac_H": 0.03, "width_H": 0.59, "width_over_skirt": 1.06},
                    {"z_frac_H": 0.18, "width_H": 0.15, "width_over_skirt": 0.27},
                    {"z_frac_H": 0.28, "width_H": 0.23, "width_over_skirt": 0.42},
                    {"z_frac_H": 0.35, "width_H": 0.22, "width_over_skirt": 0.39},
                ],
            },
            "structure": {
                "cross_section_upper_aspect": 1.52,
                "cross_section_mid_aspect": 1.90,
                "fluke_planform": {"chord_over_span": 0.28, "notch_depth_over_chord": 0.45},
            },
        }
        anchors = {"crown_z_m": 1.05, "heel_back_y_m": 0.058, "skirt_max_w_m": 0.576, "head_w_m": 0.34}
        hybrid = compute_hybrid_targets(fake_ref, anchors, "chibi")
        self.assertAlmostEqual(hybrid["targets"]["fluke_span_mm"]["anchor_mm"], 610.6, delta=0.5)
        self.assertAlmostEqual(hybrid["targets"]["tail_reach_behind_heel_mm"]["h_mm"], 299.2, delta=0.5)

        svg_s = build_svg_side_blueprint("chibi", fake_ref, hybrid)
        svg_r = build_svg_rear_blueprint("chibi", fake_ref, hybrid)
        svg_p = build_svg_planform_and_cross_section("chibi", fake_ref)
        for svg in (svg_s, svg_r, svg_p):
            self.assertIn("<svg ", svg)
            self.assertIn("</svg>", svg)

        with tempfile.TemporaryDirectory() as tmp:
            # Identical silhouettes -> IoU == 1.0; shifted silhouette -> IoU < 0.7
            im_a = Image.new("RGBA", (200, 200), (0, 0, 0, 0))
            for y in range(40, 180):
                for x in range(60, 140):
                    im_a.putpixel((x, y), (30, 80, 220, 255))
            diff_p = Path(tmp) / "diff.png"
            same = compute_silhouette_iou_and_diff(im_a, im_a, out_diff_path=diff_p)
            self.assertGreater(same["full_iou"], 0.98)
            self.assertTrue(diff_p.is_file())

            im_b = Image.new("RGBA", (200, 200), (0, 0, 0, 0))
            for y in range(40, 180):
                for x in range(30, 190):
                    im_b.putpixel((x, y), (30, 80, 220, 255))
            mismatch = compute_silhouette_iou_and_diff(im_a, im_b)
            self.assertLess(mismatch["full_iou"], 0.75)

            # Edge-bleed sliver from an adjacent 4K panel must be filtered out, preserving high IoU!
            im_bleed = Image.new("RGB", (220, 200), (255, 255, 255))
            for y in range(40, 180):
                for x in range(60, 140):
                    im_bleed.putpixel((x, y), (30, 80, 220))
            for y in range(70, 110):
                for x in range(217, 220):
                    im_bleed.putpixel((x, y), (20, 50, 140))
            cleaned = compute_silhouette_iou_and_diff(im_bleed, im_a)
            self.assertGreater(cleaned["full_iou"], 0.94, f"Adjacent-panel bleed shifted IoU: {cleaned}")
            al_ref, al_ren = align_pair_on_canvas(im_bleed, im_a, canvas_size=256)
            self.assertEqual(al_ref.size, (256, 256))
            self.assertEqual(al_ren.size, (256, 256))

            # Interior white clothing (apron/face enclosed by dark lineart) MUST stay solid foreground!
            im_white_apron = Image.new("RGB", (200, 200), (255, 255, 255))
            for y in range(40, 180):
                for x in range(60, 140):
                    if y in (40, 41, 178, 179) or x in (60, 61, 138, 139):
                        im_white_apron.putpixel((x, y), (25, 40, 120))
            solid_check = compute_silhouette_iou_and_diff(im_white_apron, im_a)
            self.assertGreater(solid_check["full_iou"], 0.95, f"Interior white clothes dropped as holes: {solid_check}")
            self.assertIn("fluke_zone_iou", solid_check)
            self.assertIn("fluke_zone_error", solid_check)

            # Closed ahoge loop on top of identical 80x140 body must NEVER flood-fill into a solid beret or hijack crown_y!
            im_ahoge = Image.new("RGB", (200, 200), (255, 255, 255))
            for y in range(40, 180):
                for x in range(60, 140):
                    im_ahoge.putpixel((x, y), (30, 80, 220))
            for y in range(18, 40):
                for x in range(82, 118):
                    if y in (18, 19, 38, 39) or x in (82, 83, 116, 117):
                        im_ahoge.putpixel((x, y), (25, 65, 200))
            ahoge_check = compute_silhouette_iou_and_diff(im_ahoge, im_a)
            self.assertGreater(ahoge_check["full_iou"], 0.90, f"Closed ahoge loop distorted crown alignment: {ahoge_check}")

    def test_blueprint_alignment_gate_rejects_shrunken_side_depth_and_low_flukes(self):
        fake_ref = {
            "side": {
                "tail_tip_from_heel_H": 0.242,
                "hair_back_from_heel_H": 0.130,
                "side_tail_slices": [
                    {"z_frac_H": 0.01, "front_from_heel_H": 0.055, "back_from_heel_H": 0.245, "depth_H": 0.190},
                    {"z_frac_H": 0.03, "front_from_heel_H": 0.033, "back_from_heel_H": 0.242, "depth_H": 0.209},
                    {"z_frac_H": 0.05, "front_from_heel_H": 0.020, "back_from_heel_H": 0.245, "depth_H": 0.225},
                    {"z_frac_H": 0.08, "front_from_heel_H": 0.009, "back_from_heel_H": 0.230, "depth_H": 0.221},
                    {"z_frac_H": 0.16, "front_from_heel_H": 0.010, "back_from_heel_H": 0.090, "depth_H": 0.080},
                    {"z_frac_H": 0.25, "front_from_heel_H": 0.028, "back_from_heel_H": 0.118, "depth_H": 0.090},
                    {"z_frac_H": 0.35, "front_from_heel_H": 0.004, "back_from_heel_H": 0.125, "depth_H": 0.121},
                    {"z_frac_H": 0.40, "front_from_heel_H": -0.010, "back_from_heel_H": 0.119, "depth_H": 0.129},
                ],
            },
            "rear": {
                "fluke_span_H": 0.42, "fluke_span_over_skirt": 1.11,
                "bow_w_H": 0.21, "bow_w_over_skirt": 0.55,
                "hair_max_w_H": 0.33, "hair_w_over_head": 2.0,
                "rear_tail_slices": [
                    {"z_frac_H": 0.015, "width_H": 0.42, "width_over_skirt": 1.11},
                    {"z_frac_H": 0.03, "width_H": 0.41, "width_over_skirt": 1.08},
                    {"z_frac_H": 0.05, "width_H": 0.38, "width_over_skirt": 1.00},
                    {"z_frac_H": 0.26, "width_H": 0.065, "width_over_skirt": 0.172},
                    {"z_frac_H": 0.35, "width_H": 0.102, "width_over_skirt": 0.270},
                    {"z_frac_H": 0.40, "width_H": 0.126, "width_over_skirt": 0.333},
                    {"z_frac_H": 0.45, "width_H": 0.157, "width_over_skirt": 0.414},
                ],
            },
            "structure": {"cross_section_mid_aspect": 1.9, "fluke_planform": {"chord_over_span": 0.30, "notch_depth_over_chord": 0.29}},
        }
        anchors = {"crown_z_m": 1.58, "heel_back_y_m": 0.101, "skirt_max_w_m": 0.660, "head_w_m": 0.286}
        hyb = compute_hybrid_targets(fake_ref, anchors, "mature")
        # Shrunken tail-13-like slices (plus heel void, shrunken rear upper peduncle & oversized chord/span) MUST FAIL G1b!
        bad_slices = [
            {"z_frac_H": 0.015, "width_x_mm": 720.0, "min_y_mm": 255.0, "max_y_mm": 430.0, "depth_y_mm": 175.0},
            {"z_frac_H": 0.03, "width_x_mm": 540.0, "min_y_mm": 220.0, "max_y_mm": 420.0, "depth_y_mm": 200.0},
            {"z_frac_H": 0.05, "width_x_mm": 400.0, "min_y_mm": 195.0, "max_y_mm": 380.0, "depth_y_mm": 185.0},
            {"z_frac_H": 0.08, "width_x_mm": 280.0, "min_y_mm": 175.0, "max_y_mm": 300.0, "depth_y_mm": 125.0},
            {"z_frac_H": 0.16, "width_x_mm": 102.0, "min_y_mm": 122.0, "max_y_mm": 203.0, "depth_y_mm": 81.0},
            {"z_frac_H": 0.25, "width_x_mm": 145.0, "min_y_mm": 113.0, "max_y_mm": 211.0, "depth_y_mm": 98.0},
            {"z_frac_H": 0.35, "width_x_mm": 135.0, "min_y_mm": 107.0, "max_y_mm": 229.0, "depth_y_mm": 122.0},
            {"z_frac_H": 0.40, "width_x_mm": 150.0, "min_y_mm": 102.0, "max_y_mm": 231.0, "depth_y_mm": 128.0},
            {"z_frac_H": 0.45, "width_x_mm": 180.0, "min_y_mm": 92.0, "max_y_mm": 228.0, "depth_y_mm": 136.0},
        ]
        bad_res = evaluate_blueprint_alignment("mature", fake_ref, hyb, bad_slices, {"max_posterior_y_mm": 460.0, "fluke_span_mm": 732.0, "fluke_chord_over_span": 0.42})
        self.assertFalse(bad_res["pass"])
        joined = " ".join(bad_res["failures"])
        for expected in (
            "blueprint_side_depth_shrunk",
            "blueprint_rear_fluke_3pctH",
            "blueprint_side_heel_ground_3pctH",
            "blueprint_side_heel_void_3pctH",
            "blueprint_side_heel_void_5pctH",
            "blueprint_side_fluke_dorsal_1.5pctH",
            "blueprint_side_fluke_dorsal_3pctH",
            "blueprint_rear_peduncle_40pctH",
            "blueprint_planform_chord_span",
        ):
            self.assertIn(expected, joined, f"Missing {expected} in {bad_res['failures']}")

        # A 52mm heel gap at 3%H (like rejected tail-14 Mature!) MUST fail tightened heel_ground_3pctH even when near 4K!
        gap_slices = [
            {"z_frac_H": 0.015, "width_x_mm": 730.0, "min_y_mm": 170.0, "max_y_mm": 484.0, "depth_y_mm": 314.0},
            {"z_frac_H": 0.03, "width_x_mm": 710.0, "min_y_mm": 153.5, "max_y_mm": 475.0, "depth_y_mm": 321.5},
            {"z_frac_H": 0.05, "width_x_mm": 640.0, "min_y_mm": 128.0, "max_y_mm": 450.0, "depth_y_mm": 322.0},
            {"z_frac_H": 0.08, "width_x_mm": 320.0, "min_y_mm": 115.0, "max_y_mm": 310.0, "depth_y_mm": 195.0},
            {"z_frac_H": 0.16, "width_x_mm": 105.0, "min_y_mm": 106.0, "max_y_mm": 236.0, "depth_y_mm": 130.0},
            {"z_frac_H": 0.25, "width_x_mm": 115.0, "min_y_mm": 114.0, "max_y_mm": 268.0, "depth_y_mm": 154.0},
            {"z_frac_H": 0.35, "width_x_mm": 182.0, "min_y_mm": 104.0, "max_y_mm": 298.0, "depth_y_mm": 194.0},
            {"z_frac_H": 0.40, "width_x_mm": 218.0, "min_y_mm": 94.0, "max_y_mm": 294.0, "depth_y_mm": 200.0},
            {"z_frac_H": 0.45, "width_x_mm": 264.0, "min_y_mm": 84.0, "max_y_mm": 284.0, "depth_y_mm": 200.0},
        ]
        gap_res = evaluate_blueprint_alignment("mature", fake_ref, hyb, gap_slices, {"max_posterior_y_mm": 484.0, "fluke_span_mm": 730.0, "fluke_chord_over_span": 0.31})
        self.assertFalse(gap_res["pass"])
        self.assertIn("blueprint_side_heel_ground_3pctH", " ".join(gap_res["failures"]))

        good_slices = [dict(s) for s in gap_slices]
        good_slices[1]["min_y_mm"] = 134.0  # heel + 33 mm <= heel + 38 mm, and within [-30, +28] of 4K 153mm
        good_res = evaluate_blueprint_alignment("mature", fake_ref, hyb, good_slices, {"max_posterior_y_mm": 484.0, "fluke_span_mm": 730.0, "fluke_chord_over_span": 0.31})
        self.assertTrue(good_res["pass"], f"Expected blueprint-aligned tail to pass G1b: {good_res['failures']}")

        rounded = {"max_posterior_y_mm": 484.0, "fluke_span_mm": 730.0,
                   "fluke_chord_over_span": 0.31, "fluke_profile": "rounded"}
        missing = evaluate_blueprint_alignment("mature", fake_ref, hyb, good_slices, rounded)
        self.assertIn("blueprint_rear_fluke_missing", " ".join(missing["failures"]))
        shoulder_ref = [{"z_frac_H": 0.07, "width_over_skirt": 0.84},
                        {"z_frac_H": 0.09, "width_over_skirt": 0.50}]
        full_ref = {**fake_ref, "rear": {**fake_ref["rear"],
                    "rear_tail_slices": fake_ref["rear"]["rear_tail_slices"] + shoulder_ref}}
        shoulders = good_slices + [{"z_frac_H": 0.07, "width_x_mm": 553.0},
                                   {"z_frac_H": 0.09, "width_x_mm": 330.0}]
        self.assertTrue(evaluate_blueprint_alignment("mature", full_ref, hyb, shoulders, rounded)["pass"])
        shoulders[-1]["width_x_mm"] = 125.0
        result = evaluate_blueprint_alignment("mature", full_ref, hyb, shoulders, rounded)
        self.assertIn("blueprint_rear_fluke_9pctH", " ".join(result["failures"]))

        # A sleek heel-hugging curve (heel + 20 mm at 3%H) MUST pass (never falsely flagged as a pouch!).
        hug_slices = [dict(s) for s in good_slices]
        hug_slices[1]["min_y_mm"] = 121.0  # heel + 20 mm
        hug_res = evaluate_blueprint_alignment("mature", fake_ref, hyb, hug_slices, {"max_posterior_y_mm": 484.0, "fluke_span_mm": 730.0, "fluke_chord_over_span": 0.31})
        self.assertTrue(hug_res["pass"], f"Sleek heel-hugging 3%H curve falsely failed G1b: {hug_res['failures']}")

        # A bloated forward heel-pouch protruding ahead of heel+12mm at 3%H MUST fail G1b!
        pouch_slices = [dict(s) for s in good_slices]
        pouch_slices[1]["min_y_mm"] = 105.0  # heel + 4 mm (< heel + 12 mm and -48 mm vs 4K)
        pouch_res = evaluate_blueprint_alignment("mature", fake_ref, hyb, pouch_slices, {"max_posterior_y_mm": 484.0, "fluke_span_mm": 730.0, "fluke_chord_over_span": 0.31})
        self.assertFalse(pouch_res["pass"])
        self.assertIn("blueprint_side_heel_pouch_3pctH", " ".join(pouch_res["failures"]))

    def test_fluke_dorsal_slope_rejects_wall_above_z_cap(self):
        from tail_metrics import _fluke_dorsal_slope_deg

        # A vertical wall or steep cliff sticking completely above z_cap_m MUST NOT bypass the slope gate as 0.0 deg!
        wall_verts = [(0.0, 0.30 + i * 0.02, 0.25 + i * 0.01) for i in range(10)]
        self.assertEqual(_fluke_dorsal_slope_deg(wall_verts, y_lo_m=0.28, y_hi_m=0.46, z_cap_m=0.19), 90.0)

    def test_build_audit_workbench_generates_html_and_svg_blueprints(self):
        with tempfile.TemporaryDirectory() as tmp:
            tpath = Path(tmp)
            ref_dir = tpath / "refs"
            ren_dir = tpath / "renders"
            ref_dir.mkdir()
            ren_dir.mkdir()
            # Synthesize minimal 4K-shaped white-background reference sheets with blue silhouette blocks
            for fname, sz in (
                ("chibi-3view-4k.png", (600, 340)),
                ("chibi-5view-details-4k.png", (600, 340)),
                ("chibi-3view-structure-4k.png", (600, 340)),
            ):
                im = Image.new("RGB", sz, (255, 255, 255))
                px = im.load()
                for y in range(40, 290):
                    for x in range(40, 560):
                        if (x // 180) in (0, 1, 2):
                            cx = (x // 180) * 180 + 95
                            if abs(x - cx) < (40 if y < 230 else 68):
                                px[x, y] = (20, 45, 165) if y > 260 else (35, 95, 225)
                im.save(ref_dir / fname)
            for rname in ("front.png", "side.png", "back-angle.png", "rear.png", "fluke-top.png", "hair-side.png", "bloomer-hole.png"):
                rim = Image.new("RGBA", (180, 180), (0, 0, 0, 0))
                rpx = rim.load()
                for y in range(20, 165):
                    for x in range(55, 125):
                        rpx[x, y] = (40, 100, 230, 255)
                rim.save(ren_dir / rname)
            out_html = tpath / "audit" / "workbench.html"
            res = build_audit_workbench(
                title="Synthetic Workbench Test",
                out_html=out_html,
                ref_dir=ref_dir,
                forms_inputs={"chibi": {"render_dir": ren_dir, "metrics": {"g1_tail_gate": {"pass": True, "failures": []}, "g2_pass": True}}},
            )
            self.assertTrue(out_html.is_file())
            self.assertTrue(Path(res["summary_json"]).is_file())
            html = out_html.read_text(encoding="utf-8")
            self.assertIn("Synthetic Workbench Test", html)
            self.assertIn("Onion Opacity", html)
            self.assertIn("Red-Blue Diff", html)
            self.assertIn("Reference Sheet Contradictions", html)
            self.assertIn('<link rel="icon" href="data:,">', html)
            self.assertIn("chibi_onion_ref_side.png", html)
            self.assertIn("chibi_onion_ren_side.png", html)
            self.assertTrue(len(res["summary"]["chibi"]["contradictions"]) >= 4)
            assets = out_html.parent / "workbench_assets"
            for svg_name in ("chibi_blueprint_side.svg", "chibi_blueprint_rear.svg", "chibi_blueprint_structure.svg"):
                self.assertTrue((assets / svg_name).is_file(), f"Missing {svg_name}")


if __name__ == "__main__":
    unittest.main()
