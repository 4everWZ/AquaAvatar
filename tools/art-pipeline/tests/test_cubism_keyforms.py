from pathlib import Path
import sys
import unittest
from unittest.mock import patch

with patch.object(sys, "path", [str(Path(__file__).resolve().parents[1]), *sys.path]):
    from cubism_keyforms import operations


VIEWS = list("abcdefg")


def samples(layer):
    ops = operations({"layerId": layer, "target": "mesh:test"}, VIEWS)
    return [(row["key"], row["channels"]["opacity"]) for row in ops if row["op"] == "set"]


class CubismAuthoringTest(unittest.TestCase):
    def test_exactly_one_plate_at_each_pose(self):
        def opacity(view, x):
            data = [(key["ParamAngleX"], v) for key, v in samples(view)]
            return next(v for t, v in reversed(data) if t <= x)

        for x in range(-30, 31, 10):
            active = [v for v in VIEWS if opacity(v, x)]
            self.assertEqual(active, [VIEWS[3 + x // 10]])

    def test_moving_the_iris_never_reopens_a_closed_eye(self):
        for side in "LR":
            for aim in "LR":
                rows = samples("d_gaze" + aim + side)
                self.assertTrue(any(v for _, v in rows))
                for key, value in rows:
                    if key[f"ParamEye{side}Open"] == 0 or abs(key["ParamAngleX"]) > 5:
                        self.assertEqual(value, 0)

    def test_invalid_view_sets_and_unscoped_gaze_are_rejected(self):
        with self.assertRaises(ValueError):
            samples("d_gazeL")
        with self.assertRaises(ValueError):
            operations({"layerId": "a", "target": "mesh:test"}, VIEWS[:-1])
