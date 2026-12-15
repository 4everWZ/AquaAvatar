"""Mature dress study. The back seam opens beneath the bow for the tail."""

from math import cos, pi, sin, sqrt, tau

from shapes import ball, line, loft, mesh, tube

NAVY, INK = "172758", "111A42"
WHITE, LILAC, GOLD, SKIN = "FFF9FF", "DCD6FA", "EDC373", "FFD3C1"


def panel(name, cols, rows, point, color):
    verts = [point(i / cols, j / rows) for j in range(rows + 1) for i in range(cols + 1)]
    faces = [(k, k + 1, k + cols + 2, k + cols + 1)
             for j in range(rows) for i in range(cols) for k in [j * (cols + 1) + i]]
    mesh(name, verts, faces, color)


def seam(name, point, radius, color, count=64):
    line(name, [point(i / count) for i in range(count + 1)], radius, color)


def skirt(a, t, lift=0):
    # The same cut drives the apron, skirt and embroidery. t=0 is the dress hem.
    flare = (1 - t) ** .8
    fold = (.033 * cos(16 * a) + .009 * cos(32 * a)) * flare
    rx = .414 + .693 * flare + lift + fold
    ry = .317 + .553 * flare + lift + fold
    z = 2.462 + 2.103 * t + flare * (.017 * cos(16 * a) + .066 * sin(a) ** 2)
    return rx * sin(a), -ry * cos(a), z


def split_angle(u, t):
    # Allow for the full section of the tail and its lateral lag on a step.
    # The edges taper together above the root, underneath the back bow.
    width = min(.585 + .145 * t, 4.82 * max(0, .885 - t))
    return (2 * u - 1) * (pi - width)


def dress():
    def surface(u, t):
        return skirt(split_angle(u, t), t)

    panel("Box pleats", 192, 40, surface, NAVY)
    for u in (0, 1):
        seam("Tail vent", lambda t: surface(u, .885 * t), .012, INK)
    for i in range(2):
        def lace(u, v):
            a = split_angle(u, 0)
            wave = cos(42 * a + i * pi)
            lift = (.062 + .034 * wave) * (1 - v) - .025 - .039 * i
            x, y, z = skirt(a, 0, lift)
            return x, y, z + .011 * wave - (.185 + .139 * i) * (1 - v) + .032 * v

        panel("Ruffled underskirt", 336, 5, lace, WHITE if not i else LILAC)
        seam("Lace selvedge", lambda u: lace(u, 0), .011, LILAC if not i else WHITE, 336)

    thread = "CDA66D"
    for t, color, size in ((.004, INK, .017), (.025, thread, .009), (.039, thread, .0035)):
        seam("Bound hem", lambda u: skirt(split_angle(u, t), t, .009), size, color, 256)
    for k in range(-8, 9):
        a = k * .277
        seam("Gold scroll", lambda u: skirt(a + .139 * cos(tau * u),
             .071 + .024 * sin(2 * tau * u), .009), .0045, thread, 48)
        line("Embroidered crown", [skirt(a + da, t, .01) for da, t in
             [(0, .069), (-.034, .091), (0, .118), (.034, .091), (0, .069)]], .005, thread)
        line("Embroidered crown", [skirt(a + da, t, .01) for da, t in
             [(0, .114), (-.012, .126), (0, .14), (.012, .126), (0, .114)]], .005, GOLD)


def apron():
    def fabric(a, t, relief=0):
        return skirt(a, t, .041 + .008 * sin(19 * a) * t + relief)

    def cut(u, v, trim=0):
        w = 2 * u - 1
        t = .349 + .641 * v + (1 - v) * .265 * (1 - sqrt(max(0, 1 - w * w)))
        a = w * (.767 + .244 * v + .085 * sin(pi * v))
        return fabric(a, t - trim)

    panel("Apron", 80, 22, cut, WHITE)

    def frill(u, v):
        x, y, z = cut(u, 0, (1 - v) * .067)
        ripple = (1 - v) * (.015 * sin(tau * 23 * u) + .008)
        return x, y - ripple, z - ripple

    panel("Apron frill", 184, 4, frill, WHITE)
    seam("Scalloped apron edge", lambda u: frill(u, 0), .012, LILAC, 184)
    seam("Apron piping", lambda u: cut(u, 0), .015, LILAC, 96)
    for side in (0, 1):
        seam("Apron seam", lambda v: cut(side, v), .014, LILAC)

    # Project every embroidery vertex onto the same pleated surface. The
    # water droplets stay stitched to the apron even in a profile view.
    def patch(name, dx, dz, rx, rz, color, angle=0, relief=.004):
        points = [fabric(.335 + dx, .455 + dz / 2.103, relief)]
        faces = []
        n = 24
        for ring in range(1, 6):
            for j in range(n):
                a = tau * j / n
                x, z = rx * cos(a) * ring / 5, rz * sin(a) * ring / 5
                points.append(fabric(.335 + dx + x * cos(angle) - z * sin(angle),
                                     .455 + (dz + x * sin(angle) + z * cos(angle)) / 2.103, relief))
                i = (ring - 1) * n + 1 + j
                k = (ring - 1) * n + 1 + (j + 1) % n
                faces.append((0, i, k) if ring == 1 else (i-n, i, k, k-n))
        mesh(name, points, faces, color)

    blue = "355AC2"
    patch("Whale badge", 0, 0, .143, .083, blue, -.12)
    patch("Whale badge fluke", .126, -.007, .101, .039, blue, .46, .005)
    for s in (-1, 1):
        patch("Mini fluke", .198 + .03 * s, .05, .042, .026, blue, .72 * s, .006)
        patch("Spray", -.006 + .045 * s, .123, .016, .029, blue, -.81 * s)
    patch("Spray", -.006, .155, .02, .033, blue)
    patch("Whale eye", -.084, .009, .013, .0105, WHITE, relief=.008)


