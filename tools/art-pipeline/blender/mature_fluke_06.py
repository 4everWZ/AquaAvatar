"""Mature 06. Loft horizontal sections through a curved peduncle into two lobes.

World metres, +Y behind the character. Front/back width and side depth
are independent. The shared keel closes both sides of each lobe.
"""

from math import cos, exp, pi, sin, sqrt

from mature_caudal import blend, smooth, bind_skin

RING = 192
STEPS = 6
# Posterior centre, Z, half span, half depth, bone coordinate.
# The last rings are offsets above the scalloped trailing edge.
SECTIONS = (
    (.005, 1.055, .044, .021, 0.0),
    (.038, .995, .068, .043, 0.0),
    (.146, .913, .092, .056, .65),
    (.174, .810, .100, .078, 1.8),
    (.196, .685, .094, .112, 2.6),
    (.228, .565, .074, .106, 3.3),
    (.252, .474, .055, .090, 3.9),
    (.282, .395, .044, .075, 4.35),
    (.318, .316, .035, .057, 4.8),
    (.355, .253, .031, .045, 5.2),
    (.390, .207, .033, .039, 5.6),
    (.413, .182, .040, .037, 5.9),
    (.434, .165, .063, .036, 6.2),
    (.456, .150, .104, .037, 6.5),
    (.476, .133, .156, .038, 6.8),
    (.493, .110, .205, .038, 7.0),
    (.509, .083, .241, .037, 7.0),
    (.521, .055, .269, .036, 7.0),
    (.529, .031, .289, .032, 7.0),
    (.534, .015, .299, .025, 7.0),
    (.537, .006, .303, .017, 7.0),
    (.538, .0016, .305, .009, 7.0),
    (.538, .000, .3054, .000, 7.0),
)
SPAN = SECTIONS[-1][2]


def section(t):
    # Shape-preserving Hermite tangents keep the small waist and the tips
    # monotonic, including the transition onto the last caudal bone.
    i = min(int(t), len(SECTIONS) - 2)
    u = t - i
    rows = (SECTIONS[max(0, min(len(SECTIONS) - 1, j))] for j in range(i-1, i+3))

    def slope(a, b):
        return 2*a*b/(a+b) if a*b > 0 else 0

    def hermite(a, b, c, d):
        left = slope(b-a, c-b)
        right = c-b if i == len(SECTIONS)-2 and d == 0 else slope(c-b, d-c)
        return b + (c-b)*u*u*(3-2*u) + u*(1-u)*((1-u)*left-u*right)

    return tuple(hermite(*samples) for samples in zip(*rows))


def edge(a):
    # The curved inner edge of each lobe bears the weight. The tips clear
    # the floor and taper down after the crest.
    return (.0003 + .074*exp(-((sqrt(a*a+.000004)-.002)/.038)**1.25)
            + .030*smooth(a, .132, .260) - .013*smooth(a, .260, SPAN))


def inside_curve(z):
    """Heel-facing silhouette, tangent to the stem above and the sole below."""
    # A quadratic in sqrt(height) reaches the fork with a horizontal tangent.
    end = edge(0)
    u = sqrt(max(0., (z-end)/(SECTIONS[9][1]-end)))
    y, _, _, depth, _ = SECTIONS[9]
    run = SECTIONS[-1][0] - (y-depth)
    return SECTIONS[-1][0] - run*u*(.65 + .35*u)


def point(t, angle, row=None):
    cy, z, radius, dy, bone = row or section(t)
    s, c = sin(angle), cos(angle)
    x = radius*s
    a = abs(x)
    fan = smooth(t, 9, 15)
    # Both faces sweep backwards together, with the central cleft forward
    # of the paired blades in plan view. Do not roll one blade over the other.
    sweep = .023*smooth(a, 0, .192) + .137*(a/SPAN)**1.65
    y = cy + dy*c*(1 + .09*smooth(a, 0, .13)) + fan*sweep
    # Ease the inside of the root over the rear skirt lining. Preserve
    # the outer (dorsal) silhouette and the original profile below the knee.
    y += .019*smooth(z, .556, .700)*(1-smooth(z, .879, .922))*max(0., -c)**2
    scallop = max(0., 1 - z/.223)**1.55
    if t >= 9 and c < 0:
        fitted = inside_curve(z + edge(0)*scallop)
        y += (fitted - (cy-dy))*c*c*exp(-(a/.058)**2)
    # Let the underside roll into the far leaf instead of forming a point
    # under the bright belly at three-quarter angles.
    y += .005*smooth(t, 12, 17)*(1-smooth(t, 17, 22))*max(0., -c)**2
    z += edge(a)*scallop
    return (x, y, z), bone


