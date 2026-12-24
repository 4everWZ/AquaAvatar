import unittest
import numpy as np
from tapir_observations import qualify_track


class TrackerQualification(unittest.TestCase):
    def setUp(self):
        self.ids = [0, 2, 4, 6]
        self.anchors = [{"frame": i, "xy": [5 + i, 5]} for i in (0, 2, 4)]
        self.xy = np.asarray([[5 + i, 5] for i in self.ids], dtype=float)
        self.conf = np.ones(4)

    def test_independent_checks_and_skipped_frames(self):
        rows, candidates, report = qualify_track(self.anchors, self.ids, self.xy, self.conf, 100, 100, 8)
        self.assertTrue(report["eligibleFor2DReview"])
        self.assertEqual(len(report["manualChecks"]), 2)
        self.assertIsNone(rows[1])
        self.assertEqual(rows[6]["xy"], [11., 5.])
        rows, _, report = qualify_track(self.anchors[:2], self.ids, self.xy, self.conf, 100, 100, 8)
        self.assertFalse(report["eligibleFor2DReview"])
        self.assertTrue(all(r is None for r in rows))

    def test_confident_drift_and_occlusion_fail(self):
        wrong = self.xy.copy(); wrong[2, 0] += 6
        rows, candidates, report = qualify_track(self.anchors, self.ids, wrong, self.conf, 100, 100, 8)
        self.assertFalse(report["eligibleFor2DReview"])
        self.assertTrue(all(r is None for r in rows))
        self.assertIsNotNone(candidates[4]["xy"])
        known_missing = self.anchors + [{"frame": 6, "xy": None, "visibility": "occluded"}]
        rows, _, report = qualify_track(known_missing, self.ids, self.xy, self.conf, 100, 100, 8)
        self.assertFalse(report["eligibleFor2DReview"])
        self.assertEqual(report["knownOcclusionConflicts"], [6])
        self.conf[-1] = .3
        rows, _, report = qualify_track(known_missing, self.ids, self.xy, self.conf, 100, 100, 8)
        self.assertTrue(report["eligibleFor2DReview"])
        self.assertIsNone(rows[6])

if __name__ == '__main__':
    unittest.main()
