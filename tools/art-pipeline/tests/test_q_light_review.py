"""Small synthetic regressions for the Chibi shader comparison and release contour."""

from pathlib import Path
import sys
import tempfile
import unittest

from PIL import Image, ImageDraw

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "blender"))
from check_q_flicker import measure  # noqa: E402
from q_contour import add_graded_contour, finish_sprite  # noqa: E402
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

    def test_ink_grows_smoothly_across_subpixel_hair_edges(self):
        frame = Image.new("RGBA", (12, 12))
        ring = []
        for alpha in range(62, 256):
            frame.putpixel((5, 5), (8, 45, 164, alpha))
            result = add_graded_contour(frame, motion=True)
            ring.append(result.getpixel((8, 5))[3])
            self.assertEqual(result.getpixel((9, 5))[3], 0)
        self.assertEqual((ring[0], ring[-1]), (0, 230))
        self.assertTrue(all(0 <= b - a <= 2 for a, b in zip(ring, ring[1:])))

    def test_production_sprite_keeps_alpha_shadow_and_one_pixel_ink(self):
        frame = Image.new("RGBA", (1536, 1536))
        draw = ImageDraw.Draw(frame)
        draw.rectangle((300, 300, 599, 599), (4, 50, 140, 255))
        draw.rectangle((900, 300, 1199, 599), (35, 50, 90, 62))
        sprite = finish_sprite(frame)
        self.assertEqual(sprite.size, (512, 512))
        alpha = sprite.getchannel("A")
        self.assertEqual(alpha.getpixel((100, 120)), 255)
        self.assertGreater(alpha.getpixel((99, 120)), 190)
        self.assertLess(alpha.getpixel((98, 120)), 26)
        self.assertEqual(alpha.getpixel((350, 120)), 62)
        self.assertLess(alpha.getpixel((299, 120)), 10)
        self.assertEqual(alpha.getpixel((250, 120)), 0)

    def test_isolated_flash_comparison_masks_motion_and_transparency_in_both_takes(self):
        base = Image.new("RGBA", (20, 20), (60, 60, 60, 255))
        noisy, steady, moved = (base.copy() for _ in range(3))
        for x in (3, 8, 13):
            noisy.putpixel((x, 6), (68, 68, 68, 255))
        # Ignore two apparent flashes if the other take has motion or transparency there.
        moved.putpixel((8, 7), (70, 70, 70, 255))
        steady.putpixel((13, 6), (60, 60, 60, 0))
        stats = measure(((base, noisy, base), (base, steady, moved)))
        self.assertEqual((stats["old"], stats["new"]), (1, 0))
        self.assertEqual((stats["old2"], stats["new2"]), (64, 0))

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
