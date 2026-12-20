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

from run_harness import _verify_webgl2_render, build_alignment_sheet, build_motion_sheet, evaluate_skill_qa_gate  # noqa: E402
from tail_metrics import analyze_tail_mesh, evaluate_tail_gates  # noqa: E402


def _make_synthetic_tail(
    *,
    kink_bump_m: float = 0.0,
    yaw_deg: float = 0.0,
    flip_flukes: bool = False,
    lift_z_m: float = 0.0,
    shallow_lizard: bool = False,
    form: str = "chibi",
) -> tuple[list[tuple[float, float, float]], list[tuple[int, int, int]]]:
    """Generate a closed smooth parametric whale-tail mesh matching 4K J-curve proportions (or defective ramp)."""
    scale = 1.0 if form == "chibi" else 1.44
    n_rows = 36
    n_seg = 48
    verts: list[tuple[float, float, float]] = []
    tris: list[tuple[int, int, int]] = []
    yaw = math.radians(yaw_deg)
    cy_pivot = (0.30 if not shallow_lizard else 0.40) * scale

    for r in range(n_rows):
        t = r / (n_rows - 1)  # 0 at pelvic root -> 1 at fluke trailing edge
        if shallow_lizard:
            # Defective tail-11-style shallow diagonal skinny ramp sticking far backward
            cy = (0.08 + 0.46 * t) * scale
            cz = (0.45 * ((1.0 - t) ** 1.35) + 0.012) * scale
            half_x = (0.072 * (1.0 - 0.35 * math.sin(math.pi * min(1.0, t / 0.72)))) * scale
            fan = max(0.0, (t - 0.62) / 0.38)
            fan_s = fan * fan * (3.0 - 2.0 * fan)
            half_x = half_x * (1.0 - fan_s) + (0.215 * scale) * fan_s
            half_d = (0.068 * ((1.0 - t) ** 1.3) * (1.0 - fan_s) + 0.005 * (1.0 - t * 0.4)) * scale
        else:
            # Steep anime whale-tail J-curve dropping vertically behind heels then sweeping into plump wide flukes
            if form == "chibi":
                cy = 0.085 + 0.095 * math.sin(min(1.0, t / 0.60) * math.pi * 0.5) + 0.195 * (max(0.0, t - 0.40) / 0.60) ** 1.7
                cz = 0.425 * ((1.0 - t) ** 1.80) + 0.026
                ped_w = 0.112 * (0.72 + 0.28 * math.sin(min(1.0, t / 0.52) * math.pi))
                fan = max(0.0, (t - 0.56) / 0.44)
                fan_s = fan * fan * (3.0 - 2.0 * fan)
                half_x = ped_w * (1.0 - fan_s) + 0.280 * fan_s
                half_d = 0.096 * (1.0 - 0.50 * (t ** 1.15)) * (1.0 - 0.30 * fan_s) + 0.024 * fan_s * (1.0 - 0.45 * fan)
            else:
                cy = 0.12 + 0.10 * math.sin(min(1.0, t / 0.60) * math.pi * 0.5) + 0.305 * (max(0.0, t - 0.42) / 0.58) ** 1.65
                cz = 0.90 * ((1.0 - t) ** 1.95) + 0.032
                ped_w = 0.122 * (0.62 + 0.38 * math.sin(min(1.0, t / 0.48) * math.pi))
                fan = max(0.0, (t - 0.58) / 0.42)
                fan_s = fan * fan * (3.0 - 2.0 * fan)
                half_x = ped_w * (1.0 - fan_s) + 0.405 * fan_s
                half_d = 0.115 * (1.0 - 0.56 * (t ** 1.2)) * (1.0 - 0.28 * fan_s) + 0.028 * fan_s * (1.0 - 0.45 * fan)

        for j in range(n_seg):
            ang = 2.0 * math.pi * j / n_seg
            s, c = math.sin(ang), math.cos(ang)  # s=lateral, c=+1 dorsal, c=-1 ventral
            x = half_x * s
            a = abs(s)
            # Swept crescent trailing edge on blades
            sweep = fan_s * (0.040 if not shallow_lizard else 0.055) * scale * (a ** 1.6)
            y = cy + half_d * c * (1.0 - fan_s * 0.72) + sweep
            # Smooth plump hydrofoil cross-section (zero sudden step bump on dorsal crest!)
            foil = 1.0 - fan_s * 0.28 * (a ** 1.6)
            z_thick = half_d * c * foil * (0.35 + 0.65 * fan_s)
            notch = fan_s * 0.016 * scale * math.exp(-((a / 0.22) ** 2)) * (1.0 - max(0.0, c) * 0.8)
            tip_arch = fan_s * 0.006 * scale * (a ** 2.4) * (1.0 - max(0.0, c) * 0.6)
            z = cz + z_thick + notch + tip_arch
            # Smoothly seat lower belly pads onto z = 0 without creating a hard step
            pad = fan_s * math.exp(-(((a - 0.45) / 0.30) ** 2))
            v_w = max(0.0, -c)
            z = max(0.0, z * (1.0 - min(1.0, 1.45 * pad * v_w)))
            # Optional injected dorsal kink/bump right at peduncle-fluke junction
            if kink_bump_m > 0.0 and c > 0.0:
                dip = -0.5 * kink_bump_m * math.exp(-(((t - 0.62) / 0.04) ** 2))
                hump = kink_bump_m * math.exp(-(((t - 0.74) / 0.045) ** 2))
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
                for expected in ("ankle_heel_proximity", "posterior_reach_range", "fluke_span_range", "fluke_too_thin"):
                    self.assertIn(expected, joined, f"{form} missing {expected} in {gate['failures']}")


if __name__ == "__main__":
    unittest.main()
