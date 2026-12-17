"""Geometry checks for the synthetic loft, independent of the local Blender asset."""

from collections import Counter
import math
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "blender"))
from mature_caudal import geometry, point, SECTIONS, STEPS  # noqa: E402


class MatureCaudalTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.points, cls.colors, cls.weights, cls.faces = geometry()

    def test_closed_oriented_surface(self):
        # A split or flipped seam cannot have exactly one edge in each direction.
        edges = Counter()
        for face in self.faces:
            self.assertEqual(len(face), len(set(face)))
            edges.update(zip(face, face[1:] + face[:1]))
        self.assertEqual(set(edges.values()), {1})
        self.assertTrue(all((b, a) in edges for a, b in edges))
        self.assertEqual(len(self.points) - len(edges) // 2 + len(self.faces), 2)

    def test_finite_and_normalizable(self):
        self.assertEqual(len(self.points), len(self.colors))
        self.assertEqual(len(self.points), len(self.weights))
        self.assertTrue(all(math.isfinite(v) for point in self.points for v in point))
        self.assertTrue(all(0 <= v <= 1 for color in self.colors for v in color))
        self.assertTrue(all(0 <= bone <= 7 and 0 <= w <= 1 for bone, w in self.weights))

    def test_leg_clearance_does_not_shrink_the_leaves(self):
        # Regression on this draft only. The general art spec has no fixed width.
        spans = [point(i / STEPS, math.pi/2)[0][0] for i in range(5*STEPS, 9*STEPS+1)]
        self.assertTrue(all(a > b for a, b in zip(spans, spans[1:])))
        self.assertLessEqual(2 * spans[STEPS], .130)
        self.assertLessEqual(2 * spans[-1], .072)
        self.assertGreater(max(x for x, y, z in self.points), .28)
        self.assertLess(min(x for x, y, z in self.points), -.28)

    def test_ventral_side_and_centre_notch(self):
        end = len(SECTIONS) - 1
        for i in range(12 * STEPS, end * STEPS):
            for a in (0, .4, .8):
                dorsal = point(i / STEPS, a)[0]
                ventral = point(i / STEPS, math.pi - a)[0]
                self.assertGreater(dorsal[2], ventral[2])
        centre = point(end, 0)[0]
        for a in (-.58, .58):
            leaf = point(end, a)[0]
            self.assertGreater(leaf[1], centre[1])
            self.assertLess(leaf[2], centre[2])
