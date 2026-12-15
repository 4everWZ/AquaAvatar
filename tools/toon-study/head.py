"""Curved face patches, tapered hair sections and head ornaments for the study."""
from math import cos, pi, sin, sqrt, tau

import bpy

from shapes import ball, bridge, line, loft, mesh, tube

SKIN, INK = 'FFD3C1', '201A40'
WHITE, RUFFLE = 'FFF9FF', 'DCD6FA'
BLUE, NAVY = '3057C0', '1B317E'
# (z, y, half width, depth)
FACE = [
    (6.15, -.247, .025, .035), (6.20, -.151, .14, .202),
    (6.28, -.083, .24, .306), (6.37, -.034, .322, .382),
    (6.46, -.016, .367, .405), (6.56, -.005, .399, .41),
    (6.72, .008, .414, .425), (6.86, .017, .385, .4),
    (7.03, .042, .29, .31), (7.15, .06, .12, .13),
]


def on_face(x, z, inset=0):
    for (low, *a), (high, *b) in zip(FACE, FACE[1:]):
        if low <= z <= high:
            y, width, depth = [u + (v - u) * (z - low) / (high - low) for u, v in zip(a, b)]
            return x, y - depth * sqrt(max(0, 1 - (x / width) ** 2)) - inset, z
    raise ValueError(z)


def eye(side):
    def point(u, v, layer):
        return on_face(side * (.178 + u * .119), 6.526 + v * .092 + .002 * u, layer)
    def lid(u, upper):
        return (.91 if upper else -.7) * max(0, 1 - u ** 2) ** .66
    xs = [i / 20 for i in range(-20, 21)]
    rows = [[point(u, lid(u, top), .005) for top in [False, True]] for u in xs]
    mesh('Sclera', sum(rows, []), [(i, i+2, i+3, i+1) for i in range(0, 80, 2)], 'FFFAFF')
    for j, (scale, center, color) in enumerate([
        (.97, .045, INK), (.85, .015, '3365C7'), (.64, -.115, '4BABFD'),
        (.48, .14, '112566'), (.29, .21, INK),
    ]):
        pts = [point(-.05, center, .009 + .002 * j)]
        pts += [point(-.05 + .54 * scale * cos(tau*i/36), center + .83 * scale * sin(tau*i/36),
                      .009 + .002 * j) for i in range(36)]
        mesh('Iris', pts, [(0, i + 1, (i+1) % 36 + 1) for i in range(36)], color)
    for x, y, r in [(-side*.26, .42, .016), (side*.22, -.29, .008), (.02, -.55, .006)]:
        ball('Catchlight', point(x, y, .021), (r, .006, r), WHITE)
    tube('Lashes', [point(u, lid(u, True), .018) for u in xs] + [point(1.17, .51, .02)],
         [.003 + .013 * (1 - (.68 - u) ** 2 / 3) for u in xs] + [.001], INK)
    line('Lower lash', [point(u, lid(u, False), .012) for u in xs[24:]], .004, '863C51')
    tube('Brow', [point(u, 1.44 + .23 * (1 - u*u), .01) for u in xs],
         [.002 + .008 * (1 - u*u) for u in xs], '604061')
    for i in range(4):
        u = .48 + .15 * i
        line('Blush', [point(u, -1.27, .008), point(u + .07, -1.04, .008)], .005, 'F58C8D')


def arc(points, count=6):
    # Catmull-Rom interpolation for clump centre, elliptical width and thickness.
    path = [points[0], *points, points[-1]]
    result = []
    for i in range(len(points) - 1):
        for j in range(count):
            t = j / count
            result.append(tuple(.5 * (2*b + (c-a)*t + (2*a-5*b+4*c-d)*t*t +
                                      (3*b-3*c+d-a)*t**3)
                                for a,b,c,d in zip(*path[i:i+4])))
    return [*result, points[-1]]


def shade(band, z, depth, x, long):
    # Keep colour changes gradual along each lock, with a narrow crown highlight.
    hue = [
        ('1A3086', '263D92', '2C4EB0', '4566CD'),
        ('285AC2', '3981EE', '45A2FE', '79CDFF'),
    ]
    a, b = [bytes.fromhex(row[band]) for row in hue]
    t = max(0, min(1, (6.16 - z + x*.23 - depth*.37) / 1.64)) if long else 0
    t = round(t * 28) / 28
    return bytes(round(p + (q-p)*t) for p,q in zip(a,b)).hex()


