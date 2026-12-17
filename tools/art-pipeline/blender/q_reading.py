"""One book coordinate frame drives both arms throughout the Q reading clips."""

import math

import bpy
from mathutils import Matrix, Vector


def _leaf(sign):
    return Matrix.Rotation(math.radians(-sign * 17), 4, "Y")


def create_book(material):
    """Make an open hardcover. Page normals point back to the reader."""
    verts, faces, slots = [], [], []

    def box(frame, center, size, slot):
        base = len(verts)
        for i in range(8):
            pt = [v + (0.5 if i & (1 << j) else -0.5) * size[j] for j, v in enumerate(center)]
            verts.append(frame @ Vector(pt))
        for ids in ((0, 2, 3, 1), (4, 5, 7, 6), (0, 1, 5, 4),
                    (1, 3, 7, 5), (3, 2, 6, 7), (2, 0, 4, 6)):
            faces.append(tuple(base + i for i in ids))
            slots.append(slot)

    box(Matrix.Identity(4), (0, 0, 0.002), (0.013, 0.134, 0.014), 0)
    for s in (-1, 1):
        leaf = _leaf(s)
        box(leaf, (s * 0.052, 0, 0), (0.104, 0.134, 0.006), 0)
        box(leaf, (s * 0.053, 0, 0.008), (0.094, 0.126, 0.010), 1)
        for y in (-0.056, 0.056):
            box(leaf, (s * 0.052, y, -0.003), (0.080, 0.002, 0.001), 2)
        for x in (0.012, 0.092):
            box(leaf, (s * x, 0, -0.003), (0.002, 0.112, 0.001), 2)
        for y, w in ((-0.025, 0.046), (-0.016, 0.028)):
            box(leaf, (s * 0.052, y, -0.003), (w, 0.004, 0.001), 2)

    mesh = bpy.data.meshes.new("Q reading | open hardcover")
    mesh.from_pydata(verts, [], faces)
    for name, color in (("Cover", (0.04, 0.10, 0.30)), ("Pages", (0.96, 0.90, 0.76)),
                        ("Gilt", (0.94, 0.58, 0.16))):
        mesh.materials.append(material("Prop | Book " + name, (*color, 1.0)))
    for poly, slot in zip(mesh.polygons, slots):
        poly.material_index = slot
    book = bpy.data.objects.new("Q_Prop_Book", mesh)
    bpy.context.collection.objects.link(book)
    bevel = book.modifiers.new("Bound edges", "BEVEL")
    bevel.segments = 2
    bevel.use_clamp_overlap = False
    bevel.width = 0.0004
    return book


def ground_reading(ctx, t: float):
    """Anchor both shoes, then sweep the grounded flukes horizontally on the Q rig."""
    ctx.set_hips_world(0.0, 0.0, 0.0)
    ctx.rot_world("J_Bip_L_UpperLeg", 0.0, 0.0, 5.0)
    ctx.rot_world("J_Bip_R_UpperLeg", 0.0, 0.0, -5.0)
    ctx.rot_world("Q fluke.L", 0.0, 0.0, 0.0)
    ctx.rot_world("Q fluke.R", 0.0, 0.0, 0.0)
    # Calibrated on the evaluated Q mesh including its outline.
    ctx.rot_world("J_Opt_C_FoxTail4_01", -3.5, 0.0, 4.5 * math.sin(2 * math.pi * t))
    ctx.clamp_floor(0.0, include_tail=False)


def _grip(ctx, side, sign, page, lift):
    """Solve the shoulder/elbow triangle in rig space, then wrap the fingers."""
    prefix = f"J_Bip_{side}_"
    upper, lower, hand = (prefix + key for key in ("UpperArm", "LowerArm", "Hand"))
    start = ctx.p_bones[upper].head.copy()
    # Leave room for the skinned palm between the bound edge and the cuff.
    wrist = page @ Vector((sign * 0.144, 0.034, -0.0152 + 0.0025 * lift))
    axis = wrist - start
    d = axis.length
    a, b = ctx.bones[upper].length, ctx.bones[lower].length
    if not abs(a - b) < d < a + b:
        raise ValueError("Book is out of reach")
    axis.normalize()
    pole = Vector((sign * 0.8, 0.1, -1))
    pole = (pole - axis * pole.dot(axis)).normalized()
    along = (a * a - b * b + d * d) / (2 * d)
    elbow = start + axis * along + pole * math.sqrt(max(0.0, a * a - along * along))

    def place(name, frame):
        before = ctx._pre_rot(name)
        ctx.p_bones[name].rotation_quaternion = (before.transposed() @ frame).to_quaternion()
        ctx.r_cur[name] = frame

    for name, direction in ((upper, elbow - start), (lower, wrist - elbow)):
        basis = ctx._pre_rot(name)
        place(name, basis.col[1].rotation_difference(direction).to_matrix() @ basis)
    palm = page.to_3x3() @ Matrix.Rotation(math.pi, 3, "Y")
    place(hand, palm @ ctx.r_rest[hand])
    for finger in ("Index", "Middle", "Ring", "Little"):
        ctx.rot_world(prefix + finger + "1")
        ctx.rot_world(prefix + finger + "2")
    thumb = prefix + "Thumb1"
    curl = Matrix.Rotation(math.radians(sign * (36.4 + 4.5 * lift)), 3, "Y")
    spread = Matrix.Rotation(math.radians(-sign * 17), 3, "Z")
    place(thumb, page.to_3x3() @ curl @ spread @ Matrix.Rotation(math.pi, 3, "Y") @ ctx.r_rest[thumb])


def hold_book(ctx, nod, lift):
    book = bpy.data.objects["Q_Prop_Book"]
    frame = Matrix.Translation((0, -0.219, 0.515 + 0.055 * lift + 0.004 * nod))
    frame @= Matrix.Rotation(math.radians(-49.0 - 4.0 * lift), 4, "X")
    book.matrix_world = ctx.arm.matrix_world @ frame
    bpy.context.view_layer.update()
    for side, sign in (("L", -1), ("R", 1)):
        _grip(ctx, side, sign, frame @ _leaf(sign), lift)
