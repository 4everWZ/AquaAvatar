import copy
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from PIL import Image


TOOL = Path(__file__).resolve().parents[1]
REPO = TOOL.parents[1]
sys.path.insert(0, str(TOOL))

import pack_atlas  # noqa: E402
from pack_atlas import CORE_CLIPS, DESKTOP_CLIPS, main, pack_profile, validate_manifest  # noqa: E402


HIT_ZONES = {"head": [0.3, 0.1, 0.7, 0.4], "body": [0.25, 0.4, 0.75, 0.8], "tail": [0.1, 0.6, 0.35, 0.9]}


def _draw_box(size: tuple[int, int], box: tuple[int, int, int, int], color=(40, 160, 240, 255), halo: tuple[int, int, int, int] | None = None) -> Image.Image:
    im = Image.new("RGBA", size, (0, 0, 0, 0))
    if halo is not None:
        im.paste((10, 20, 30, 3), halo)
    im.paste(color, box)
    return im


def _make_face_dir(raw_dir: Path, view: str = "front") -> dict:
    vdir = raw_dir / "face" / view
    for sub, names in (("brows", ("neutral",)), ("eyes", ("open", "blink")), ("mouths", ("closed", "A"))):
        (vdir / sub).mkdir(parents=True, exist_ok=True)
        for name in names:
            Image.new("RGBA", (32, 16), (200, 80, 120, 255)).save(vdir / sub / f"{name}.png")
    Image.new("RGBA", (24, 24), (30, 90, 220, 255)).save(vdir / "iris.png")
    Image.new("RGBA", (64, 32), (80, 190, 255, 220)).save(vdir / "bangs.png")
    return {"baseSize": [128, 128], "anchor": [0.5, 0.5], "irisRange": [12, 8]}


