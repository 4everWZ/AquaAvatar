"""Synthetic support trajectories for the perspective study."""

from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "blender"))
from q_tail_review import projection_drift  # noqa: E402


class PerspectiveStudyTest(unittest.TestCase):
    def test_one_stance_crosses_the_loop_and_the_other_has_vertical_slip(self):
        # The repeated pose is displaced by the whole 12px travel.
        contacts = [
            {"R": (31, 56)},
            {"R": (31, 56), "L": (12, 55)},
            {"L": (13, 59)},
            {"R": (19, 56), "L": (12, 60)},
            {"R": (19, 56)},
        ]
        drift = projection_drift([{"projected_foot": c} for c in contacts])
        self.assertEqual(drift, {"L": (1, 5), "R": (0, 0)})
