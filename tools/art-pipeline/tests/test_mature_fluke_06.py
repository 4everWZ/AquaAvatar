"""Exercise the swept 06 silhouette without the private scene or Blender."""

from collections import Counter
from math import atan2, cos, pi, sin
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "blender"))
from mature_fluke_06 import RING, SECTIONS, SPAN, STEPS, edge, geometry, point  # noqa: E402


class SweptFlukeTests(unittest.TestCase):
    def test_heel_side_turns_back_without_a_shelf(self):
        # The old profile was closest to the shoes at the base of the fan.
        # Test the actual belly including the lifted notch, not the loft table.
        rows = range(5 * STEPS, (len(SECTIONS) - 1) * STEPS + 1)
        path = [point(i / STEPS, pi)[0] for i in rows]
        slopes = []
        for (_, y, z), (_, y2, z2) in zip(path, path[1:]):
            self.assertGreater(y2, y)
            self.assertLess(z2, z)
            slopes.append(atan2(y2-y, z-z2))
        self.assertLess(max(abs(u-v) for u, v in zip(slopes, slopes[1:])), .10)

    def test_projected_shoulder_keeps_sweeping_back(self):
        # The lower half is long enough that even at 45 degrees its leading
        # edge flows away from the heel as the stem broadens into the fan.
        for degrees in (45, 60, 90):
            a = degrees*pi/180
            inner = []
            for i in range(6 * STEPS, 16 * STEPS + 1):
                ring = [point(i/STEPS, j*2*pi/RING)[0] for j in range(RING)]
                inner.append(min(x*cos(a)+y*sin(a) for x, y, _ in ring))
            turns = [v-u for u, v in zip(inner, inner[1:])]
            self.assertTrue(all(d > 0 for d in turns))

    def test_welded_symmetric_fork(self):
        verts, _, weights, faces = geometry()
        edges = Counter()
        for face in faces:
            self.assertEqual(len(face), len(set(face)))
            edges.update(zip(face, face[1:] + face[:1]))
        self.assertTrue(all(n == edges[b, a] == 1 for (a, b), n in edges.items()))
        self.assertEqual(len(verts)-len(edges)//2+len(faces), 2)
        self.assertTrue(all(0 <= b <= 7 and 0 <= w <= 1 for b, w in weights))
        end = len(SECTIONS)-1
        for angle in (0, .4, 1.1, pi/2):
            upper = point(end, angle)[0]
            lower = point(end, pi-angle)[0]
            for u, v in zip(upper, lower):
                self.assertAlmostEqual(u, v)
        self.assertLess(2*SECTIONS[9][2], .12*2*SPAN)
        self.assertTrue(.10 < edge(0)/(2*SPAN) < .13)
        # Weight on the rounded inner margins, not the extreme points.
        contact = min(edge(SPAN*i/100) for i in range(101))
        self.assertLess(contact, .0011)
        self.assertGreater(edge(SPAN)-contact, .012)
        self.assertLess(edge(SPAN), edge(.26))