class PackAtlasTest(unittest.TestCase):
    def setUp(self):
        tmp = REPO / "tmp"
        tmp.mkdir(exist_ok=True)
        temp = tempfile.TemporaryDirectory(prefix="aqua-pack-test-", dir=tmp)
        self.addCleanup(temp.cleanup)
        self.cwd = Path(temp.name)

    def _base_raw(self, raw_dir: Path, size=(512, 512)) -> dict:
        (raw_dir / "frames").mkdir(parents=True, exist_ok=True)
        return {
            "form": "q",
            "pivot": [0.5, 450 / size[1]],
            "hitZones": copy.deepcopy(HIT_ZONES),
            "clips": {},
        }

    def test_tailless_gait_survives_crop_and_runtime_validation(self):
        raw = self.cwd / "raw"
        manifest = self._base_raw(raw)
        del manifest["hitZones"]["tail"]
        gait = {"kind": "float", "direction": -1, "distance": 0.1, "samples": [
            {"travel": 0, "floor": 1}, {"travel": 0.05, "floor": 0.93},
        ]}
        manifest["clips"] = {
            "idle": {"frames": ["frames/body.png"]},
            "walk": {"frames": ["frames/body.png"] * 2, "gait": gait},
        }
        _draw_box((512, 512), (50, 100, 355, 470)).save(raw / "frames/body.png")
        (raw / "raw_manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        out = self.cwd / "full"
        self.assertEqual(main(["--input", str(raw), "--output-full", str(out), "--format", "png"]), 0)
        result = json.loads((out / "manifest.json").read_text(encoding="utf-8"))
        self.assertNotIn("character", result)
        self.assertNotIn("tail", result["hitZones"])
        self.assertEqual(result["clips"]["walk"]["gait"], gait)
        result["clips"]["walk"]["gait"]["samples"].pop()
        with self.assertRaisesRegex(ValueError, "gait"):
            validate_manifest(result)

    def test_external_character_survives_the_cli_and_binds_without_a_tail(self):
        raw = self.cwd / "raw"
        source = self._base_raw(raw)
        identity = {"id": "mint-drop", "displayName": "薄荷水滴"}
        source.update(character=identity, pivot=[.5, .875])
        del source["hitZones"]["tail"]
        for i, color in enumerate([(42, 197, 162, 255), (67, 181, 211, 255)]):
            _draw_box((64, 64), (10, 10, 54, 56), color).save(raw / f"frames/{i}.png")
        source["clips"] = {
            key: {"frames": ["frames/0.png"]} for key in DESKTOP_CLIPS if key != "tap_tail"
        }
        source["clips"]["walk"] = {
            "frames": ["frames/0.png", "frames/1.png"], "facing": "side",
            "gait": {"kind": "float", "direction": 1, "distance": .25,
                     "samples": [{"travel": 0, "floor": 1}, {"travel": .125, "floor": 1}]},
        }
        (raw / "raw_manifest.json").write_text(json.dumps(source), encoding="utf-8")
        full = self.cwd / "characters" / identity["id"]
        lite = self.cwd / "preview"
        self.assertEqual(main([
            "--input", str(raw), "--format", "png", "--max-atlas-size", "64",
            "--output-full", str(full), "--output-lite", str(lite),
        ]), 0)
        for folder in (full, lite):
            result = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
            self.assertEqual(result["character"], identity)
            self.assertNotIn("tail", result["hitZones"])
            self.assertNotIn("tap_tail", result["clips"])
            for atlas in result["atlases"].values():
                with Image.open(folder / atlas["file"]) as image:
                    image.load()
                    self.assertEqual(image.size, (atlas["width"], atlas["height"]))
            if folder == lite:
                self.assertEqual(set(result["clips"]), set(CORE_CLIPS))
            else:
                self.assertEqual(result["clips"]["walk"]["gait"], source["clips"]["walk"]["gait"])

        # Pillow decoded the pages above. Exercise the real desktop adapter
        # and gait with local blobs, without a browser, network or native IPC.
        load = """
            import assert from 'node:assert/strict';
            import {readFile} from 'node:fs/promises';
            import {join} from 'node:path';
            import {installedPack} from './apps/desktop-v2/src/installed-pack.mjs';
            const [full, lite, identity] = process.argv.slice(1);
            const install = root => installedPack(JSON.parse(identity),
                async (name, type) => new Blob([await readFile(join(root, name))], {type}),
                async url => assert.ok(url.startsWith('blob:')));
            const bound = await install(full);
            try {
                const cycle = bound.walk.plan(false, true);
                assert.equal(cycle.length, 3);
                assert.equal(new Set(cycle.map(f => f.art)).size, 2);
                assert.equal(bound.options.character.id, 'mint-drop');
            } finally {
                bound.dispose();
            }
            await assert.rejects(install(lite));
        """
        check = subprocess.run(
            ["node", "--input-type=module", "-e", load, str(full), str(lite), json.dumps(identity)],
            cwd=REPO, capture_output=True, text=True, encoding="utf-8",
        )
        self.assertEqual(check.returncode, 0, check.stderr)

        # A replacement may be rejected only after its pages were encoded.
        # The old installed character still needs to point at the old pixels.
        source["clips"].pop("nap")
        (raw / "raw_manifest.json").write_text(json.dumps(source), encoding="utf-8")
        _draw_box((64, 64), (10, 10, 54, 56), (200, 30, 0, 255)).save(raw / "frames/0.png")
        with self.assertRaisesRegex(ValueError, "nap"):
            pack_profile(raw, full, "full", fmt="png")
        with Image.open(full / "idle.png") as idle:
            self.assertEqual(idle.getpixel((5, 5)), (42, 197, 162, 255))
        self.assertIn("nap", json.loads((full / "manifest.json").read_text(encoding="utf-8"))["clips"])

    def test_character_validation_is_not_bypassed_when_gait_is_missing(self):
        raw = self.cwd / "raw"
        source = self._base_raw(raw)
        source.update(character={"id": "mint-drop", "displayName": "薄荷水滴"})
        source["clips"] = {key: {"frames": ["frames/0.png"]} for key in DESKTOP_CLIPS}
        _draw_box((512, 512), (4, 4, 36, 36)).save(raw / "frames/0.png")
        for profile, change, error in [
            ("full", lambda m: None, "步态"),
            ("full", lambda m: m["clips"].pop("nap"), "nap"),
            ("full", lambda m: m.update(character=None), "角色"),
            ("lite", lambda m: m["character"].update(id="default"), "角色"),
        ]:
            with self.subTest(profile=profile, error=error):
                broken = copy.deepcopy(source)
                change(broken)
                (raw / "raw_manifest.json").write_text(json.dumps(broken), encoding="utf-8")
                out = self.cwd / profile
                with self.assertRaisesRegex(ValueError, error):
                    pack_profile(raw, out, profile, fmt="png")
                self.assertFalse((out / "manifest.json").exists())

    def test_mature_resolutions_and_face_alignment_through_desktop_staging(self):
        raw = self.cwd / "raw"
        manifest = self._base_raw(raw)
        manifest.update(form="mature", pivot=[0.5, 1], face={"front": _make_face_dir(raw)})
        head = {"x": 0.5, "y": 0.25, "scale": 1.0, "rot": 0.0}
        manifest["clips"] = {
            "idle": {"frames": ["frames/body.png"]},
            "read": {"faceOverlay": "full", "faceView": "front", "frames": [{"file": "frames/body.png", "head": head}]},
        }
        Image.new("RGBA", (1024, 1536), (40, 160, 240, 255)).save(raw / "frames/body.png")
        (raw / "raw_manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        full, lite, detail = (self.cwd / name for name in ("full", "lite", "detail"))
        self.assertEqual(main([
            "--input", str(raw), "--output-full", str(full / "mature/sprite"), "--format", "png",
        ]), 0)
        self.assertEqual(main([
            "--input", str(raw), "--output-full", str(detail / "mature/sprite"), "--mature-full-height", "1536",
            "--output-lite", str(lite / "mature/sprite"), "--lossless",
        ]), 0)

        # Exercise the same optional-pack discovery and JS validation as a desktop build.
        rig = self.cwd / "rig"
        layers = rig / "q/png"
        layers.mkdir(parents=True)
        Image.new("L", (1752, 2336)).save(layers / "01.png")
        layer = (layers / "01.png").read_bytes()
        for index in range(2, 7):
            (layers / f"0{index}.png").write_bytes(layer)
        (rig / "mature/png").mkdir(parents=True)
        Image.new("RGBA", (424, 956)).save(rig / "mature/png/folded.png")
        output = self.cwd / "staged"
        stage = """
            import {stageLocal} from './apps/desktop-v2/tools/stage-local.mjs';
            const [input, spriteInput, output] = process.argv.slice(1);
            await stageLocal({input, spriteInput, output});
        """
        for source, width, height in ((full, 768, 1152), (lite, 512, 768), (detail, 1024, 1536)):
            with self.subTest(height=height):
                result = subprocess.run(
                    ["node", "--input-type=module", "-e", stage, str(rig), str(source), str(output)],
                    cwd=REPO, capture_output=True, text=True, check=False,
                )
                self.assertEqual(result.returncode, 0, result.stderr)
                sprite = output / "mature/sprite"
                packed = validate_manifest(json.loads((sprite / "manifest.json").read_text(encoding="utf-8")), sprite)
                self.assertEqual((packed["designWidth"], packed["designHeight"]), (width, height))
                self.assertEqual(packed["face"]["front"]["baseSize"], [height // 12] * 2)
                frame = packed["clips"]["idle"]["frames"][0]
                self.assertEqual(frame["rect"], [4, 4, width, height])
                self.assertEqual(frame["offset"], [-width // 2, -height])
                if source == lite:
                    self.assertNotIn("read", packed["clips"])
                else:
                    self.assertEqual(packed["clips"]["read"]["frames"][0]["head"], head)
                for atlas in packed["atlases"].values():
                    with Image.open(sprite / atlas["file"]) as image:
                        image.load()
                        self.assertEqual(image.size, (atlas["width"], atlas["height"]))

    def test_mature_detail_requires_valid_form_profile_and_height_and_never_upscales(self):
        raw = self.cwd / "raw"
        manifest = self._base_raw(raw)
        manifest["clips"]["idle"] = {"frames": ["frames/body.png"]}
        Image.new("RGBA", (96, 512), (40, 160, 240, 255)).save(raw / "frames/body.png")
        source = raw / "raw_manifest.json"
        output = self.cwd / "output"
        for form, profile, height in (
            ("mature", "full", 2048), ("mature", "full", 1152.0), ("mature", "lite", 1536),
            ("q", "full", 1536), ("unknown", "full", None),
        ):
            with self.subTest(form=form, profile=profile, height=height):
                manifest["form"] = form
                source.write_text(json.dumps(manifest), encoding="utf-8")
                with self.assertRaises(ValueError):
                    pack_profile(raw, output, profile, mature_full_height=height)
                self.assertFalse(output.exists())
        manifest["form"] = "mature"
        source.write_text(json.dumps(manifest), encoding="utf-8")
        packed = pack_profile(raw, output, "full", mature_full_height=1536)
        self.assertEqual((packed["designWidth"], packed["designHeight"]), (96, 512))
        del manifest["form"]
        source.write_text(json.dumps(manifest), encoding="utf-8")
        packed = pack_profile(raw, output, "lite")
        self.assertEqual((packed["form"], packed["designHeight"]), ("q", 256))

    def test_tight_crop_ignores_low_alpha_and_preserves_foot_pivot_and_jump_lift(self):
        raw = self.cwd / "raw_pivot"
        manifest = self._base_raw(raw, size=(1024, 1024))
        manifest["pivot"] = [0.5, 900 / 1024]
        # Standing, crouched (feet planted at y=900), and jump (lifted 80 raw px -> 40 full px).
        _draw_box((1024, 1024), (400, 200, 624, 900)).save(raw / "frames/idle_0.png")
        _draw_box((1024, 1024), (400, 300, 624, 900)).save(raw / "frames/idle_1.png")
        _draw_box((1024, 1024), (400, 120, 624, 820)).save(raw / "frames/idle_2.png")
        manifest["clips"]["idle"] = {
            "fps": 12, "loop": True, "facing": "front", "mirrorable": True, "faceOverlay": "none",
            "frames": ["frames/idle_0.png", "frames/idle_1.png", "frames/idle_2.png"],
        }
        (raw / "raw_manifest.json").write_text(json.dumps(manifest), encoding="utf-8")

        out = self.cwd / "out_full"
        packed = pack_profile(raw, out, "full")
        self.assertEqual((packed["designWidth"], packed["designHeight"]), (512, 512))
        f0, f1, f2 = packed["clips"]["idle"]["frames"]
        foot_y = f0["offset"][1] + f0["rect"][3]
        self.assertEqual(f1["offset"][1] + f1["rect"][3], foot_y)
        self.assertEqual(f2["offset"][1] + f2["rect"][3], foot_y - 40)

        # At native 512x512 (no resampling), low-alpha halo (alpha=3 <= 4) is trimmed strictly.
        raw_halo = self.cwd / "raw_halo"
        halo_m = self._base_raw(raw_halo, size=(512, 512))
        _draw_box((512, 512), (200, 100, 312, 450), halo=(50, 50, 450, 490)).save(raw_halo / "frames/h0.png")
        halo_m["clips"]["idle"] = {
            "fps": 12, "loop": True, "facing": "front", "mirrorable": True, "faceOverlay": "none",
            "frames": ["frames/h0.png"],
        }
        (raw_halo / "raw_manifest.json").write_text(json.dumps(halo_m), encoding="utf-8")
        packed_halo = pack_profile(raw_halo, self.cwd / "out_halo", "full")
        self.assertEqual(packed_halo["clips"]["idle"]["frames"][0]["rect"][2:], [112, 350])

    def test_padding_and_webp_rgba_roundtrip_and_png_format(self):
        raw = self.cwd / "raw_pad"
        manifest = self._base_raw(raw, size=(128, 128))
        manifest["pivot"] = [0.5, 1.0]
        for i in range(4):
            _draw_box((128, 128), (20, 20, 60, 100), color=(30 + i * 40, 120, 220, 255)).save(raw / f"frames/f{i}.png")
        manifest["clips"]["idle"] = {
            "fps": 10, "loop": True, "facing": "front", "mirrorable": True, "faceOverlay": "none",
            "frames": [f"frames/f{i}.png" for i in range(4)],
        }
        (raw / "raw_manifest.json").write_text(json.dumps(manifest), encoding="utf-8")

        out_webp = self.cwd / "out_webp"
        packed = pack_profile(raw, out_webp, "full", padding=4, fmt="webp", lossless=True)
        atlas_info = packed["atlases"]["idle"]
        with Image.open(out_webp / atlas_info["file"]) as decoded:
            decoded.load()
            self.assertEqual(decoded.mode, "RGBA")
            self.assertEqual(decoded.size, (atlas_info["width"], atlas_info["height"]))
            for fr in packed["clips"]["idle"]["frames"]:
                rx, ry, rw, rh = fr["rect"]
                self.assertGreaterEqual(rx, 4)
                self.assertGreaterEqual(ry, 4)
                self.assertGreaterEqual(atlas_info["width"] - (rx + rw), 4)
                self.assertGreaterEqual(atlas_info["height"] - (ry + rh), 4)
                # 4px border around each placed rect has alpha == 0
                self.assertEqual(decoded.getpixel((rx - 1, ry))[3], 0)
                self.assertEqual(decoded.getpixel((rx, ry - 1))[3], 0)
                self.assertEqual(decoded.getpixel((rx + rw, ry))[3], 0)
                self.assertEqual(decoded.getpixel((rx, ry + rh))[3], 0)
                self.assertGreater(decoded.getpixel((rx + 2, ry + 2))[3], 200)

        out_png = self.cwd / "out_png"
        png_manifest = pack_profile(raw, out_png, "full", padding=4, fmt="png")
        self.assertEqual(png_manifest["atlases"]["idle"]["mime"], "image/png")
        self.assertTrue(png_manifest["atlases"]["idle"]["file"].endswith(".png"))

    def test_multipage_spill_and_oversized_frame_error(self):
        raw = self.cwd / "raw_spill"
        manifest = self._base_raw(raw, size=(128, 128))
        manifest["pivot"] = [0.5, 1.0]
        for i in range(6):
            _draw_box((128, 128), (10, 10, 70, 70)).save(raw / f"frames/s{i}.png")
        manifest["clips"]["idle"] = {
            "fps": 8, "loop": True, "facing": "side", "mirrorable": True, "faceOverlay": "none",
            "frames": [f"frames/s{i}.png" for i in range(6)],
        }
        (raw / "raw_manifest.json").write_text(json.dumps(manifest), encoding="utf-8")

        out_spill = self.cwd / "out_spill"
        packed = pack_profile(raw, out_spill, "full", max_atlas_size=128, padding=4)
        self.assertIn("idle-01", packed["atlases"])
        self.assertIn("idle-02", packed["atlases"])
        self.assertEqual(packed["atlases"]["idle-01"]["file"], "idle-01.webp")
        self.assertEqual(packed["atlases"]["idle-02"]["file"], "idle-02.webp")

        # Single 60x60 frame + 2*4px padding = 68 > 64 -> must fail loudly
        with self.assertRaises(ValueError):
            pack_profile(raw, self.cwd / "out_fail", "full", max_atlas_size=64, padding=4)
        exit_code = main(["--input", str(raw), "--output-full", str(self.cwd / "out_cli_fail"), "--max-atlas-size", "64"])
        self.assertNotEqual(exit_code, 0)

    def test_full_vs_lite_filtering_face_patches_and_review_html(self):
        raw = self.cwd / "raw_full_lite"
        manifest = self._base_raw(raw, size=(1024, 1024))
        manifest["face"] = {"front": _make_face_dir(raw, "front")}
        _draw_box((1024, 1024), (300, 100, 700, 900)).save(raw / "frames/body.png")
        for cid in (*CORE_CLIPS, "pet_head", "walk", "nap", "sit_in", "sit_out"):
            overlay = "full" if cid in ("idle", "speaking") else "none"
            frame = {"file": "frames/body.png", "head": {"x": 0.5, "y": 0.25, "scale": 1.0, "rot": 0.0}} if overlay != "none" else "frames/body.png"
            clip = {"fps": 12, "loop": True, "facing": "front", "mirrorable": True, "faceOverlay": overlay, "frames": [frame]}
            if overlay != "none":
                clip["faceView"] = "front"
            manifest["clips"][cid] = clip
        (raw / "raw_manifest.json").write_text(json.dumps(manifest), encoding="utf-8")

        out_full = self.cwd / "dist/full"
        out_lite = self.cwd / "dist/lite"
        review = self.cwd / "dist/review.html"
        rc = main(["--input", str(raw), "--output-full", str(out_full), "--output-lite", str(out_lite), "--review", str(review)])
        self.assertEqual(rc, 0)

        full_m = validate_manifest(json.loads((out_full / "manifest.json").read_text(encoding="utf-8")), out_full)
        lite_m = validate_manifest(json.loads((out_lite / "manifest.json").read_text(encoding="utf-8")), out_lite)
        self.assertEqual((full_m["designWidth"], full_m["designHeight"]), (512, 512))
        self.assertEqual((lite_m["designWidth"], lite_m["designHeight"]), (256, 256))
        self.assertEqual(set(lite_m["clips"].keys()), set(CORE_CLIPS))
        self.assertIn("pet_head", full_m["clips"])
        self.assertIn("sit_in", full_m["clips"])
        self.assertIn("sit_out", full_m["clips"])
        self.assertNotIn("pet_head", lite_m["clips"])
        self.assertNotIn("sit_in", lite_m["clips"])
        self.assertEqual(full_m["face"]["front"]["atlas"], "face-front")
        self.assertEqual(full_m["face"]["front"]["baseSize"], [64, 64])
        self.assertEqual(lite_m["face"]["front"]["baseSize"], [32, 32])
        self.assertIn("neutral", full_m["face"]["front"]["brows"])
        self.assertIsNotNone(full_m["face"]["front"]["bangs"])
        self.assertEqual(len(DESKTOP_CLIPS), 24)

        # Explicit "bangs": null in raw_manifest suppresses disk auto-discovery of bangs.png
        manifest_nobangs = copy.deepcopy(manifest)
        manifest_nobangs["face"]["front"]["bangs"] = None
        (raw / "raw_manifest.json").write_text(json.dumps(manifest_nobangs), encoding="utf-8")
        packed_nobangs = pack_profile(raw, self.cwd / "dist/nobangs", "lite")
        self.assertIsNone(packed_nobangs["face"]["front"]["bangs"])

        html_text = review.read_text(encoding="utf-8")
        self.assertNotIn("http://", html_text.lower())
        self.assertNotIn("https://", html_text.lower())
        for token in ("prof-full", "prof-lite", "clip-select", "play-btn", "prev-btn", "next-btn", "bg-checker", "flip-cb", "pivot-cb", "zones-cb"):
            self.assertIn(token, html_text)

    def test_path_traversal_and_manifest_validation_rejections(self):
        raw = self.cwd / "raw_bad"
        manifest = self._base_raw(raw, size=(64, 64))
        manifest["pivot"] = [0.5, 0.9]
        _draw_box((64, 64), (10, 10, 50, 50)).save(raw / "frames/ok.png")
        manifest["clips"]["idle"] = {
            "fps": 12, "loop": True, "facing": "front", "mirrorable": True, "faceOverlay": "none",
            "frames": ["../outside.png"],
        }
        (raw / "raw_manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        with self.assertRaises(ValueError):
            pack_profile(raw, self.cwd / "out_bad", "full")

        # Valid in-memory manifest mutated across contract invariants
        manifest["clips"]["idle"]["frames"] = ["frames/ok.png"]
        (raw / "raw_manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        out_ok = self.cwd / "out_ok"
        valid = pack_profile(raw, out_ok, "full")

        for bad_file in ("../evil.webp", "sub/idle.webp", "a\\b.webp", "BadUpper.webp"):
            mut = copy.deepcopy(valid)
            mut["atlases"]["idle"]["file"] = bad_file
            with self.assertRaises(ValueError):
                validate_manifest(mut)

        mut_missing = copy.deepcopy(valid)
        mut_missing["atlases"]["idle"]["file"] = "missing.webp"
        with self.assertRaises(ValueError):
            validate_manifest(mut_missing, out_ok)

        mut_lite = copy.deepcopy(valid)
        mut_lite["profile"] = "lite"
        mut_lite["clips"]["walk"] = copy.deepcopy(mut_lite["clips"]["idle"])
        with self.assertRaises(ValueError):
            validate_manifest(mut_lite)

        mut_head = copy.deepcopy(valid)
        mut_head["clips"]["idle"]["faceOverlay"] = "mouth-only"
        mut_head["clips"]["idle"]["faceView"] = "front"
        with self.assertRaises(ValueError):
            validate_manifest(mut_head)

        for mutator in (
            lambda d: d.__setitem__("apiVersion", True),
            lambda d: d.__setitem__("bounds", [100, 0, 100, 64]),
            lambda d: d["hitZones"].__setitem__("head", [0.6, 0.1, 0.4, 0.3]),
            lambda d: d["clips"]["idle"].__setitem__("fps", 90),
        ):
            mut = copy.deepcopy(valid)
            mutator(mut)
            with self.assertRaises(ValueError):
                validate_manifest(mut)


if __name__ == "__main__":
    unittest.main()
