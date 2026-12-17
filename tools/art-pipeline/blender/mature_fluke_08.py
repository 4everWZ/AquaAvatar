"""Standing 08 profiles. Keep the pelvic fit and compare the caudal fan at constant span."""
from math import cos, exp, sin, sqrt

import mature_fluke_06 as loft
from mature_caudal import smooth, bind_skin

# y (backwards), z, half span, half depth, bone coordinate, in metres
RINGS = loft.SECTIONS[:5] + (
    (.262, .565, .092, .119, 3.3),
    (.307, .474, .077, .108, 3.9),
    (.365, .395, .059, .089, 4.35),
    (.430, .316, .046, .068, 4.8),
    (.476, .253, .038, .052, 5.2),
    (.502, .207, .035, .043, 5.6),
    (.514, .178, .039, .040, 5.9),
    (.522, .159, .055, .038, 6.2),
    (.531, .145, .088, .037, 6.5),
    (.542, .131, .141, .035, 6.8),
    (.553, .113, .195, .030, 7.0),
    (.565, .095, .236, .024, 7.0),
    (.579, .074, .266, .017, 7.0),
    (.593, .053, .287, .010, 7.0),
    (.606, .036, .302, .005, 7.0),
    (.618, .022, .310, .002, 7.0),
    (.628, .010, .314, .000, 7.0),
    (.637, .000, .316, .000, 7.0),
)

FORMS = {"arc": (.052, .022, .32), "fan": (-.050, .048, .61), "taper": (.070, -.003, .26)}


class Profile:
    def __init__(self, form):
        self.sweep, self.offset, self.twist = FORMS[form]

    def orient(self, x, y, t):
        yaw = self.twist * smooth(t, 7, 14)
        return x*cos(yaw), y - x*sin(yaw)

    def section(self, t):
        y, z, x, d, bone = loft.section(t, RINGS)
        return y + self.offset*smooth(t, 5, 13), z, x, d, bone

    @staticmethod
    def edge(a):
        notch = .049*exp(-(sqrt(a*a+.000025)-.005)/.038)*(1-smooth(a, .042, .115))
        arch = .023*smooth(a, .139, .258) - .012*smooth(a, .258, loft.SPAN)
        return .00015 + notch + arch

    def point(self, t, angle, row):
        cy, z, radius, dy, bone = row
        s, c = sin(angle), cos(angle)
        x = radius*s
        a = abs(x)
        y = cy + dy*c + self.sweep*(a/loft.SPAN)**2 * smooth(t, 10, 16)
        z *= 1 + .21*smooth(t, 12, 18)*max(c, 0)*smooth(a, 0, .114)
        z *= 1 - smooth(t, 13, 18)*smooth(-c, 0, .47)
        z += self.edge(a)*smooth(t, 11, 17)
        x, y = self.orient(x, y, t)
        return (x, y, z), bone

    def pigment(self, t, angle, x, z):
        a = abs(x) / cos(self.twist*smooth(t, 7, 14))
        color = loft.pigment(t, angle, a, z, self.edge)
        ridge = .64*exp(-(a/.0065)**2)*smooth(t, 11, 17)*(1-smooth(t, 19, 22))
        return tuple(v*(1-ridge)+c*ridge for v, c in zip(color, (.52, .72, 1.)))

    def geometry(self):
        return loft.geometry(self.point, self.section, self.pigment)

    def fit_skeleton(self, rig, chain, leaves):
        def anchors(sign):
            return ((*self.orient(.033*sign, self.section(15)[0], 15), .09),
                    (*self.orient(.25*sign, self.section(19)[0]+.6*self.sweep, 19), .05))
        loft.fit_skeleton(rig, chain, leaves, self.section, anchors)

    def build(self, tail, chain, leaves):
        data = self.geometry()
        mesh = bind_skin(tail, chain, leaves, data)
        loft.feathering(mesh, data[0], self.edge)
        mesh.name = "08 | Caudal silhouette"
        mesh.materials[0].pass_index = 4
