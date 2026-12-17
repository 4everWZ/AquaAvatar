import json
from pathlib import Path
import sys
import tempfile
import unittest

from PIL import Image


TOOL = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOL))

import standing_tail as standing  # noqa: E402


class StandingTailTest(unittest.TestCase):
    def setUp(self):
        tmp = TOOL.parents[1] / "tmp"
        tmp.mkdir(exist_ok=True)
        scratch = tempfile.TemporaryDirectory(prefix="standing-tail-", dir=tmp)
        self.addCleanup(scratch.cleanup)
        self.local = Path(scratch.name)
        self.pack = self.local / standing.DEFAULT_OUTPUT
        self.pack.mkdir(parents=True)
        self.marker = self.local / standing.TARGET / "01.reading.json"
        self.output = self.marker.with_name("01.png")
        self.tail = {
            "id": "tail", "file": "tail.png", "rect": [472, 678, 547, 798],
            "path": [[555, 806], [670, 843], [775, 925], [828, 1060], [812, 1248], [776, 1371]],
            "ground": [766, 1468],
        }
        manifest = {
            "format": "aqua-reading-portrait", "apiVersion": 1, "width": 1024, "height": 1536,
            "layers": [self.tail, {"id": "body"}],
        }
        (self.pack / "manifest.json").write_text(json.dumps(manifest), encoding="utf-8")
        self.plate = Image.new("RGBA", (547, 798))
        self.plate.paste("blue", (6, 6, 380, 650))
        self.plate.paste("green", (45, 640, 310, 793))
        self.plate.paste("red", (310, 640, 542, 793))
        self.plate.save(self.pack / "tail.png")

    def test_registration_preserves_lobe_orientation_scale_contact_and_rebuild(self):
        standing.build(self.local)
        self.assertEqual(json.loads(self.marker.read_text()), {
            "format": "aqua-standing-tail", "apiVersion": 1,
        })
        with Image.open(self.output) as png:
            self.assertEqual(png.size, (1664, 2496))
            self.assertEqual(png.getpixel((904, 1329)), (0, 0, 255, 255))
            self.assertEqual(png.getpixel((900, 2405)), (0, 128, 0, 255))
            self.assertEqual(png.getpixel((1630, 2405)), (255, 0, 0, 255))
            tips = png.getchannel("A").crop((0, 2300, 1664, 2496))
            left, _, right, bottom = tips.point(lambda a: 255 if a >= 128 else 0).getbbox()
            self.assertAlmostEqual(right - left, 497 * 1.625, delta=1)
            self.assertAlmostEqual(bottom + 2300, 2410, delta=1)
        self.plate.paste("cyan", (6, 6, 380, 640))
        self.plate.save(self.pack / "tail.png")
        standing.build(self.local)
        with Image.open(self.output) as png:
            self.assertEqual(png.getpixel((904, 1329)), (0, 255, 255, 255))

    def test_unmarked_or_external_assets_are_never_overwritten(self):
        self.output.parent.mkdir(parents=True)
        self.output.write_bytes(b"other pack")
        with self.assertRaisesRegex(ValueError, "unmarked"):
            standing.build(self.local)
        self.marker.write_text('{"apiVersion":2}', encoding="utf-8")
        with self.assertRaisesRegex(ValueError, "marker"):
            standing.build(self.local)
        self.assertEqual(self.output.read_bytes(), b"other pack")

    def test_rejects_lifted_contact_and_shrunken_flukes(self):
        with self.assertRaisesRegex(ValueError, "grounded"):
            standing.register(self.plate, {**self.tail, "ground": [770, 1200]})
        self.plate.paste((0, 0, 0, 0), (380, 0, 547, 798))
        with self.assertRaisesRegex(ValueError, "span"):
            standing.register(self.plate, self.tail)
