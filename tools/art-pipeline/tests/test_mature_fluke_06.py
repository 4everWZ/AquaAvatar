"""Exercise the grounded 07 silhouette without the private scene or Blender."""

from collections import Counter
from math import cos, pi, sin
from pathlib import Path
import sys
import unittest

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "blender"))
from mature_fluke_06 import RING, SECTIONS, SPAN, STEPS, edge, geometry, point  # noqa: E402


class SweptFlukeTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.vertices, _, cls.weights, cls.faces = geometry()

    def test_weight_bearing_root_and_vertical_drop(self):
        # Match the fullness at the apron opening. The former stalk was
        # only 112 mm deep here, yet it ran too far behind the ankles.
        for i in range(2*STEPS, 6*STEPS):
            ring = self.vertices[i*RING:(i+1)*RING]
            width = max(x for x, _, _ in ring)-min(x for x, _, _ in ring)
            depth = max(y for _, y, _ in ring)-min(y for _, y, _ in ring)
            self.assertGreater(depth, .16)
            self.assertGreater(depth/width, .8)
        center = [(point(i/STEPS, 0)[0][1]+point(i/STEPS, pi)[0][1])/2
                  for i in range(5*STEPS, 12*STEPS)]
        self.assertLess(max(center)-min(center), .035)
        self.assertGreater(max(y for _, y, _ in self.vertices)-max(center), .25)

    def test_ankle_turn_and_oblique_views(self):
        # The heel-facing outline must turn away from the shoe at the
        # ankle. The tips sweep farther back than the base of the fork.
        path = [point(i/STEPS, pi)[0][1] for i in range(5*STEPS, (len(SECTIONS)-1)*STEPS+1)]
        self.assertTrue(all(b > a for a, b in zip(path, path[1:])))
        tip = point(len(SECTIONS)-1, pi/2)[0]
        self.assertGreater(tip[1]-path[-1], .12)
        for degrees in (0, 45, 90, 135, 180):
            a = degrees*pi/180
            projection = [x*cos(a)+y*sin(a) for x, y, z in self.vertices if z < .15]
            self.assertGreater(max(projection)-min(projection), .30)
            if degrees in (45, 90, 135):
                # Neither lobe hooks back in front of the heel.
                self.assertGreater(min(projection), .08)

    def test_both_pads_and_tips_rest_on_the_floor(self):
        self.assertGreaterEqual(min(z for _, _, z in self.vertices), 0)
        for sign in (-1, 1):
            tip = point(len(SECTIONS)-1, sign*pi/2)[0]
            self.assertLessEqual(tip[2], .0003)
            area = 0.
            ys = []
            for face in self.faces:
                pad = [self.vertices[i] for i in face]
                if any(z > .0003 or sign*x <= 0 for x, _, z in pad):
                    continue
                ys.extend(y for _, y, _ in pad)
                area += .5*abs(sum(x*v-u*y for (x, y, _), (u, v, _) in zip(pad, pad[1:]+pad[:1])))
            # Count only complete faces. A low trailing edge alone has no area.
            self.assertGreater(area, .005)
            self.assertGreater(max(ys)-min(ys), .09)

    def test_welded_symmetric_fork(self):
        verts, weights, faces = self.vertices, self.weights, self.faces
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
        self.assertLess(SECTIONS[9][2], .18*SPAN)
        self.assertTrue(.10 < edge(0)/(2*SPAN) < .13)
        self.assertGreater(edge(.246), edge(SPAN))