def bodice():
    loft("Shoulders", [(5.12, 0, 0, .481, .295), (5.45, 0, 0, .54, .275),
         (5.59, 0, 0, .602, .238), (5.68, 0, 0, .50, .213),
         (5.75, 0, 0, .244, .174), (5.8, 0, 0, .162, .154)], SKIN)
    loft("Fitted satin bodice", [(4.49, 0, 0, .437, .334), (4.68, 0, 0, .399, .312),
         (4.85, 0, 0, .448, .346), (4.985, 0, -.022, .509, .385),
         (5.12, 0, -.029, .543, .414), (5.32, 0, 0, .55, .322)], NAVY)
    for z, rx, ry, color in ((4.555, .431, .33, WHITE), (4.627, .419, .33, WHITE),
                              (4.947, .502, .39, INK)):
        seam("Waist binding", lambda u: (rx * sin(tau*u), -ry * cos(tau*u), z),
             .033 if color == WHITE else .018, color)

    def yoke(u, v):
        a = (2*u - 1) * 1.18
        fullness = sin(pi * v)
        rx = .48 + .066 * fullness + .034 * v
        ry = .431 + .143 * fullness - .06 * v
        dip = .055 * cos(5.2 * a)
        return rx * sin(a), -ry * cos(a) - .011 * cos(20 * a) * fullness, 4.971 + v * (.448 - dip)

    panel("Gathered white blouse", 80, 16, yoke, WHITE)

    def facing(u, v):
        x, y, z = yoke(u, 1)
        return x * (1 - .076*v), y * (1 - .37*v), z + .038 * sin(pi*v) - .015*v

    panel("Folded neckline", 80, 5, facing, WHITE)
    seam("Sweetheart lace", lambda u: yoke(u, 1), .028, INK)
    seam("Gold piping", lambda u: yoke(u, .937), .009, GOLD)
    for i in range(23):
        x,y,z = yoke((i+.5)/23, 1)
        ball("Scallop", (x, y-.015, z+.009), (.033, .024, .029), NAVY)
    seam("Placket", lambda v: yoke(.5, v), .018, LILAC)
    for v in (.15, .43, .72):
        x, y, z = yoke(.5, v)
        ball("Pearl button", (x, y - .014, z), (.027, .022, .027), NAVY)
    for s in (-1, 1):
        for z, x, y in ((4.718, .192, -.284), (4.865, .221, -.311)):
            ball("Brass shank", (x*s, y, z), (.037, .025, .037), GOLD)

        def strap(u, v):
            x = s * (.429 + .055 * sin(7 * v) + (u - .5) * .145)
            y = -.313 * cos(pi * v) - .029 * (1 - v)
            z = 5.197 + .523 * sin(pi * v)
            if u > .66:
                z += (u - .66) * (.206 + .073 * cos(tau * 14 * v))
                x += s * .019 * cos(tau * 14 * v)
            return x, y, z

        panel("Pinafore straps", 6, 100, strap, WHITE)
        seam("Shoulder frill", lambda v: strap(1, v), .014, LILAC, 100)
        seam("Shoulder ribbon", lambda v: strap(.12, v), .029, NAVY)

    loft("High collar", [(5.74, 0, 0, .249, .203), (5.85, 0, 0, .184, .184),
                          (5.89, 0, 0, .195, .189)], INK)
    for s in (-1, 1):
        ball("Bow tie", (.16*s, -.258, 5.70), (.173, .081, .088), NAVY, (0, -.21*s, 0))
        seam("Ribbon fold", lambda u: (s*(.04+.204*u),-.332+.029*cos(pi*u),5.717+.026*u), .009, "3D5287", 12)
        def ribbon(u, v):
            return (s * (.072 + .16 * (1-v) + .142 * (u-.5)),
                    -.398 + v * .127, 5.452 + .243*v + .021 * (u-.5))
        panel("Necktie", 5, 7, ribbon, INK)
        seam("Tie braid", lambda u: ribbon(u, .068), .009, GOLD, 10)
    ball("Brooch setting", (0, -.323, 5.694), (.087, .048, .101), GOLD)
    ball("Sapphire", (0, -.358, 5.694), (.065, .039, .079), "1673D5")
    ball("Gem glint", (-.019, -.393, 5.723), (.017, .011, .02), WHITE)


