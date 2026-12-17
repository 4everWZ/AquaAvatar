"""Rebuild the 07 Chibi tail from cross-sections in an isolated Blender process."""
from pathlib import Path
import json
import math
import sys

import bpy
import bmesh
import numpy as np
from mathutils.bvhtree import BVHTree

sys.path.insert(0, str(Path(__file__).resolve().parent))
import q_detail_study as d
import q_tail_study as q
from q_illustration import mix, ramp
from q_actions_qq import WALK_METRES, WALK_ANGLE
from tail_contact import GroundDrag
from check_q_reading import Surface, SKIRTS, check_separation

OUT = q.REPO_ROOT / ".local/reviews/tail-07/chibi"
TAIL = "Aqua Q reference caudal skin"
HIP = "J_Bip_C_Hips"
ROOT_RINGS = 25
VIEWS = {"rear": 180, "side": 90, "front": 0, "angle": 45, "back-angle": 135}
# Central height, half-span, depth centre and radius, swept edge, outer height,
# dorsal rise. Symmetric transverse ribs in mm. The last rib closes the
# dorsal and ventral sheets onto one continuous scalloped edge.
RIBS = [
    (494,  24, 117,  25,   0, 494, 0),
    (486,  35, 133,  42,   0, 486, 0),
    (466,  47, 153,  51,   0, 466, 0),
    (430,  65, 166,  76,   0, 430, 0),
    (386,  78, 184,  88,   0, 386, 0),
    (344,  86, 205,  98,   0, 344, 0),
    (302,  87, 219,  99,   0, 302, 0),
    (263,  85, 230,  96,   0, 263, 0),
    (223,  79, 240,  91,   0, 223, 0),
    (181,  72, 249,  85,   0, 181, 6),
    (151,  68, 259,  80,   0, 151, 17),
    (126,  69, 272,  75,   0, 126, 30),
    (105,  74, 290,  67,   1, 105, 41),
    ( 87,  92, 311,  55,   4,  92, 49),
    ( 72, 129, 332,  40,  11,  82, 55),
    ( 61, 166, 355,  25,  22,  76, 60),
    ( 55, 201, 381,  14,  33,  70, 58),
    ( 52, 218, 413,   8,  44,  39, 55),
    ( 48, 231, 452,   5,  56,  27, 50),
    ( 38, 240, 494,   3,  73,  16, 39),
    ( 37, 247, 539,   0,  92,   6, 0),
]
SEG = 256
STEPS = 5


def smooth(x):
    u = np.clip(x, 0, 1)
    return u*u*(3-2*u)


def ribs(rows_mm=RIBS):
    src = np.array(rows_mm, dtype=float)
    rows = []
    for i in range(len(src)-1):
        a, b = src[i:i+2]
        delta = (b-src[i-1])/2 if i else b-a
        final = (src[i+2]-a)/2 if i+2 < len(src) else b-a
        for t in np.arange(STEPS)/STEPS:
            rows.append(a + t*delta + t*t*(3*(b-a)-2*delta-final)
                        + t**3*(2*(a-b)+delta+final))
    return np.array(rows + [src[-1]])


def edge_height(s):
    return 34*np.exp(-s/.132) + 9*np.exp(-((s-.78)/.19)**2) + 3


def bearing(z):
    """Round the loaded ventral surface gently onto the floor."""
    strip = np.clip(z / 9, 0, 1)
    return np.where(z < 9, 9*strip**2*(2-strip), z)


def tip_lift(x_mm, y_mm):
    """Roll just the unsupported diagonal edge. The last loaded vertex is at 486.95 mm."""
    outer = .75*y_mm + .25*np.abs(x_mm)
    return 29*smooth((outer-487)/48)


