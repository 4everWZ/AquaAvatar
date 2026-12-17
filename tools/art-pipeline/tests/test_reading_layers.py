import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

from PIL import Image, ImageChops


TOOL = Path(__file__).resolve().parents[1]
ROOT = TOOL.parents[1]
sys.path.insert(0, str(TOOL))

import reading_layers as layers  # noqa: E402


class ReadingLayersTest(unittest.TestCase):
    def setUp(self):
        tmp = ROOT / "tmp"
        tmp.mkdir(exist_ok=True)
        scratch = tempfile.TemporaryDirectory(prefix="reading-layers-", dir=tmp)
        self.addCleanup(scratch.cleanup)
        self.local = Path(scratch.name)
        (self.local / "reading").mkdir()
        self.recipe = {
            "master": "pose.png",
            "anchor": [64, 130],
            "height": 192,
            "layers": [
                {"id": "tail", "source": "tail.png", "path": [[70, 85], [98, 104], [108, 114]],
                 "ground": [110, 131]},
                {"id": "body", "source": "body.png"},
                {
                    "id": "eyes_closed", "source": "eye.png", "crop": [4, 0, 20, 8],
                    "target": [43, 28, 40, 16],
                    "keep": [[[46, 30], [81, 30], [81, 41], [46, 41]]],
                },
            ],
        }
        tail = Image.new("RGBA", (128, 192))
        tail.paste((12, 80, 190, 255), (66, 75, 115, 132))
        tail.putpixel((0, 0), (255, 0, 0, 1))
        tail.save(self.local / "tail.png")
        body = Image.new("RGBA", tail.size)
        body.paste((210, 170, 140, 255), (35, 16, 90, 173))
        body.paste((18, 100, 130, 255), (42, 80, 80, 103))
        body.save(self.local / "body.png")
        Image.alpha_composite(tail, body).save(self.local / "pose.png")
        Image.new("RGBA", (28, 8), (65, 45, 90, 255)).save(self.local / "eye.png")

    def build(self):
        (self.local / "reading/recipe.json").write_text(json.dumps(self.recipe), encoding="utf-8")
        return layers.build(self.local)

    def test_registered_composite_matches_master_and_blink_leaves_book_untouched(self):
        report = self.build()
        self.assertEqual(report["support"]["iou"], 1)
        self.assertEqual(report["colors"]["rgb_mean_absolute_channel_difference"], 0)
        pack = self.local / layers.DEFAULT_OUTPUT
        manifest = json.loads((pack / "manifest.json").read_text(encoding="utf-8"))
        self.assertEqual(manifest["anchor"], [64, 130])
        self.assertEqual(manifest["layers"][0]["rect"], [62, 71, 57, 65])
        self.assertEqual(manifest["layers"][0]["ground"], [110, 131])
        self.assertNotIn("source", json.dumps(manifest))
        subprocess.run([
            "node", "--input-type=module", "-e",
            "import { validateReadingManifest } from './plugins/reading-portrait/index.mjs';"
            "import { readFileSync } from 'node:fs';"
            "validateReadingManifest(JSON.parse(readFileSync(process.argv[1], 'utf8')));",
            str(pack / "manifest.json"),
        ], check=True, cwd=ROOT)
        for item in manifest["layers"]:
            with Image.open(pack / item["file"]) as img:
                self.assertEqual(img.mode, "RGBA")
                self.assertEqual(img.size, tuple(item["rect"][2:]))
        review = self.local / "reading/review"
        with Image.open(review / "rest.png") as rest, Image.open(review / "blink.png") as blink:
            with Image.open(self.local / layers.PORTRAIT) as portrait:
                self.assertEqual(portrait.mode, "RGBA")
                self.assertEqual(portrait.size, (128, 192))
                self.assertEqual(portrait.getpixel((0, 0)), (0, 0, 0, 0))
                self.assertEqual(portrait.getpixel((103, 120)), (12, 80, 190, 255))
            changed = ImageChops.difference(rest.convert("RGB"), blink.convert("RGB")).getbbox()
            self.assertIsNotNone(changed)
            self.assertLess(changed[3], 45)
            self.assertEqual(blink.getpixel((48, 89)), (18, 100, 130, 255))
            self.assertEqual(rest.getpixel((76, 120)), (210, 170, 140, 255))
            self.assertEqual(rest.getpixel((103, 120)), (12, 80, 190, 255))

    def make_scene(self):
        with Image.open(self.local / "pose.png") as actor:
            room = Image.new("RGB", (240, 200), "beige")
            room.save(self.local / "room.png")
            room.paste(actor, (45, 5), actor)
            room.putpixel((5, 5), (73, 19, 28))
            room.save(self.local / "scene.png")
            matte = Image.new("L", room.size)
            matte.paste(actor.getchannel("A"), (45, 5))
            matte.putpixel((45, 5), 0)
            matte.save(self.local / "mask.png")
            matte.paste(0, (0, 0, 135, 200))
            matte.save(self.local / "fin.png")
        del self.recipe["height"]
        self.recipe.update(master="scene.png", scene={"crop": [45, 5, 128, 192],
                           "actor": "mask.png", "room": "room.png"})
        self.recipe["layers"][0].pop("source")
        self.recipe["layers"][0]["matte"] = "fin.png"
        self.recipe["layers"][1].pop("source")

    def test_registered_scene_preserves_visible_pixels_and_separates_the_room(self):
        self.make_scene()
        report = self.build()
        self.assertEqual(report["scene"]["rgb_mean_absolute_channel_difference"], 0)
        self.assertEqual(report["support"]["iou"], 1)
        output = self.local / layers.DEFAULT_OUTPUT
        manifest = json.loads((output / "manifest.json").read_text())
        self.assertEqual(manifest["scene"], {"width": 240, "height": 200, "origin": [45, 5]})
        self.assertEqual(manifest["layers"][0]["rect"][0], 86)
        with Image.open(output / "room.png") as background:
            self.assertEqual(background.getpixel((5, 5)), (73, 19, 28))
            self.assertEqual(background.getpixel((100, 80)), (245, 245, 220))
        with Image.open(self.local / layers.PORTRAIT) as portrait:
            self.assertEqual(portrait.getpixel((0, 0))[3], 0)
            self.assertEqual(portrait.getpixel((100, 100)), (12, 80, 190, 255))

    def test_reject_clipped_or_misregistered_scene(self):
        self.make_scene()
        for change in ({"crop": [45, 5, 95, 192]}, {"actor": "eye.png"}, {"room": "pose.png"},
                       {"room": "../outside.png"}):
            with self.subTest(change=change), self.assertRaises(ValueError):
                layers.assemble(self.local, {**self.recipe, "scene": {**self.recipe["scene"], **change}})

    def test_soft_outline_belongs_to_the_moving_tail_only(self):
        self.make_scene()
        for name in ("fin.png", "mask.png"):
            with Image.open(self.local / name) as mask:
                mask.putpixel((159, 136), 65)
                mask.save(self.local / name)
        manifest, images, _ = layers.assemble(self.local, self.recipe)
        tail = manifest["layers"][0]
        x, y = tail["rect"][:2]
        self.assertEqual(images["tail"].getpixel((114 - x, 131 - y))[3], 65)
        self.assertEqual(layers.composite(manifest, images).getpixel((114, 131))[3], 65)

    def test_rejects_invalid_plates_before_replacing_working_output(self):
        self.build()
        manifest = self.local / layers.DEFAULT_OUTPUT / "manifest.json"
        before = manifest.read_bytes()
        for field, value in (("source", "../raw.png"), ("source", "C:/unrelated.png"),
                             ("path", [[10, 2], [10, 2]]), ("path", [[1, 5], [128, 90]]),
                             ("ground", [110, 113]), ("crop", [0, 0, 129, 192]),
                             ("id", "body"), ("id", "../tail")):
            with self.subTest(field=field, value=value):
                layer = self.recipe["layers"][0]
                old = dict(layer)
                layer[field] = value
                with self.assertRaises(ValueError):
                    self.build()
                self.assertEqual(before, manifest.read_bytes())
                self.recipe["layers"][0] = old
        self.recipe["layers"][0]["source"] = f"{layers.DEFAULT_OUTPUT}/tail.png"
        with self.assertRaisesRegex(ValueError, "distinct"):
            self.build()

    def test_rejects_opaque_backdrops_and_giant_face_patches(self):
        Image.new("RGB", (128, 192), "white").save(self.local / "flat.png")
        self.recipe["master"] = "flat.png"
        with self.assertRaisesRegex(ValueError, "transparency"):
            self.build()
        self.recipe["master"] = "pose.png"
        self.recipe["layers"][1]["source"] = "flat.png"
        with self.assertRaisesRegex(ValueError, "transparency"):
            self.build()
        self.recipe["layers"][1]["source"] = "body.png"
        self.recipe["layers"][-1] = {"id": "eyes_up", "source": "flat.png"}
        with self.assertRaisesRegex(ValueError, "facial patch"):
            self.build()
