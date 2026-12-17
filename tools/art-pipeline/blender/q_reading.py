"""One book coordinate frame drives both arms throughout the Q reading clips."""

import math

import bpy
from mathutils import Matrix, Vector


def _leaf(sign, closed=0.0):
    # Separate the two hinges by the accumulated thickness of the pages.
    shift = 0.013 * math.sin(closed * math.pi / 2)
    return (Matrix.Translation((sign * shift, 0, 0)) @
            Matrix.Rotation(math.radians(-sign * (17 + 73 * closed)), 4, "Y"))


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
    book["open_vertices"] = [axis for v in verts for axis in v]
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


def _grip(ctx, side, sign, page, lift, *, closing=None, withdraw=0.0, reach=0.0):
    """Solve the shoulder/elbow triangle in rig space, then wrap the fingers."""
    prefix = f"J_Bip_{side}_"
    upper, lower, hand = (prefix + key for key in ("UpperArm", "LowerArm", "Hand"))
    start = ctx.p_bones[upper].head.copy()
    # Leave room for the skinned palm between the bound edge and the cuff.
    wrist = page @ Vector((sign * 0.144, 0.034, -0.0152 + 0.0025 * lift))
    uncurl = 0.0
    if closing is not None:
        # The spine moves after the base arm pose. Rebase on the evaluated
        # shoulder so torso yaw cannot leak into the book-space contact.
        shoulder = ctx.bones[upper].parent.name
        ctx.r_cur[shoulder] = ctx.p_bones[shoulder].matrix.to_3x3()
        wrist = page @ Vector((sign * (0.1433 + 0.018 * withdraw), 0.0516 - 0.032 * closing - 0.050 * reach - 0.016 * withdraw,
                               -0.0151 - (0.022 if sign < 0 else 0.004) * withdraw))
        page = page @ _leaf(sign).inverted() @ Matrix.Rotation(math.radians(5), 4, "X") @ _leaf(sign)
        uncurl = 0.40 * ease(closing, 0.18, 0.54) + 0.34 * withdraw
    axis = wrist - start
    d = axis.length
    a, b = ctx.bones[upper].length, ctx.bones[lower].length
    if not abs(a - b) < d < a + b:
        raise ValueError("Book is out of reach")
    axis.normalize()
    pole = Vector((sign * 0.8, 0.1, -1))
    if reach:
        pole = pole.lerp(Vector((sign * 2.0, 1.2, -0.4)), reach)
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
    curl = Matrix.Rotation(math.radians(sign * (36.4 + 4.5 * lift + 45 * uncurl)), 3, "Y")
    spread = Matrix.Rotation(math.radians(-sign * 17), 3, "Z")
    place(thumb, page.to_3x3() @ curl @ spread @ Matrix.Rotation(math.pi, 3, "Y") @ ctx.r_rest[thumb])


def hold_book(ctx, nod, lift):
    book = bpy.data.objects["Q_Prop_Book"]
    fold_cover(book, 0)
    frame = Matrix.Translation((0, -0.219, 0.515 + 0.055 * lift + 0.004 * nod))
    frame @= Matrix.Rotation(math.radians(-49.0 - 4.0 * lift), 4, "X")
    book.matrix_world = ctx.arm.matrix_world @ frame
    bpy.context.view_layer.update()
    for side, sign in (("L", -1), ("R", 1)):
        _grip(ctx, side, sign, frame @ _leaf(sign), lift)


def fold_cover(book, closed):
    """Move each cover, page block and gilt rule as one rigid leaf."""
    if book.get("fold", 0.0) == closed:
        return
    source = book["open_vertices"]
    split = 8 + (len(book.data.vertices) - 8) // 2
    transforms = [Matrix.Diagonal((1 + 1.4 * closed, 1, 1, 1))]
    transforms.extend(_leaf(s, closed) @ _leaf(s).inverted() for s in (-1, 1))
    for i, v in enumerate(book.data.vertices):
        frame = transforms[0 if i < 8 else 1 if i < split else 2]
        v.co = frame @ Vector(source[i*3:i*3+3])
    book.data.update()
    book["fold"] = closed


REST_COVER = (Matrix.Translation((-0.352, -0.242, 0.546))
              @ Matrix.Rotation(math.radians(-142), 4, "Z")
              @ Matrix.Rotation(math.radians(-76), 4, "X"))
STAND = REST_COVER @ Matrix.Translation((-0.052, 0.067, 0.013)) @ Matrix.Rotation(math.pi, 4, "Y")
REST_BOOK = REST_COVER @ _leaf(-1, 1).inverted()