def form():
    zc, w, mid, depth, sweep, ze, rise = ribs().T[:, :, None]
    if np.any(np.diff(mid[:, 0]) <= 0):
        raise ValueError("Centreline bends back toward the heels")
    theta = np.arange(SEG)[None, :] * math.tau / SEG
    u, v = np.cos(theta), np.sin(theta)
    s = abs(u)
    x = w*u
    y = mid + depth*v + sweep*s**2
    # Rotate the section normals from horizontal at the pelvis to vertical
    # along the floor. The flukes spread after the suspended part turns.
    z = zc + (ze-zc)*s*s + rise*v
    z += smooth((mid-387)/152)*(edge_height(s)-37+31*s*s)
    broad = smooth((mid-322)/112)
    lobe = np.exp(-((s-.54)/.36)**2)
    z += broad*(.36*lobe*rise*v)
    z += smooth((mid-317)/56)*29*np.exp(-(s/.145)**2)*smooth((539-mid)/69)*np.maximum(-v, 0)
    z -= broad*9*np.exp(-(s/.18)**2)*np.maximum(v, 0)
    y += broad*27*np.sin(math.pi*s)
    z += 18*np.exp(-(s/.147)**2)*smooth((mid-258)/66)*smooth((539-mid)/75)*(1-.85*smooth(v))
    ridge = 16*np.exp(-((s-.415)/.34)**2) - 21*np.exp(-(s/.219)**2)
    z += smooth((mid-309)/73)*smooth((539-mid)/91)*ridge*smooth((v+.015)/.65)
    z = bearing(z - 5.6*smooth((z-160)/130))
    curl = tip_lift(x, y)
    if np.any((z <= .001) & (curl > 0)):
        raise ValueError("Tip curl removed a load-bearing vertex")
    z += curl
    return close_ribs(x, y, z)