def lock(side, knots, long=False, tint=0):
    verts, colors = [], []
    path = arc(knots)
    n = 18
    for j, (x,y,z,w,d) in enumerate(path):
        for i in range(n):
            a = i * tau / n
            verts.append((side*x + max(.002, w)*cos(a), y + max(.002, d)*sin(a), z))
            if j:
                depth = abs(cos(a + pi/n))
                band = 0 if depth > .94 else 1 if depth > .73 else 2
                if 6.92 < z + .12*x*x < 6.999 and depth < .68:
                    band += 1
                colors.append(shade(max(0, min(3, band + tint)), z, depth, x, long))
    # Sections go from crown to tip.
    mesh('Lock', verts, [tuple(reversed(f)) for f in bridge(len(path), n)], colors + [NAVY, BLUE])


def hair():
    ball('Crown', (0, .083, 6.76), (.486, .483, .506), NAVY)
    ball('Nape', (0, .223, 6.36), (.474, .391, .655), NAVY)
    for side in (-1, 1):
        for i in range(7):
            f = i / 6
            wave = sin(2.6*i + .6*side)
            end = 4.58 + .20 * cos(i*1.81 + side*.47) - .22*f
            y = .60 - .46*f*f
            lock(side, [(.04*f, .06, 7.26, .03, .032),
                        (.31*f, .43 - .27*f*f, 7.08, .135, .11),
                        (.43*f, .54 - .35*f*f, 6.67, .147, .15),
                        (.46*f, y-.083, 6.15, .178, .139),
                        (.57*f + .07*wave, y+.006, 5.84, .182, .133),
                        (.78*f + .12*cos(i), y+.084, 5.57, .152, .122),
                        (.89*f - .128*wave, y+.029, 5.26, .16, .111),
                        (.86*f + .142*cos(i*2), y+.087, end+.422, .126, .108),
                        (.66*f + .141*wave, y+.055, end+.19, .081, .083),
                        (.75*f + .16*wave, y-.001, end+.036, .043, .048),
                        (.86*f + .133*wave, y-.053, end+.108, .002, .002)], True, -int(i%3==1))
        for i in range(3):
            y = .158 + i*.162
            hs = .126*sin(i*8+side*.5)
            lock(side, [(.39, .14, 6.53, .082, .092), (.509, .17, 6.18, .079, .083),
                        (.63+hs, y, 5.85, .081, .075), (.763, y+.04, 5.62+hs, .085, .066),
                        (1.012-hs, y+.044, 5.32, .063, .051), (1.072-hs,y,5.03,.071,.063),
                        (1.019-hs, y-.075, 4.883+hs, .077, .063), (.888-hs,y-.14,4.747+hs,.055,.047),
                        (.959-hs, y-.16, 4.615+hs, .047, .026), (1.068-hs,y-.192,4.703+hs,.002,.002)], True)
        lock(side, [(.16, .2, 6.88, .1, .111), (.4, .004, 6.54, .13, .11),
                    (.401, -.087, 6.18, .124, .098), (.333, -.224, 5.92, .097, .08),
                    (.424, -.365, 5.7, .086, .057), (.532, -.39, 5.61, .043, .03),
                    (.533, -.411, 5.47, .003, .005)], True, 1)
        lock(side, [(.04, -.084, 7.24, .047, .047), (.208, -.264, 7.098, .16, .088),
                    (.321, -.309, 6.858, .151, .094), (.401, -.211, 6.55, .098, .080),
                    (.355, -.246, 6.422, .072, .064), (.225, -.357, 6.336, .002, .002)])
        lock(side, [(.021, -.04, 7.238, .02, .056), (.251, -.131, 7.119, .1, .107),
                    (.376, -.179, 6.913, .102, .145), (.448, -.152, 6.61, .073, .111),
                    (.472, -.166, 6.431, .037, .069), (.531, -.18, 6.466, .001, .002)], False, -1)
    lock(1, [(-.035, -.019, 7.247, .021, .033), (-.063, -.298, 7.146, .157, .066),
             (-.064, -.441, 6.951, .196, .058), (-.042, -.476, 6.735, .142, .061),
             (.064, -.489, 6.565, .003, .002)])
    lock(-1, [(.088, -.279, 7.147, .061, .053), (.177, -.397, 6.987, .111, .051),
              (.203, -.432, 6.828, .112, .039), (.143, -.466, 6.666, .004, .002)], False, -1)
    strand = arc([(0,-.076,7.21,.046), (-.066,-.165,7.499,.038),
                  (-.308,-.327,7.493,.026), (-.483,-.508,7.354,.017),
                  (-.5,-.536,7.232,.009), (-.426,-.473,7.22,.001)], 9)
    tube('Ahoge', [p[:3] for p in strand], [p[3] for p in strand], BLUE)


