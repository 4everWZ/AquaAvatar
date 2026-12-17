"""Exercise the same planar solver used by the Blender tail studies."""

from math import hypot
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "blender"))
from tail_contact import GroundDrag, look_back, weights  # noqa: E402


class ContactTests(unittest.TestCase):
    def test_force_threshold_and_release(self):
        drag = GroundDrag()
        for _ in range(30):
            self.assertEqual(drag.step((0, 0), 1/30, (2, 1)), (0, 0))
        for _ in range(6):
            x, y = drag.step((0, 0), 1/30, (8, 0))
        self.assertGreater(x, .02)
        self.assertEqual(y, 0)
        self.assertGreater(drag.step((0, 0), 1/240)[0], x)
        for _ in range(30):
            drag.step((0, 0), 1/30)
        self.assertTrue(drag.sticking)
        self.assertEqual(drag.velocity, (0., 0.))
        self.assertLess(abs(drag.offset[0]), x)

    def test_ground_sticks_then_slips_then_holds(self):
        track = list(look_back())
        x = [sample["target"][0]+sample["lag"][0] for sample in track]
        self.assertGreater(track[11]["target"][0], 0)
        self.assertAlmostEqual(x[11], 0)
        self.assertLess(min(row["lag"][0] for row in track), -.020)
        self.assertGreater(max(row["lag"][0] for row in track), .020)
        self.assertGreater(x[31], x[30])
        self.assertTrue(all(row["sticking"] for row in track[-5:]))
        self.assertEqual(len(set(x[-5:])), 1)

    def test_ground_relative_steady_sliding_and_frame_rate(self):
        for rate in (24, 30, 60, 120):
            drag = GroundDrag()
            for _ in range(2*rate):
                dx, dy = drag.step((0., -.3), 1/rate)
            self.assertAlmostEqual(dx, 0.)
            self.assertAlmostEqual(dy, drag.kinetic*drag.mass*9.81/drag.stiffness, places=5)
            self.assertAlmostEqual(drag.velocity[1], -.3, places=5)

    def test_mass_and_friction_have_distinct_effects(self):
        def reach(mass, friction):
            drag = GroundDrag(mass=mass, static=friction, kinetic=friction)
            return hypot(*drag.step((0, 0), .1, (6, 2)))

        self.assertGreater(reach(1., .12), reach(1.5, .12))
        self.assertGreater(reach(1., .12), reach(1., .26))

    def test_bend_does_not_displace_pelvis_or_split_contact(self):
        self.assertEqual(weights(.81), (0., 0.))
        self.assertEqual(weights(.0003), (1., 1.))
        mid, slip = weights(.46)
        self.assertTrue(0 < mid < .25)
        self.assertEqual(slip, 0)

    def test_invalid_step_preserves_state(self):
        drag = GroundDrag()
        pos = drag.step((0., -.3), 1/30)
        for dt in (0, -.3, float("nan")):
            with self.assertRaises(ValueError):
                drag.step((0, 0), dt)
        self.assertEqual(pos, drag.offset)