def close_ribs(x, y, z):
    rows = len(z)
    # Share the boundary vertex IDs. No seam, overlap, or separate ball joint.
    grid = np.arange(rows*SEG).reshape((rows, SEG))
    grid[-1, SEG//2+1:] = grid[-1, SEG//2-1:0:-1]
    count = (rows-1)*SEG + SEG//2 + 1
    faces = []
    for i in range(rows-1):
        for j in range(SEG):
            k = (j+1) % SEG
            faces.append((grid[i, j], grid[i+1, j], grid[i+1, k], grid[i, k]))
    faces.append(tuple(grid[0]))
    xyz = np.stack([x, y, z], axis=-1).reshape(-1, 3)[:count] / 1000
    return xyz, faces, grid


def paint(mesh, pts):
    x, y, raised = pts.T
    # Keep the pale edge and streamlines on the same material points as the tip lifts.
    z = raised - tip_lift(x*1000, y*1000)/1000
    s = np.abs(x)
    nx, ny, nz = np.array([v.normal[:] for v in mesh.vertices]).T

    def tint(base, rgb, mask):
        return base + np.clip(mask, 0, 1)[:, None]*(np.array(rgb)-base)

    f = smooth((.165-z)/.090)
    blue = np.tile((.012, .038, .42), (len(pts), 1))
    color = tint(blue, (.020, .085, .78), .84*(1-nx**2))
    color = tint(color, (.012, .058, .63), smooth((.32-z)/.12)*.6)
    # Paint the underside by rib angle so its white stripe does not run
    # across the flukes when the stock bends backwards.
    front = -np.sin(math.tau*np.arange(len(pts))/SEG)
    pale = smooth((front-.05)/.57)*smooth((z-.066)/.12)*smooth((.49-z)/.085)
    pale = np.maximum(pale, .45*smooth((-nz-.50)/.50)*f*smooth((front+.12)/.75))
    color = tint(color, (.66, .77, 1.03), pale)
    flow = (.096-z)/.086 + .05*s/.245
    color = tint(color, (.115, .535, 1.), f*smooth(flow))
    color = tint(color, (.48, .85, 1.04), f*smooth((flow-.85)/.25))
    rim = bearing(edge_height(s / .247))
    distance = abs(z - rim/1000) + np.maximum(0, .538 + .092*(s/.247)**2 + .027*np.sin(math.pi*s/.247)-y)
    color = tint(color, (1.05, 1.2, 1.35), smooth((.005-distance)/.004))
    # Lines converge at the narrowest cross-section and follow the sweep.
    arc = 7.2*s / (.64 + 1.1*y)
    line = np.exp(-np.square(np.sin(arc*8.5)/.16))
    color = tint(color, (.62, .88, 1.), f*line*smooth((.115-z)/.052)*.22)
    dash = np.maximum(0.0, 1 - np.abs((z-.33)/.061-np.rint((z-.33)/.061))*2.8)
    spark = smooth((dash - s/.005)*1.85)*smooth((z-.15)/.066)*smooth((.47-z)/.10)
    color = tint(color, (.23, .55, 1.), spark*.67*(ny > 0))
    add_blue_material(mesh, color)


def add_blue_material(mesh, color, name="Q07"):
    colors = np.column_stack((color, np.ones(len(color))))
    attr = mesh.color_attributes.new(name + " blue wash", "FLOAT_COLOR", "POINT")
    attr.data.foreach_set("color", colors.astype(np.float32).ravel())
    mat = bpy.data.materials.new(name + " | deep cobalt, sky and nacre")
    mat.pass_index = 6
    tree = mat.node_tree
    tree.nodes.clear()
    src = tree.nodes.new("ShaderNodeVertexColor")
    src.layer_name = attr.name
    n = tree.nodes.new("ShaderNodeNewGeometry")
    dot = tree.nodes.new("ShaderNodeVectorMath")
    dot.operation = "DOT_PRODUCT"
    tree.links.new(n.outputs["Normal"], dot.inputs[0])
    dot.inputs[1].default_value = (.35, .53, .84)
    light = mix(tree, ramp(tree, dot.outputs["Value"], -.65, .86), (.61, .78, .99), (1.12, 1.09, 1.04))
    result = mix(tree, 1, src.outputs["Color"], light, "MULTIPLY")
    emit = tree.nodes.new("ShaderNodeEmission")
    tree.links.new(result, emit.inputs["Color"])
    out = tree.nodes.new("ShaderNodeOutputMaterial")
    tree.links.new(emit.outputs[0], out.inputs[0])
    mesh.materials.append(mat)


def replace_tail(shape=form, painter=paint, name="Q07"):
    old = bpy.data.objects[TAIL]
    old.name = name + " | parked 03 tail"
    old.hide_viewport = old.hide_render = True
    rest, faces, grid = shape()
    mesh = bpy.data.meshes.new(name + " | continuous caudal sweep")
    mesh.from_pydata(rest.tolist(),[], faces)
    bm = bmesh.new()
    bm.from_mesh(mesh)
    bmesh.ops.recalc_face_normals(bm, faces=list(bm.faces))
    if not all(e.is_manifold for e in bm.edges):
        raise ValueError("Open tail")
    bm.to_mesh(mesh)
    bm.free()
    for p in mesh.polygons:
        p.use_smooth = True
    mesh.update()
    painter(mesh, rest)
    obj = bpy.data.objects.new(TAIL, mesh)
    bpy.context.scene.collection.objects.link(obj)
    for side, sign in (("L", 1), ("R", -1)):
        group = obj.vertex_groups.new(name="Q fluke."+side)
        ids = np.where((rest[:, 0]*sign > 0) & (rest[:, 2] < .142))[0]
        group.add(ids.tolist(), 1.0, "REPLACE")
    obj.vertex_groups.new(name=name + " stock").add(np.where(rest[:, 2]>=.142)[0].tolist(), 1.0, "REPLACE")
    return obj, rest, grid


def fit_dress(scene, body):
    # Restore the calves. The master's rear cleanup removes only part of the stockings.
    ng = body.modifiers["Q cleanup redundant rear dress and bow"].node_group
    ndel = next(n for n in ng.nodes if n.type == "DELETE_GEOMETRY")
    xyz = next(n for n in ng.nodes if n.bl_idname == "ShaderNodeSeparateXYZ")

    def compare(op, val):
        n = ng.nodes.new("FunctionNodeCompare")
        n.operation = op
        n.inputs["B"].default_value = val
        ng.links.new(xyz.outputs["Z"], n.inputs["A"])
        return n.outputs["Result"]

    def combine(op, src1, src2):
        n = ng.nodes.new("FunctionNodeBooleanMath")
        n.operation = op
        ng.links.new(src1, n.inputs[0])
        ng.links.new(src2, n.inputs[1])
        return n.outputs[0]

    band = combine("AND", compare("LESS_THAN", .344), compare("GREATER_THAN", .098))
    cloth = ng.nodes.new("GeometryNodeMaterialSelection")
    cloth.inputs["Material"].default_value = bpy.data.materials["N00_010_01_Onepiece_00_CLOTH_01"]
    selection = combine("OR", ndel.inputs["Selection"].links[0].from_socket,
                     combine("AND", cloth.outputs["Selection"], band))
    ng.links.new(selection, ndel.inputs["Selection"])
    for obj in bpy.data.objects:
        if obj.name.startswith(("Ivory bow center wrap", "Ivory rear satin bow loop")):
            for v in obj.data.vertices:
                v.co.z += .011
            obj.data.update()
    fill = bpy.data.lights.new("Q07 | back softbox", "AREA")
    fill.energy = 155
    fill.size = 2.0
    lamp = bpy.data.objects.new(fill.name, fill)
    scene.collection.objects.link(lamp)
    lamp.location = (.45, 1.92, 1.55)
    lamp.rotation_euler = (d.Vector((0, 0, .56))-lamp.location).to_track_quat("-Z", "Y").to_euler()


def gusset(arm):
    """Line the opening behind the stock with a pleated, hips-bound insert."""
    navy = d.porcelain()
    navy.name = "Q07 | pleated navy"
    col = next(n for n in navy.node_tree.nodes if n.type == "MIX")
    col.inputs[6].default_value = (.010, .019, .080, 1)
    col.inputs[7].default_value = (.042, .075, .24, 1)
    pearl = d.porcelain()

    def cloth(u, v):
        x = (2*u-1)
        wave = math.cos(6*x*math.pi)
        return (.176*x, .074+.041*v+.004*wave-.009*x*x, .389-.147*v+.003*wave)

    def pleat(u, v):
        x, y, z = cloth(u, 1)
        return (x, y-.01+.008*v, z+.005-(.030+.004*math.sin(10*math.pi*u))*v)

    def belt(u, v):
        t = (2*u-1)*math.pi*.58
        depth = np.interp(v, [0, .33, .54, .76, .90, 1], [.061, .097, .126, .118, .078, .052])
        rise = .0194*math.exp(-(math.sin(t)/.56)**8)
        depth = max(depth, .122*math.exp(-(math.sin(t)/.70)**6)*smooth(v/.57))
        return (.112*math.sin(t), depth*math.cos(t), .574-(.100-rise)*v)

    d.organza(arm, "skirt lining", HIP, navy, 10, 88, cloth)
    d.organza(arm, "pleated underskirt", HIP, pearl, 5, 88, pleat)
    d.organza(arm, "sash", HIP, navy, 21, 54, belt)


def check_trim(tree, deps):
    parts = ("Ivory rear ribbon swallowtail", "Ivory rear ribbon swallowtail.001",
             "Ivory bow center wrap", "Q05 skirt lining", "Q05 pleated underskirt", "Q05 sash")
    for name in parts:
        check_separation(tree, Surface(bpy.data.objects[name], deps).physical_tree(), "tail/" + name)


def check_standing(tail, body):
    deps = bpy.context.evaluated_depsgraph_get()
    tree = Surface(tail, deps).tree()
    skin = Surface(body, deps)
    check_separation(tree, tree, "tail self-intersection")
    for part in ("Body_00_SKIN", "Shoes_01_CLOTH"):
        check_separation(tree, skin.tree(skin.faces(part)), "tail/" + part)
    for name in SKIRTS:
        check_separation(tree, Surface(bpy.data.objects[name], deps).physical_tree(), "tail/" + name)
    check_trim(tree, deps)


def set_stride(ctx, props, body, i):
    q.apply_clip_frame(ctx, props, "walk", i)
    # The action builder initializes expression keys, including our extra fit keys.
    for name in ("sleeve ease", "curl and volume"):
        body.data.shape_keys.key_blocks[d.PREFIX + name].value = 1
    bpy.context.view_layer.update()


def contact_report(surface, rest):
    """Sum only evaluated triangles fully supported on the world XY floor."""
    tri = surface.triangles
    xyz = surface.points
    if xyz[:, 2].min() < -1.e-6:
        raise ValueError("Fluke passed through the floor")
    tips = xyz[[rest[:, 0].argmin(), rest[:, 0].argmax()], 2] * 1000
    if not np.all((tips >= 32) & (tips <= 37)):
        raise ValueError(f"Unsupported tip profile changed: {tips}")
    return footprint(xyz, tri, rest, 25800, 234)


def footprint(xyz, tri, rest, min_area, min_span):
    loaded = tri[(abs(xyz[tri, 2]) < 1.e-6).all(axis=1)]
    result = []
    for sign in (1, -1):
        patch = loaded[(sign*rest[loaded, 0] > 0).all(axis=1)]
        if not len(patch):
            raise ValueError("Missing load-bearing triangles")
        a, b, c = xyz[patch].transpose(1, 0, 2)
        areas = -np.cross(b-a, c-a)[:, 2]/2
        area = float(areas.sum()*1.e6)
        span = float(np.ptp(xyz[patch, 1])*1000)
        if areas.min() < -1.e-10 or area < min_area or span < min_span:
            raise ValueError(f"Bad support {sign}: {area} mm², {span} mm, {areas.min()}")
        result.append(dict(area_mm2=area, depth_mm=span, faces=len(patch)))
    return result


def drag_weight(rest):
    return smooth((.304-rest[:, 2])/.17)


def dragging(ctx, arm, props, body, hip, origin):
    # Read the actual moving pelvis throughout the clip. The lower stock is
    # loaded by its rotating anchor, not by an authored sine on the flukes.
    anchors = []
    for i in range(q.N):
        set_stride(ctx, props, body, i)
        delta = np.array(hip.matrix @ origin)
        anchor = (delta-np.eye(4)) @ np.array([0., .128, .29, 1.])
        anchors.append(anchor[:2])
    solver = GroundDrag()
    for index in range(-4*q.N+1, q.N+1):
        local = anchors[index % q.N]
        velocity = (local-anchors[(index-1) % q.N])*q.N
        velocity[1] -= WALK_METRES
        dx, dy = solver.step(velocity, 1/q.N)
        if index >= 0:
            yield dict(dx_m=float(dx), dy_m=float(dy), sticking=bool(solver.sticking),
                       travel_m=WALK_METRES*index/q.N, anchor_m=local.tolist(),
                       velocity_m_s=[float(x) for x in solver.velocity],
                       px_per_m=q.DESIGN_SIZE*math.sin(math.radians(WALK_ANGLE))/q.ORTHO_SCALE)


def walk_checks(ctx, arm, props, scene, body, tail, rest, grid):
    hip = arm.pose.bones[HIP]
    origin = hip.matrix.inverted()
    z = rest[:, 2]
    blend = drag_weight(rest)[:, None]
    states = list(dragging(ctx, arm, props, body, hip, origin))
    poses, reports, anchors = [], [], {}
    ids = [grid[-1, SEG//4], grid[-1, 0], grid[-1, SEG//2]]
    for i in range(q.N+1):
        set_stride(ctx, props, body, i)
        # Keep a short trailing arc under a rotating pelvis. The edge can slide
        # in the ground plane but cannot acquire roll or lift during a stride.
        delta = np.array(hip.matrix @ origin)
        stem = rest @ delta[:3,:3].T + delta[:3, 3]
        state = states[i]
        fins = rest.copy()
        fins[:, :2] += np.array(state["anchor_m"]) + [state["dx_m"], state["dy_m"]]
        pose = (1-blend)*stem+blend*fins
        # The bow drops farther than the hip through weight transfer. Match
        # its actual bottom and ease the lateral correction only above the slit.
        knot = Surface(bpy.data.objects["Ivory bow center wrap"], bpy.context.evaluated_depsgraph_get())
        pin = (knot.points.min(axis=0)+knot.points.max(axis=0))/2
        pin[2] = knot.points[:, 2].min()-.004
        pin[1] -= .003
        correction = pin - pose[grid[0]].mean(axis=0)
        pose[:, 1:] += smooth((z-.285)/.204)[:, None]*correction[1:]
        pose[:, 0] += smooth((z-.428)/.064)*correction[0]
        seat_root(body, arm, pose)
        set_world(tail, pose)
        gaps = clearance(body, arm, tail)
        deps = bpy.context.evaluated_depsgraph_get()
        surface = Surface(tail, deps)
        tree = surface.tree()
        check_trim(tree, deps)
        check_separation(tree, tree, "tail self-intersection")
        cam = scene.camera
        q.point_camera(cam, q.clip_angle(q.CLIPS_SPEC["walk"]), tuple(q.CAM_TARGET), q.ORTHO_SCALE)
        bpy.context.view_layer.update()
        anchors, floor, _ = q.verify_frame(ctx, cam, q.walk_sample(arm, cam, i / q.N), i, anchors)
        d.camera_at(scene, 52)
        report = q.check_fork(rest, pose, surface.triangles, ids, cam, rest)
        report.update(**state, support=contact_report(surface, rest), index=i, floor_mm=float(floor), root_clearance_mm=gaps,
                      notch_height_mm=float(pose[ids[0], 2] * 1000),
                      notch_y_mm=float(pose[ids[0], 1] * 1000),
                      tip_height_mm=[float(pose[j, 2] * 1000) for j in ids[1:]],
                      lateral_mm=float(pose[ids[0], 0] * 1000))
        reports.append(report)
        poses.append(pose)
        print("CHECK", i, round(report["normal_dot"], 3), round(float(floor), 4), flush=True)

    if not np.allclose(poses[0], poses[-1], atol=1e-5):
        raise ValueError("Tail does not close")
    OUT.mkdir(exist_ok=True, parents=True)
    (OUT / "geometry.json").write_text(json.dumps(reports, indent=2), encoding="utf-8")
    if "--motion" not in sys.argv:
        return
    scene.render.use_persistent_data = True
    scene.render.resolution_x = scene.render.resolution_y = 1152
    scene.cycles.samples = 32
    for i, pose in enumerate(poses[:-1]):
        set_stride(ctx, props, body, i)
        set_world(tail, pose)
        d.camera_at(scene, 52)
        q.render_file(scene, OUT / "motion-source" / f"{i:02d}.png")
    scene.render.use_persistent_data = False


def anchor(tail, arm):
    bone = arm.pose.bones[HIP]
    constraint = tail.constraints.new("CHILD_OF")
    constraint.name = "Q07 | pelvic attachment"
    constraint.target = arm
    constraint.subtarget = HIP
    constraint.inverse_matrix = (arm.matrix_world @ bone.matrix).inverted()
    bpy.context.view_layer.update()


def set_world(tail, points):
    # The bound object already follows the pelvis. Compensate that transform
    # when writing the world-space grounded solution to the local mesh.
    inverse = np.asarray(tail.matrix_world.inverted())
    local = points @ inverse[:3, :3].T + inverse[:3, 3]
    q.put(tail.data, local)


def verify_attachment(tail, arm):
    constraint = tail.constraints["Q07 | pelvic attachment"]
    if constraint.target != arm or constraint.subtarget != HIP or constraint.influence != 1:
        raise ValueError("Pelvic constraint is missing or inactive")
    bone = arm.pose.bones[HIP]
    before = bone.location.copy()
    saved = arm.matrix_world @ bone.head
    point = tail.data.vertices[SEG*14+3*SEG//4].co
    start = tail.matrix_world @ point
    try:
        bone.location.x += .010
        bpy.context.view_layer.update()
        shift = (arm.matrix_world @ bone.head) - saved
        offset = (tail.matrix_world @ point) - start
        if shift.length < .0099 or (shift-offset).length > 1e-6:
            raise ValueError("Lost pelvic tracking")
        print("Pelvis and root translation mm", shift.length*1000, offset.length*1000)
    finally:
        bone.location = before
        bpy.context.view_layer.update()


def seat_root(body, arm, points):
    """Shape the hidden ventral root against the evaluated back of the pelvis."""
    skin = Surface(body, bpy.context.evaluated_depsgraph_get())
    surface = skin.tree(skin.faces("Body_00_SKIN"))
    hip = np.array(arm.matrix_world @ arm.pose.bones[HIP].head)
    # The waist tie translates further than the sacrum during a stride.
    # Recenter the buried rings without pulling on the free flukes.
    z = points[:, 2] - hip[2]
    cross = points[:ROOT_RINGS*SEG].reshape(ROOT_RINGS, SEG, 3)
    shifted = cross[:, :, 0].mean(axis=1) - hip[0]
    height = cross[:, :, 2] - hip[2]
    cross[:, :, 0] -= shifted[:, None]*smooth((height+.045)/.03)*smooth((.042-height)/.023)
    x = points[:, 0] - hip[0]
    inward = -np.sin(math.tau*np.arange(len(points))/SEG)
    span = smooth((.052-abs(x))/.033)
    band = smooth((z+.041)/.029)*smooth((.038-z)/.026)
    mask = span*band*smooth((inward-.15)/.31)
    for index in np.flatnonzero(mask > 0):
        px, py, pz = points[index]
        hit = surface.ray_cast((px, .288, pz), (0, -1, 0), .3)[0]
        if hit is None:
            raise ValueError(f"Missing posterior contact {points[index]}")
        points[index, 1] += mask[index]*(hit.y+.00065-py)

    # Ray samples align individual vertices. Check between samples too, and
    # back off only intersecting contact triangles, never the whole stock.
    indices = np.arange(SEG * ROOT_RINGS).reshape((ROOT_RINGS, SEG))
    a = indices[:-1, :-1].ravel()
    triangles = np.concatenate((np.stack((a, a+SEG, a+SEG+1), axis=1),
                                np.stack((a, a+SEG+1, a+1), axis=1)))
    candidate = triangles[(mask[triangles] > 0).any(axis=1)]
    for _ in range(8):
        hull = BVHTree.FromPolygons(points[:SEG*ROOT_RINGS].tolist(), candidate.tolist(), all_triangles=True)
        pairs = hull.overlap(surface)
        if not pairs:
            break
        bad = np.unique(candidate[[face for face, _ in pairs]])
        points[bad, 1] += .0004


def clearance(body, arm, tail):
    deps = bpy.context.evaluated_depsgraph_get()
    skin = Surface(body, deps)
    surface = skin.tree(skin.faces("Body_00_SKIN"))
    fin = Surface(tail, deps).tree()
    hx, _, hz = arm.matrix_world @ arm.pose.bones[HIP].head
    samples = []
    for z in (-.006, 0, .006):
        for x in (-.012, 0, .012):
            a = surface.ray_cast((hx+x, .288, hz+z), (0, -1, 0), .3)[0]
            b = fin.ray_cast((hx+x, .005, hz+z), (0, 1, 0), .3)[0]
            if a is None or b is None:
                raise ValueError("Lost contact at pelvis")
            samples.append((b.y-a.y)*1000)
    if min(samples) <= 0 or max(samples) > 1.5:
        raise ValueError(f"Out-of-range caudal clearance: {samples}")
    return np.round(samples, 3).tolist()


def pulse():
    solver = GroundDrag()
    for frame in range(61):
        velocity = (0., -WALK_METRES if 6 <= frame < 23 else 0.)
        force = (11. if 28 <= frame < 34 else 0., 0.)
        x, y = solver.step(velocity, 1/30, force)
        yield dict(frame=frame+1, dx_m=x, dy_m=y, sticking=solver.sticking,
                   velocity_m_s=solver.velocity, target_m_s=velocity, force_N=force)


def key_demo(scene, tail, rest, seated):
    """Editable, planar drag axes. Keep the pelvis anchor and contact plane fixed."""
    tail.shape_key_add(name="Basis", from_mix=False)
    scene.render.fps = 30
    scene.frame_start, scene.frame_end = 1, 61
    states = list(pulse())
    for axis, (name, span) in enumerate((("dx_m", .07), ("dy_m", .05))):
        key = tail.shape_key_add(name="Q07 | " + name, from_mix=False)
        key.slider_min = -1.
        xyz = seated.copy()
        xyz[:, axis] += span*drag_weight(rest)
        key.data.foreach_set("co", xyz.astype(np.float32).ravel())
        for state in states:
            key.value = state[name]/span
            key.keyframe_insert(data_path="value", frame=state["frame"])
    scene.frame_set(1)
    (OUT / "impulse.json").write_text(json.dumps(states, indent=2), encoding="utf-8")


def verify_demo(tail, body):
    """Read the actual driven mesh after reopening, including static friction."""
    scene = bpy.context.scene
    scene.frame_set(1)
    rest = Surface(tail, bpy.context.evaluated_depsgraph_get()).points
    states = list(pulse())
    extreme = {max(states, key=lambda s: abs(s[k]))["frame"] for k in ("dx_m", "dy_m")}
    for state in states:
        scene.frame_set(state["frame"])
        actual = Surface(tail, bpy.context.evaluated_depsgraph_get())
        expected = rest.copy()
        expected[:, :2] += drag_weight(rest)[:, None]*np.array([state["dx_m"], state["dy_m"]])
        if np.max(abs(actual.points-expected)) > 1.e-6:
            raise ValueError(f"Lost independent tail drive at frame {scene.frame_current}")
        contact_report(actual, rest)
        if scene.frame_current in extreme:
            check_standing(tail, body)
    if not states[-1]["sticking"] or states[-1]["velocity_m_s"] != (0., 0.):
        raise ValueError("Tail failed to rest")
    scene.frame_set(1)
    print("Driven contact frames", len(states), "peak frames", sorted(extreme))


def root_views(scene, dst, draft=False):
    """Render the dressed waist with identical framing from three directions."""
    w, h, samples = scene.render.resolution_x, scene.render.resolution_y, scene.cycles.samples
    scene.render.resolution_x, scene.render.resolution_y = (704, 528) if draft else (1152, 864)
    scene.cycles.samples = 8 if draft else 40
    for name, angle in (("side", 90), ("angle", 135), ("rear", 180)):
        q.point_camera(scene.camera, angle, (0.0, .115, .418), .66)
        bpy.context.view_layer.update()
        q.render_file(scene, dst / ("root-" + name + ".png"))
    scene.render.resolution_x, scene.render.resolution_y, scene.cycles.samples = w, h, samples


def build_character(shape=form, painter=paint, name="Q07"):
    bpy.ops.wm.open_mainfile(filepath=str(q.REPO_ROOT / ".local/sprite-build/q/aqua_q_master.blend"))
    arm = bpy.data.objects["Prefab rig | 171 ordered original bind matrices"]
    body = bpy.data.objects["Mzkagami | Original full body, with native vertex IDs"]
    arm.animation_data_clear()
    ctx = q.PoseCtx(arm, body)
    scene = bpy.context.scene
    props = q.ensure_props(arm)
    shadow = q.ensure_shadow_plane()
    q.configure_fast_cycles(scene)
    q.setup_inner_lineart_compositor(scene)
    q.illustrate(scene, body, production=True)
    q.apply_clip_frame(ctx, props, "idle", 0)
    q.set_shadow_visible(shadow, "idle", 0)
    fit_dress(scene, body)
    gusset(arm)
    d.tailoring(body)
    d.locks(body)
    d.flounces(arm)
    tail, rest, grid = replace_tail(shape, painter, name)
    bpy.context.view_layer.update()
    seated = rest.copy()
    seat_root(body, arm, seated)
    anchor(tail, arm)
    set_world(tail, seated)
    verify_attachment(tail, arm)
    print("Standing clearance mm", clearance(body, arm, tail), flush=True)
    check_standing(tail, body)
    return scene, ctx, arm, props, body, tail, rest, grid, seated


def main():
    if not bpy.app.background:
        raise RuntimeError("Separate background Blender required")
    args = sys.argv[sys.argv.index("--") + 1:] if "--" in sys.argv else []
    if len(args) != 1 or args[0] not in {"--views", "--draft", "--verify-saved", "--check", "--motion"}:
        raise ValueError("Specify one of --views, --draft, --verify-saved, --check, --motion")
    if "--verify-saved" in sys.argv:
        bpy.ops.wm.open_mainfile(filepath=str(OUT / "chibi.blend"))
        body = bpy.data.objects["Mzkagami | Original full body, with native vertex IDs"]
        tail = bpy.data.objects[TAIL]
        arm = bpy.data.objects["Prefab rig | 171 ordered original bind matrices"]
        verify_attachment(tail, arm)
        verify_demo(tail, body)
        check_standing(tail, body)
        gaps = clearance(body, arm, tail)
        (OUT / "root-contact.json").write_text(json.dumps(gaps), encoding="utf-8")
        print("Reopened clearance mm", gaps, flush=True)
        missing = [i.name for i in bpy.data.images if i.source == "FILE" and i.filepath
                   and not i.packed_file and not Path(bpy.path.abspath(i.filepath)).is_file()]
        if missing:
            raise ValueError(f"Missing images: {missing}")
        notch = form()[2][-1, SEG//4]
        print("Saved Chibi 07 mesh", len(tail.data.vertices), "vertices",
              "notch in mm", tuple(round(x*1000, 3) for x in tail.data.vertices[notch].co), flush=True)
        return
    scene, ctx, arm, props, body, tail, rest, grid, seated = build_character()
    support = contact_report(Surface(tail, bpy.context.evaluated_depsgraph_get()), rest)
    print("Standing footprint", support, flush=True)
    if "--check" in sys.argv or "--motion" in sys.argv:
        walk_checks(ctx, arm, props, scene, body, tail, rest, grid)
        return
    scene.render.use_persistent_data = True
    draft = "--draft" in sys.argv
    dst = OUT / "draft" if draft else OUT
    if draft:
        scene.render.resolution_x = scene.render.resolution_y = 704
        scene.cycles.samples = 8
    root_views(scene, dst, draft)
    for name, angle in VIEWS.items():
        q.point_camera(scene.camera, angle, tuple(q.CAM_TARGET), q.ORTHO_SCALE)
        bpy.context.view_layer.update()
        q.render_file(scene, dst/(name+".png"))
    scene.render.use_persistent_data = False
    if not draft:
        key_demo(scene, tail, rest, seated)
        bpy.ops.wm.save_as_mainfile(filepath=str(OUT / "chibi.blend"), copy=True)


if __name__ == "__main__":
    main()
