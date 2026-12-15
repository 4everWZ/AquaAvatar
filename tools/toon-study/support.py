"""Lower-body support geometry for the mature five-view maquette."""
from math import atan2, cos, exp, pi, radians, sin, tau

from shapes import ball, bridge, line, loft, mesh


SKIN = "FFD3C1"
INK = "101735"
LEATHER = "192348"
GOLD = "EDC373"


def _fair(rows, steps=4):
    """Interpolate with monotone cubic tangents so contacts never overshoot."""
    def slope(a, b, c):
        u, v = b - a, c - b
        return 2 * u * v / (u + v) if u * v > 0 else 0

    for i, (a, b) in enumerate(zip(rows, rows[1:])):
        prev, after = rows[max(0, i - 1)], rows[min(i + 2, len(rows) - 1)]
        for j in range(steps):
            t = j / steps
            yield tuple(x + (y - x) * t * t * (3 - 2 * t)
                        + t * (1 - t) * ((1 - t) * slope(p, x, y) - t * slope(x, y, q))
                        for p, x, y, q in zip(prev, a, b, after))
    yield rows[-1]


def _tail():
    # A single continuous shell. Rings descend from the pelvis, spread over
    # the upper surface, roll around the rim and close under the fluke.
    stalk = list(_fair([
        (4.24, .31, .16, .14), (4.15, .45, .29, .23), (3.85, .61, .37, .32),
        (3.38, .785, .427, .375), (3.09, .855, .435, .411), (2.65, .939, .433, .461),
        (2.21, .995, .419, .472), (1.79, 1.046, .372, .426),
        (1.34, 1.048, .296, .334), (1.02, 1.008, .221, .232),
        (.838, .964, .176, .181), (.735, .943, .163, .153),
        (.652, .94, .182, .172),
    ]))
    # One half, starting at the ventral cleft and ending on the dorsal seam.
    half = list(_fair([
        (0, -.31), (.055, -.432), (.18, -.621), (.36, -.708),
        (.61, -.666), (.84, -.524), (1.012, -.274), (1.14, .097),
        (1.19, .49), (1.183, .535), (1.08, .587), (.845, .722),
        (.57, .881), (.335, .96), (.147, .826), (.048, .606), (0, .452),
    ]))
    outline = half + [(-x, y) for x, y in reversed(half[1:-1])]
    n = len(outline)
    angles = [atan2(x, -y) for x, y in outline]
    # Classify each painted panel at its midpoint, including the closing
    # panel across the centreline, to keep the ventral stripe centred.
    front = [(cos(a) + cos(b)) * .5 for a, b in zip(angles, angles[1:] + angles[:1])]
    def ventral(facing, shade):
        return "E1E7FF" if facing > .58 else "779AEC" if facing > .46 else shade

    verts = []
    colors = []
    for j, (z, cy, width, depth) in enumerate(stalk):
        # Let the belly wrap around the narrowing stalk. Move the meridians
        # continuously so there is no staircase in the painted boundary.
        wrap = .73 * exp(-((z - 1.18) / .94) ** 2) * (1 - exp(-((z - .652) / .274) ** 2))
        for a, facing in zip(angles, front):
            theta = a + wrap * sin(a)
            verts.append((width * sin(theta), cy - depth * cos(theta), z))
            if j:
                colors.append(ventral(facing, "264A9D"))

    # The trailing edge lifts sharply at the cleft and gently before each tip.
    # Both leaves bear weight independently on either side of the arch.
    def arch(x):
        notch = .209 * max(0, 1 - (abs(x) / .4) ** .65) ** 2
        tip = .033 * exp(-((abs(x) - .9) / .175) ** 2)
        return notch + tip

    top_rim = [
        (.024, .605, "264A9D"), (.067, .555, "264A9D"), (.127, .521, "264DA4"),
        (.225, .494, "284FA7"), (.34, .466, "2D54AE"), (.46, .425, "355EBD"),
        (.57, .383, "3F6AC7"), (.69, .327, "4E7CD5"), (.78, .276, "5F8CE5"),
        (.866, .218, "719EEF"), (.925, .161, "80AEF7"), (.968, .105, "95C1FC"),
        (.993, .056, "A6CBFF"), (1, .025, "B2D3FF"),
    ]
    base = verts[-n:]
    cy = stalk[-1][1]
    for t, z, shade in top_rim:
        for (x, y), (bx, by, _), facing in zip(outline, base, front):
            px = bx + t * (x - bx)
            py = by + t * (cy + y - by)
            tip = max(0, (abs(px) - .83) / .36, (py - cy - .67) / .29)
            verts.append((px, py, z * (1 - .74 * tip * tip) + t * t * arch(px)))
            colors.append(ventral(facing, shade))
    for t, z in [(.99, .006), (.95, 0), (.79, 0), (.59, 0), (.38, .005), (.18, .012)]:
        for x, y in outline:
            verts.append((t * x, cy + t * y, z + max(0, arch(t * x) - .004)))
            colors.append("D5E5FF")
    faces = [tuple(reversed(face)) for face in bridge(len(verts) // n, n, False)]
    # Fan the non-convex ventral outline into the centre rather than asking
    # the renderer to triangulate across the notch.
    center = len(verts)
    verts.append((0, cy, arch(0) + .012))
    for i in range(n):
        faces.append((center, center - n + (i + 1) % n, center - n + i))
        colors.append("D5E5FF")
    faces.append(tuple(range(n)))
    colors.append("264A9D")
    mesh("Caudal peduncle and paired flukes", verts, faces, colors)


def _shoe(side, heel_x, heel_y):
    angle = radians(side * 12)
    c, s = cos(angle), sin(angle)

    def place(x, forward, z):
        return (heel_x + x * c + forward * s, heel_y + x * s - forward * c, z)

    def last(name, rows, shade):
        # Sections run from heel to toe. Each includes the ground contour,
        # top elevation and transverse radius of the leather or foot.
        samples = list(_fair(rows))
        n = 32
        verts = []
        for forward, lower, upper, radius in samples:
            for i in range(n):
                t = tau * i / n
                x = radius * cos(t)
                k = sin(t)
                # Full rounded sides with a flattened tread.
                h = .5 + .5 * (k ** .65 if k > 0 else -min(1, -k / .92) ** .35)
                verts.append(place(x, forward, lower + h * (upper - lower)))
        mesh(name, verts, bridge(len(samples), n), shade)

    sole = [
        (-.162, .184, .222, .012), (-.128, .178, .232, .097),
        (-.045, .17, .225, .13), (.065, .156, .208, .134),
        (.163, .113, .167, .13), (.273, .025, .102, .148),
        (.333, 0, .083, .161), (.477, 0, .081, .167),
        (.545, .011, .092, .151), (.602, .028, .107, .091), (.627, .041, .101, .015),
    ]
    last("Platform and instep", sole, INK)
    last("Mary Jane leather", [
        (-.171, .224, .39, .014), (-.141, .202, .446, .094),
        (-.05, .201, .453, .138), (.049, .175, .389, .146),
        (.125, .13, .29, .144), (.211, .095, .217, .143),
        (.304, .067, .207, .158), (.376, .061, .246, .17),
        (.459, .06, .251, .174), (.541, .078, .228, .155),
        (.602, .091, .194, .09), (.626, .094, .149, .013),
    ], LEATHER)
    last("Instep", [
        (-.104, .29, .437, .058), (-.032, .27, .49, .103),
        (.065, .245, .465, .114), (.151, .189, .391, .124),
        (.268, .162, .294, .129), (.385, .128, .229, .133), (.438, .12, .201, .091),
    ], SKIN)
    # Block heel with bevel and a thin dark top lift.
    for name, z0, z1, shade in [("Heel tip", 0, .03, INK), ("Heel", .026, .211, LEATHER)]:
        verts = []
        rows = [(z0, .97), (z0 + .006, 1), (z1, 1.04)]
        for z, scale in rows:
            for i in range(32):
                t = tau * i / 32
                def square(k):
                    return k ** .58 if k >= 0 else -(-k) ** .58
                verts.append(place(.099 * scale * square(cos(t)), -.044 - .096 * scale * square(sin(t)), z))
        mesh(name, verts, bridge(len(rows), 32), shade)

    strap = [place(.145 * sin(t), .087 + .037 * cos(t), .303 + .14 * cos(t))
             for i in range(25) for t in [pi * (i / 24 - .5)]]
    line("Mary Jane band", strap, .033, LEATHER)
    ring = [place(side * .164, .094 + .06 * cos(t), .34 + .06 * sin(t))
            for i in range(32) for t in [i * tau / 32]]
    line("Gold buckle", ring, .0115, GOLD, True)
    line("Buckle pin", [place(side * .163, t, .34) for t in (.035, .1)], .007, GOLD)
    ball("Patent highlight", place(-.044, .493, .244), (.046, .012, .005), "ADBDEB", (0, 0, angle))


def build():
    _tail()
    for side in (-1, 1):
        x, y = side * .285, side * .045
        # The supporting leg stays straight. The opposite knee comes slightly
        # forward, with each calf tapering to a separate ankle and instep.
        bend = .079 if side < 0 else .024
        rows = [
            (.34, x, y, .096, .102), (.49, x, y, .113, .121),
            (.67, x, y, .117, .126), (.89, x, y, .144, .155),
            (1.17, x, y + .025, .188, .196),
            (1.43, x - side * .011, y + .019, .204, .213),
            (1.70, x - side * .023, y - .017, .186, .188),
            (1.91, x - side * .032, y - bend, .175, .194),
            (2.04, x - side * .036, y - bend, .186, .195),
            (2.31, x - side * .036, y - bend * .7, .21, .229),
            (2.7, x - side * .022, y - .013, .243, .268),
            (3.22, x, y, .276, .304), (3.75, x, 0, .269, .32),
        ]
        loft("Leg L" if side < 0 else "Leg R", list(_fair(rows)), SKIN)
        _shoe(side, x, y)