def pigment(t, angle, x, z):
    a, c = abs(x), cos(angle)
    # A slim dorsal highlight in the middle, two broken rows of glints
    # across the turn. The lower belly returns to blue at the fin root.
    base = blend((.009, .022, .178), (.024, .070, .505),
                 .28 + .64*abs(c))
    base = blend(base, (.028, .078, .40), .64*smooth(z, .51, .97))
    seam = .18 - .34*smooth(t, 4.0, 8.3) + .45*smooth(t, 9.7, 12.6)
    belly = smooth(-c, seam-.19, seam+.18)*(1-smooth(t, 13., 18.))
    pearl = blend((.18, .236, .564), (.71, .71, .98), smooth(-c, .29, .96))
    body = blend(base, pearl, belly)
    body = blend(body, (.015, .025, .140), .70*smooth(z, .862, .990))
    dorsal = exp(-(x/.0034)**2)*smooth(c, .87, .99)*smooth(z, .19, .49)
    shine = .30*dorsal*(1-smooth(z, .863, .947))*(.11+.89*cos(z*42)**16)
    flash = exp(-((abs(sin(angle))-.91-.035*sin(17*z))/.041)**2)
    shine += .21*flash*smooth(z, .18, .42)*(.32+.68*cos(z*39)**8)
    body = blend(body, (.27, .59, .99), shine)
    fan = smooth(t, 11.5, 16.4)
    fan += (1-fan)*smooth(t, 10.5, 14.2)*smooth(a, .010, .081)
    fan *= 1 - smooth(-c, .925, 1.)*(1-smooth(t, 15, 19))
    # The blue-to-periwinkle transition follows each scalloped contour.
    lift = z - edge(a)
    tip = 1 - smooth(lift, .002, .123)
    blade = blend((.025, .073, .469), (.176, .455, 1.), .86*tip+.14*a/SPAN)
    blade = blend(blade, (.44, .778, 1.), .83*(1-smooth(lift, .004, .054)))
    blade = blend(blade, (.009, .049, .304), .19*exp(-(a/.002)**2))
    color = blend(body, blade, fan)
    # Narrow double edge is a paint mask on the skin. No screen-space lines.
    color = blend(color, (.78, .94, 1.), .83*exp(-((t-18.85)/.25)**2))
    return blend(color, (.008, .024, .146), .94*smooth(t, 19.55, 21.15))


def geometry():
    verts, colors, weights, faces = [], [], [], []
    last = (len(SECTIONS)-1)*STEPS
    for row in range(last+1):
        t = row/STEPS
        ring = []
        station = section(t)
        for j in range(RING):
            other = (RING//2-j) % RING
            if row == last and other < j:
                ring.append(ring[other])
                continue
            angle = 2*pi*j/RING
            xyz, bone = point(t, angle, station)
            ring.append(len(verts))
            verts.append(xyz)
            colors.append(pigment(t, angle, xyz[0], xyz[2]))
            weights.append((bone, smooth(abs(xyz[0]), .025, .21)*smooth(t, 11, 15)))
        if not row:
            faces.append(tuple(reversed(ring)))
        else:
            for j in range(RING):
                k = (j+1) % RING
                faces.append((previous[j], previous[k], ring[k], ring[j]))
        previous = ring
    return verts, colors, weights, faces


def feathering(mesh, verts):
    """Interpolate ray phase before applying the fine lines."""
    from q_illustration import mix, ramp

    uv = mesh.color_attributes.new(name="Ray coordinates", type="FLOAT_COLOR", domain="POINT")
    values = []
    for x, _, z in verts:
        a = abs(x)
        height = z - edge(a)
        spacing = .022 + .047 * (1-smooth(height, -.025, .157))
        weight = smooth(a, .010, .038)*smooth(height, .004, .03)*(1-smooth(height, .050, .115))
        values.extend((pi*a/spacing, weight, 0., 1.))
    uv.data.foreach_set("color", values)
    tree = mesh.materials[0].node_tree

    def math_node(operation, *values):
        node = tree.nodes.new("ShaderNodeMath")
        node.operation = operation
        for socket, value in zip(node.inputs, values):
            tree.links.new(value, socket)
        return node.outputs[0]

    mask = tree.nodes.new("ShaderNodeVertexColor")
    mask.layer_name = uv.name
    channels = tree.nodes.new("ShaderNodeSeparateColor")
    tree.links.new(mask.outputs[0], channels.inputs[0])
    wave = math_node("ABSOLUTE", math_node("SINE", channels.outputs[0]))
    lines = ramp(tree, wave, 0., .095, .48, 0.)
    strength = math_node("MULTIPLY", channels.outputs[1], lines)
    socket = next(n for n in tree.nodes if n.type == "EMISSION").inputs[0]
    color = mix(tree, strength, socket.links[0].from_socket, (.49, .79, 1.))
    facing = tree.nodes.new("ShaderNodeLayerWeight").outputs["Facing"]
    contour = ramp(tree, facing, .68, .96, 0., .75)
    tree.links.new(mix(tree, contour, color, (.09, .13, .51), "MULTIPLY"), socket)


def fit_skeleton(rig, chain, leaves):
    """Keep the original bone names, parents and animation channels.

    Place the joints inside the swept skin instead of rotating the new
    peduncle around the former heel-side pivots.
    """
    import bpy
    from mathutils import Vector

    inverse = rig.matrix_world.inverted()
    pivots = []
    for t in (2.45, 3.82, 5.26, 7.4, 9.7, 12., 15.5):
        y, z, *_ = section(t)
        pivots.append(inverse @ Vector((0, y, z)))
    bpy.context.view_layer.objects.active = rig
    visible = not rig.hide_get()
    rig.hide_set(False)
    rig.select_set(True)
    bpy.ops.object.mode_set(mode="EDIT")
    try:
        bones = rig.data.edit_bones
        first = inverse @ Vector((0, SECTIONS[1][0], SECTIONS[1][1]))
        for name, start, end in zip(chain, [first, *pivots[:-1]], pivots, strict=True):
            bones[name].head = start
            bones[name].tail = end
        for name, sign in zip(leaves, (1, -1), strict=True):
            bones[name].head = inverse @ Vector((sign*.031, SECTIONS[15][0], .090))
            bones[name].tail = inverse @ Vector((sign*.264, SECTIONS[-1][0]+.131, .066))
    finally:
        bpy.ops.object.mode_set(mode="OBJECT")
        rig.hide_set(not visible)


def build(tail, chain, leaves):
    data = geometry()
    mesh = bind_skin(tail, chain, leaves, data)
    feathering(mesh, data[0])
    mesh.name = "06 | Twin swept flukes"
    mat = mesh.materials[0]
    mat.name = "06 | Cobalt and translucent blue"
    mat.pass_index = 4
    return mesh