def make_stand():
    """Matching lectern with a sloped back, a tray and a turned pedestal."""
    from q_actions_core import _cel_mat
    navy = _cel_mat("Prop | Book stand Cover", (0.035, 0.108, 0.26, 1.0))
    brass = _cel_mat("Prop | Book stand Gilt", (0.8, 0.43, 0.10, 1.0))
    oak = _cel_mat("Prop | Book wood Cover", (0.33, 0.128, 0.066, 1.0))
    parts = []

    def finish(obj, mat, radius=0.0015):
        obj.data.materials.append(mat)
        mod = obj.modifiers.new("Rounded edge", "BEVEL")
        mod.width, mod.segments = radius, 3
        parts.append(obj)

    def board(center, size, material):
        bpy.ops.mesh.primitive_cube_add(size=1)
        obj = bpy.context.active_object
        for v in obj.data.vertices:
            v.co = Vector([a*b for a, b in zip(v.co, size)])
        obj.matrix_world = STAND @ Matrix.Translation(center)
        finish(obj, material)

    board((0, 0.00603, 0), (0.135, 0.012, 0.068), oak)
    board((0, -0.016, 0.023), (0.044, 0.032, 0.012), navy)
    board((0, 0.005, -0.034), (0.136, 0.004, 0.003), brass)
    board((0, -0.003, -0.026), (0.090, 0.006, 0.006), brass)
    center = STAND @ Vector((0, 0.008, 0.004))
    h = center.z
    for bottom, top, r1, r2, mat in (
        (0, .015, .088, .086, navy), (.014, .020, .087, .084, brass),
        (.019, .036, .083, .042, oak), (.036, .056, .041, .026, navy),
        (.055, .065, .028, .027, brass), (.064, h-.070, .025, .015, oak),
        (h-.071, h-.065, .020, .020, brass), (h-.066, h-.033, .018, .026, navy),
        (h-.033, h-.025, .028, .030, brass), (h-.026, h, .028, .030, oak),
    ):
        bpy.ops.mesh.primitive_cone_add(vertices=40, radius1=r1, radius2=r2, depth=top-bottom,
                                       location=(center.x, center.y, (top+bottom)/2))
        finish(bpy.context.active_object, mat)
    return parts


def ease(t, start=0.0, end=1.0):
    s = max(0.0, min(1.0, (t - start) / (end - start)))
    return s * s * (3 - 2 * s)


def transfer_frame(close, reach):
    origin = Vector((-0.013 * close, -0.219 - 0.02 * close, 0.570 - 0.027 * close))
    raised = Matrix.Rotation(math.radians(-53 - 6 * close), 4, "X") @ _leaf(-1)
    contact = Vector((-0.1433, 0.0196 - 0.05 * reach, -0.0151))
    travel = min(1, reach / 0.91)
    hand = (origin + raised @ contact).lerp(REST_COVER @ contact, travel)
    hand.z += 0.065 * math.sin(math.pi * reach)
    cover = raised.to_quaternion().slerp(REST_COVER.to_quaternion(), travel).to_matrix().to_4x4()
    cover.translation = hand - cover @ contact
    return cover @ _leaf(-1, close).inverted()


def transfer_book(ctx, t, *, placing):
    from q_actions_core import apply_base_pose, apply_secondary_motion, apply_skirt_drape

    close = 1.0 if placing else ease(t)
    reach = ease(t, 0.0, 0.66) if placing else 0.0
    release = ease(t, 0.68, 0.86) if placing else 0.0
    retreat = ease(t, 0.81, 1) if placing else 0.0
    apply_base_pose(ctx, leg_spread=0.0)
    ctx.rot_world("J_Bip_C_Chest", 5 - 3 * reach, 0, -6 * reach)
    ctx.rot_world("J_Bip_C_Head", 6 + 2 * close - 6 * retreat, 0, 2 - 14 * reach + 12 * retreat)
    for side in ("L", "R"):
        ctx.rot_world("J_Adj_" + side + "_FaceEye", 10 - 10 * retreat)
    apply_skirt_drape(ctx, t, 0.0, 0.0, side_flare=5.5, sway=1.2)
    apply_secondary_motion(ctx, t, hair_amp=1.2, ear_amp=2.0, ribbon_amp=1.8, gravity_drape=5.0)
    ground_reading(ctx, t)
    book = bpy.data.objects["Q_Prop_Book"]
    fold_cover(book, close)
    frame = transfer_frame(close, reach)
    book.matrix_world = ctx.arm.matrix_world @ frame
    bpy.context.view_layer.update()
    for side, sign in (("L", -1), ("R", 1)):
        weight = retreat if side == "L" else ease(close, 0.14, 0.55)
        if weight >= 1:
            continue
        rest = [(b, b.rotation_quaternion.copy()) for b in ctx.p_bones if b.name.startswith("J_Bip_" + side + "_")]
        withdraw = release if side == "L" else ease(close, 0.06, 0.3)
        _grip(ctx, side, sign, frame @ _leaf(sign, close), 1,
              withdraw=withdraw, closing=close, reach=reach)
        for bone, rest_q in rest:
            if weight > 0:
                bone.rotation_quaternion = bone.rotation_quaternion.slerp(rest_q, weight)


