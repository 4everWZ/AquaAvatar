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
        return on_face(side * (.181 + u * .132), 6.52 + v * .081 + .009 * u, layer)

    def lid(u, upper):
        width = max(0, 1 - u*u)
        return (.792 * width**.62 if upper else -.38*width**.82) + .07*u

    xs = [i / 20 for i in range(-20, 21)]
    whites = [point(-1, -.07, .005)]
    whites.extend(point(u, lid(u, top), .005) for u in xs[1:-1] for top in (False, True))
    whites.append(point(1, .07, .005))
    mesh('Sclera', whites, [(0,1,2), *((i,i+2,i+3,i+1) for i in range(1,77,2)), (77,79,78)], 'FFF8FB')
    # Paint the iris as an occluded oval with a dark limbal ring and lower caustic.
    # The top third stays behind the lash, even when the gaze is centred.
    for j, (scale, center, color) in enumerate([
        (1., .19, '201B43'), (.91, .165, '233874'), (.78, .125, '395EC5'),
        (.60, .023, '5687FA'), (.44, -.083, '80CBFF'), (.505, .305, '16193F'),
    ]):
        pts = [point(-.047, center, .009 + .0014*j)]
        for i in range(40):
            a = tau * i/40
            u = -.047 + .51 * scale * cos(a)
            v = center + .68 * scale * sin(a)
            pts.append(point(u, min(lid(u, True), max(-.43, v)), .009 + .0014*j))
        mesh('Iris', pts, [(0,i+1,(i+1)%40+1) for i in range(40)], color)
    for x,y,r in [(-side*.228,.46,.013), (side*.227,-.16,.007), (.03,-.26,.005)]:
        ball('Catchlight', point(x,y,.022), (r,.005,r*.88), WHITE)
    tube('Lashes', [point(u, lid(u, True), .019) for u in xs] + [point(1.19,.36,.016)],
         [.0035 + .014*(1 - (.51-u)**2 / 2.25) for u in xs] + [.0009], '2C182F')
    for t in (.71, .86):
        tube('Lashes', [point(t,lid(t, True),.019),point(t+.22,lid(t,True)+.118,.015)],
             [.01,.001], '311E3E', 8)
    tube('Lower lash', [point(u,lid(u,False),.013) for u in xs[26:]],
         [.001 + .005 * (u-.30)/.70 for u in xs[26:]], '93465F', 8)
    tube('Brow', [point(u,1.38+.32*(1-u*u)-.18*u,.01) for u in xs],
         [.001+.008*(1-u*u) for u in xs], '503047')
    tube('Brow', [point(u,lid(u,True)+.37,.01) for u in xs[4:-7]],
         [.001 + .003*(1-u*u) for u in xs[4:-7]], 'BE6968', 8)
    for i in range(5):
        u = .29 + .143*i
        line('Blush', [point(u,-1.09,.006),point(u+.084,-.85,.006)], .0034, 'F58C8D')


def smile():
    # Curved smile, enamel on the upper rim and a rose-coloured lower lip.
    def shape(t, v):
        return on_face(.098*t, 6.33 + (1-t*t)**.77*v + .01*t*t, .01)
    us = [i/24 for i in range(-23,24)]
    for v0, v1, color in [(-.064, -.036, 'FC8D91'), (-.036, .019, 'A83F51'), (.019,.036, 'FFFAFE')]:
        pts = [shape(t,v) for t in us for v in (v0,v1)]
        mesh('Inner mouth', pts, [(i,i+2,i+3,i+1) for i in range(0,len(pts)-2,2)], color)
    line('Smile', [shape(t,.036) for t in us], .0042, '96384B')
    line('Smile', [shape(t,-.064) for t in us], .0036, 'DC716B')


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
        ('182960', '23367B', '2B418F', '475FAF'),
        ('285AC2', '3981EE', '45A2FE', '79CDFF'),
    ]
    a, b = [bytes.fromhex(row[band]) for row in hue]
    t = max(0, min(1, (6.16 - z + x*.23 - depth*.37) / 1.64)) if long else max(0, min(.5, (6.94-z)*.77))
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
        for i in range(1 if side < 0 else 0, 7):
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
             (-.065, -.44, 6.945, .172, .074), (-.067, -.472, 6.732, .111, .056),
             (.035, -.467, 6.51, .002, .002)])
    lock(-1, [(.088, -.279, 7.147, .061, .053), (.177, -.397, 6.987, .111, .051),
              (.203, -.432, 6.828, .112, .039), (.143, -.466, 6.666, .004, .002)], False, -1)
    # Wisps split the broad fringe into swept individual locks.
    lock(1, [(-.043,-.264,7.156,.022,.031),(.087,-.418,6.978,.087,.05),
             (.186,-.427,6.821,.057,.032),(.302,-.377,6.724,.002,.002)], False, -1)
    lock(1, [(-.041,-.361,7.085,.051,.042),(.036,-.475,6.887,.066,.043),
             (.024,-.493,6.693,.026,.031),(-.037,-.479,6.602,.002,.002)])
    for j in range(4):
        t = j*.014
        path = arc([(-.171+t,-.437,6.983),(-.165+t,-.524,6.816),
                    (-.113+t,-.53,6.666),(.021+t,-.489,6.528+j*.021)], 7)
        tube('Fine hair',path,[.0005+.0023*sin(pi*i/(len(path)-1)) for i in range(len(path))],
             ('2C4383','6C83D9','4461AE','233876')[j],8)
    for s in (-1,1):
        for i in range(3):
            t = i*.021
            path = arc([(.14,-.187,7.165),(.365,-.304,6.923),
                        (.46+t,-.252,6.694),(.53+t,-.216,6.547),(.65+t,-.193,6.612)], 7)
            tube('Loose hair',[(s*x,y,z+t) for x,y,z in path],
                 [.001+.008*sin(pi*i/(len(path)-1)) for i in range(len(path))],
                 ('203875','3250A3','4862B5')[i],8)
    strand = arc([(0,-.076,7.21,.046), (-.066,-.165,7.499,.038),
                  (-.397,-.355,7.492,.029), (-.578,-.508,7.276,.019),
                  (-.578,-.536,7.105,.009), (-.521,-.473,7.131,.001)], 9)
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
    smile()
    hair()
    headdress()
    for obj in bpy.context.collection.objects:
        if obj != neck:
            obj.location.z -= .108
            obj.location.x *= 1.08
            obj.scale.x *= 1.08
