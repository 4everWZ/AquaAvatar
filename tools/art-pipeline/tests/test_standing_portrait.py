import json
from pathlib import Path
import sys
import tempfile
import unittest

from PIL import Image, ImageChops, ImageDraw

TOOL = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOL))

import standing_portrait as standing  # noqa: E402


class FrontViewTest(unittest.TestCase):
    def setUp(self):
        tmp = TOOL.parents[1] / "tmp"
        tmp.mkdir(exist_ok=True)
        scratch = tempfile.TemporaryDirectory(dir=tmp)
        self.addCleanup(scratch.cleanup)
        self.root = Path(scratch.name)
        self.work = self.root / standing.WORK
        self.work.mkdir(parents=True)
        self.sheet = Image.new("RGB", (1536, 1024), "white")
        self.actor = Image.new("L", self.sheet.size)
        self.tail = Image.new("L", self.sheet.size)
        for image, color in ((self.actor, 255), (self.tail, 255), (self.sheet, "#162878")):
            draw = ImageDraw.Draw(image)
            draw.polygon([(236, 651), (272, 651), (292, 828), (401, 897),
                          (191, 897), (264, 825)], fill=color)
        for image, color in ((self.actor, 255), (self.sheet, "pink")):
            draw = ImageDraw.Draw(image)
            draw.rectangle((55, 80, 335, 650), fill=color)
            draw.rectangle((170, 600, 225, 923), fill=color)
        ImageDraw.Draw(self.tail).rectangle((170, 600, 225, 923), fill=0)
        self.actor.save(self.work / "actor.png")
        self.tail.save(self.work / "tail.png")
        path = self.root / standing.MODEL
        path.parent.mkdir(parents=True)
        self.sheet.save(path)
        for name in ("blink", "calm", "half", "talk"):
            Image.new("RGB", (1024, 1024), "navy").save(self.work / f"{name}.png")

    def test_original_at_calf_flukes_and_heels_with_no_seam(self):
        standing.build(self.root)
        target = self.root / standing.TARGET
        self.assertEqual(json.loads((target / "01.reading.json").read_text()), {
            "format": "aqua-standing-portrait", "apiVersion": 1,
        })
        with Image.open(target / "01.png") as tail, Image.open(target / "03.png") as figure:
            self.assertLessEqual(figure.getchannel("A").getbbox()[2], 1136)
            self.assertEqual(tail.getpixel((667, 2264))[3], 0)  # occluded by the shoe
            self.assertEqual(tail.getpixel((1075, 2259)), (22, 40, 120, 255))
            original = standing._plate(self.sheet, self.actor)
            rest = Image.alpha_composite(tail, figure)
            delta = ImageChops.difference(original, rest).crop((0, 1480, *rest.size))
            self.assertEqual(delta.getextrema(), ((0, 0),) * 4)
        for index in (2, 4, 5, 6):
            with Image.open(target / f"{index:02}.png") as src:
                x, y, right, bottom = src.getchannel("A").getbbox()
                self.assertTrue(464 <= x < right <= 800 and 224 <= y < bottom <= 472)

    def test_rejects_shifted_tail_and_legacy_pack(self):
        ImageChops.offset(self.tail, 10, 50).save(self.work / "tail.png")
        with self.assertRaisesRegex(ValueError, "tail"):
            standing.layers(self.root)
        target = self.root / standing.TARGET
        target.mkdir(parents=True)
        (target / "01.reading.json").write_text("{}", encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "overwrite"):
            standing.build(self.root)