def headdress():
    for i in range(-8, 9):
        a = i * .159
        ball('Headband ruffle', (.46*sin(a), -.023, 6.746 + .532*cos(a)), (.076,.076,.123),
             WHITE if i%2 else RUFFLE, (0,a,0))
    for side in [-1, 1]:
        edge = arc([(.392,.007,6.63,.081), (.521,.065,6.55,.118),
                    (.704,.119,6.45,.089), (.904,.195,6.403,.003)])
        tube('Fin ear', [(side*x,y,z) for x,y,z,r in edge], [r for x,y,z,r in edge], NAVY)
        for x,y,z,r in edge[1:-1:2]:
            ball('Frill', (side*x, y-.011, z-r*.82), (.055,.057,.042), WHITE)
        ball('Hair clip', (side*.461, -.228, 6.735), (.055,.102,.051), '155593')
        for direction in [-1, 1]:
            ball('Ribbon', (side*(.505+.059*direction), -.311, 6.735+.013*direction),
                 (.062,.046,.084), '1C9AF1', (0, -.32*direction*side, 0))
        ball('Knot', (side*.505, -.358, 6.735), (.041,.043,.044), '105BC6')


        for x,y,z in [(.519, -.392, 6.764), (.556, -.352, 6.792)]:
            ball('Ribbon sheen', (side*x,y,z),(.012,.009,.009),'BFE8FF')
        lock(side, [(.391, -.164, 6.59, .032,.044), (.39,-.237,6.44,.037,.032),
                    (.339, -.321, 6.363,.032,.032), (.223,-.373,6.293,.001,.001)], False, 1)
    # Braids converge on a blue ribbon at the back.
    for s in [-1, 1]:
        for i in range(13):
            a = i/12 * pi*.48
            ball('Braid', (.48*s*cos(a),.136+.534*sin(a),6.61-.22*sin(a)+.021*(-1)**i),
                 (.075,.065,.058), NAVY if i%2 else BLUE, (0, s*.52, 0))
        ball('Back ribbon', (.125*s,.692,6.39), (.135,.056,.108), '238CE0', (0, -s*.36, 0))
        lock(s, [(.04,.703,6.40,.035,.021), (.092,.716,6.221,.044,.028),
                 (.167,.717,6.041,.073,.019)], True, 1)
    ball('Back knot', (0,.743,6.39), (.072,.055,.072), '1655B1')


def build():
    neck = loft('Neck', [(5.71,0,0,.218,.186), (5.99,0,0,.157,.152), (6.19,0,0,.156,.141)], SKIN)
    loft('Face', [(z,0,y,w,d) for z,y,w,d in FACE], SKIN, 96)
    eye(-1)
    eye(1)
    ball('Nose', (0,-.409,6.438), (.025,.039,.032), SKIN)
    ball('Inner mouth', (0,-.411,6.326), (.055,.006,.007), '913243')
    line('Smile', [on_face(.088*t, 6.32 + .019*t*t, .008) for t in (i/14 for i in range(-14,15))],
         .006, 'AC504F')
    hair()
    headdress()
    for obj in bpy.context.collection.objects:
        if obj != neck:
            obj.location.z -= .108
            obj.location.x *= 1.04
            obj.scale.x *= 1.04
