"""Small synthetic regressions for the Chibi shader comparison and release contour."""

from pathlib import Path
import sys
import tempfile
import unittest

from PIL import Image

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "blender"))
from q_contour import add_graded_contour  # noqa: E402
from q_light_review import compare_frames  # noqa: E402


class ChibiComparisonTest(unittest.TestCase):
    def test_ink_skips_contact_shadow(self):
        frame = Image.new("RGBA", (24, 24))
        frame.putpixel((8, 8), (4, 50, 140, 255))
        frame.putpixel((18, 18), (35, 50, 90, 62))
        outlined = add_graded_contour(frame)
        self.assertEqual(outlined.getpixel((10, 8)), (18, 26, 64, 230))
        self.assertEqual(outlined.getpixel((18, 18)), frame.getpixel((18, 18)))
        self.assertEqual(outlined.getpixel((18, 19))[3], 0)

    def test_walk_ink_grows_smoothly_across_subpixel_hair_edges(self):
        frame = Image.new("RGBA", (12, 12))
        ring = []
        for alpha in range(62, 256):
            frame.putpixel((5, 5), (8, 45, 164, alpha))
            result = add_graded_contour(frame, motion=True)
            ring.append(result.getpixel((8, 5))[3])
            self.assertEqual(result.getpixel((9, 5))[3], 0)
        self.assertEqual((ring[0], ring[-1]), (0, 230))
        self.assertTrue(all(0 <= b - a <= 2 for a, b in zip(ring, ring[1:])))

    def test_rejects_changed_silhouette_and_empty_light(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp)
            for name, value in (("current", 50), ("painted", 80), ("soft", 90), ("light", 130)):
                (root / name).mkdir()
                frame = Image.new("RGBA", (1024, 1024))
                frame.putpixel((512, 512), (value, value, value, 128))
                frame.save(root / name / "pose.png")
            self.assertEqual(len(compare_frames(root, "pose")), 3)
            frame.putpixel((512, 512), (0, 0, 0, 128))
            frame.save(root / "light/pose.png")
            with self.assertRaisesRegex(ValueError, "Empty light"):
                compare_frames(root, "pose")
            frame.putpixel((512, 512), (90, 90, 90, 64))
            frame.save(root / "soft/pose.png")
            with self.assertRaisesRegex(ValueError, "Alpha coverage"):
                compare_frames(root, "pose")