def arm(s):
    def row(z, x, y, r):
        return z, s * x, y, r, r

    ball("Deltoid", (s*.587, 0, 5.459), (.187, .193, .259), SKIN)
    loft("Puff sleeve", [row(4.941, .765, 0, .153), row(5.032, .747, 0, .197),
         row(5.151, .714, 0, .248), row(5.258, .683, 0, .234), row(5.35, .661, 0, .162)], NAVY)
    loft("Tapered sleeve", [row(3.793, 1.066, -.264, .145), row(3.978, 1.025, -.203, .124),
         row(4.37, .903, -.078, .151), row(4.59, .833, 0, .146),
         row(4.726, .805, .01, .154), row(5.03, .748, 0, .165)], NAVY)
    for z, x, y, r in ((5.338, .667, 0, .168), (4.976, .754, 0, .178),
                        (3.884, 1.05, -.235, .146)):
        seam("Sleeve braid", lambda u: (s*x+r*sin(tau*u), y-r*cos(tau*u), z), .011, GOLD)
    for i in range(14):
        a = i*tau/14
        ball("Sleeve rosette", (s*.666+.177*sin(a), -.177*cos(a), 5.365),
             (.048, .049, .058), INK if i%2 else NAVY)
    for z, y in ((5.31, -.188), (5.21, -.245), (5.11, -.238)):
        ball("Sleeve stud", (s*.746, y, z), (.022,.018,.023), GOLD)
    loft("Linen cuff", [row(3.766, 1.078, -.278, .152), row(3.852, 1.058, -.246, .146)], WHITE)

    def flounce(u, v):
        a = tau*u
        r = .152 + (1-v)*(.032 + .019*cos(12*a))
        return s * (1.097 - .019*v) + r*sin(a), -.306 + .028*v - r*cos(a), 3.68 + .093*v

    panel("Sleeve lace", 96, 4, flounce, WHITE)
    seam("Lace edge", lambda u: flounce(u, 0), .01, LILAC, 96)
    ball("Cuff link", (1.072*s, -.412, 3.808), (.043, .024, .042), GOLD)
    tube("Wrist", [(s*1.069, -.27, 3.8), (s*1.098, -.308, 3.67),
                   (s*1.115, -.338, 3.58)], [.092, .078, .086], SKIN)
    ball("Palm", (s*1.126, -.355, 3.531), (.095, .112, .16), SKIN, (-.2, -.11*s, -.53*s))
    for i, length in enumerate((.186, .212, .198, .146)):
        dx = (i - 1.5) * .032
        dy = (i - 1.5) * .041
        def joint(t, curl):
            return (s*(1.143 + dx*(1 + .21*t) - curl), -.37 + dy + .013*t,
                    3.46 + .008*i - length*t)
        tube("Finger", [joint(0, 0), joint(.44, -.005), joint(.8, .014), joint(1, .031)],
             [.032, .028, .025, .019], SKIN, 10)
        ball("Fingertip", joint(1, .031), (.019,) * 3, SKIN)
    tube("Thumb", [(s*1.086, -.397, 3.588), (s*1.048, -.453, 3.523),
                   (s*1.022, -.482, 3.456), (s*1.028, -.491, 3.421)],
         [.056, .044, .032, .019], SKIN)


def back_bow():
    for s in (-1, 1):
        ball("Sash loop", (.225*s, .427, 4.477), (.245, .117, .157), WHITE, (0, -.204*s, 0))
        for i in (0, 1):
            def sash(u, v):
                t = 1 - v
                x = .113 + (.47 - .079*i) * t ** .64 + (.21 + .059*t) * (u-.5)
                y = .479 + .377*t + .034*cos(tau*u) - .045*i
                z = 4.465 - (.64 + .309*i)*t - .104 * abs(u-.5)
                return s*x, y, z
            panel("Sash streamers", 12, 20, sash, WHITE if not i else LILAC)
            seam("Sash hem", lambda u: sash(u, 0), .013, LILAC)
    ball("Sash knot", (0, .486, 4.473), (.123, .121, .11), WHITE)


def build():
    dress()
    apron()
    bodice()
    back_bow()
    for side in (-1, 1):
        arm(side)