def turn_to_idle(ctx, t, degrees):
    """Turn the actual skeleton around two planted shoes. The book stays in world space."""
    from q_actions_core import pose_idle
    bpy.context.view_layer.update()
    initial = {bone.name: bone.rotation_quaternion.copy() for bone in ctx.p_bones}
    initial_hips = ctx.p_bones["J_Bip_C_Hips"].head.copy()
    soles = {s: ctx.p_bones["J_Bip_" + s + "_Foot"].matrix.copy() for s in ("R", "L")}
    pose_idle(ctx, 0)
    phase = ease(t)
    yaw = math.radians(degrees)
    pivot = Vector((0, 0.05, 0))
    turn = Matrix.Translation(pivot) @ Matrix.Rotation(yaw, 4, "Z") @ Matrix.Translation(-pivot)
    for bone in ctx.p_bones:
        bone.rotation_quaternion = initial[bone.name].slerp(bone.rotation_quaternion, phase)
    hips = "J_Bip_C_Hips"
    ctx.rot_world(hips, 0, 0, degrees * phase)
    center = initial_hips.lerp(turn @ initial_hips, phase)
    sway = -0.014 * math.sin(2 * math.pi * t)
    drop = 0.008 * math.sin(math.pi * t)
    center += Vector((sway * math.cos(yaw * phase), sway * math.sin(yaw * phase), -drop))
    ctx.set_hips_world(*(center - ctx.bones[hips].head_local))
    # Lift at the tail base under the skirt as the pelvis dips. Its contact
    # patch sweeps across the floor while both flukes retain their orientation.
    tail = "J_Opt_C_FoxTail1_01"
    ctx.p_bones[tail].location = ctx.r_rest[tail].transposed() @ Vector((0, 0, drop))
    ctx.rot_world("J_Bip_C_Head", 2 * (1 - phase), 0, 9 * math.sin(math.pi * t))
    bpy.context.view_layer.update()
    # The neutral endpoint already matches idle exactly, including the slight
    # bend in each knee. Avoid an arbitrary IK pole as the legs straighten.
    if t >= 1:
        return
    # This rig parents the pleats to the thighs. Preserve their hanging pose
    # in pelvis space or a raised knee will close the rear opening on the tail.
    drape = {bone.name: bone.matrix.copy() for bone in ctx.p_bones
             if "Skirt" in bone.name and bone.parent and "UpperLeg" in bone.parent.name}
    for sign, side in enumerate(("R", "L")):
        u = max(0, min(1, 2 * t - sign))
        prefix = "J_Bip_" + side + "_"
        upper, lower, foot = [prefix + key for key in ("UpperLeg", "LowerLeg", "Foot")]
        sole = soles[side].lerp(turn @ soles[side], ease(u))
        sole[2][3] += 0.024 * math.sin(math.pi * u) ** 2
        start = ctx.p_bones[upper].head.copy()
        axis = sole.translation - start
        a, b, d = ctx.bones[upper].length, ctx.bones[lower].length, axis.length
        if d > a + b + 1e-5:
            raise ValueError(f"Unreachable turning step {side} {d} > {a+b}")
        axis.normalize()
        pole = Vector((math.sin(yaw * phase), -math.cos(yaw * phase), 0))
        pole = (pole - axis * pole.dot(axis)).normalized()
        along = (a*a - b*b + d*d) / (2*d)
        knee = start + along * axis + math.sqrt(max(0, a*a - along*along)) * pole
        for name, direction in ((upper, knee - start), (lower, sole.translation - knee), (foot, None)):
            basis = ctx._pre_rot(name)
            target = (basis.col[1].rotation_difference(direction).to_matrix() @ basis
                      if direction is not None else sole.to_3x3())
            ctx.p_bones[name].rotation_quaternion = (basis.transposed() @ target).to_quaternion()
            ctx.r_cur[name] = target
    bpy.context.view_layer.update()
    for name, frame in drape.items():
        ctx.p_bones[name].matrix = frame
