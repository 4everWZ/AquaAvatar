"""Q08 static sculpture. Use Blender in background with --draft, --views or --verify-saved."""
from pathlib import Path
import json
import math
import sys

import bpy
import numpy as np
from mathutils import Vector

sys.path.insert(0, str(Path(__file__).resolve().parent))
import q_tail_06 as base
from q_tail_06 import q, Surface, smooth, SEG

OUT = q.REPO_ROOT / ".local/reviews/tail-08/chibi"
VIEWS = {"hero": (120, 8), "back-angle": (135, 0), "rear": (180, 0),
         "side": (90, 0), "angle": (45, 0), "front": (0, 0)}
# Same socket and waist opening as Q07. Roll the section through the bend
# before increasing the lateral span. Each station is defined in millimetres.
SECTIONS = base.RIBS[:6] + [
    (302,  87, 222, 100,   0, 302, 0),
    (263,  81, 239,  96,   0, 263, 0),
    (224,  72, 255,  88,   0, 224, 1),
    (189,  63, 268,  77,   0, 189, 6),
    (159,  56, 278,  68,   0, 159, 13),
    (134,  54, 288,  59,   0, 134, 22),
    (113,  61, 301,  49,   0, 115, 32),
    ( 99,  83, 315,  42,   0, 106, 40),
    ( 86, 123, 329,  34,   0,  96, 51),
    ( 72, 163, 344,  26,   0,  83, 57),
    ( 58, 199, 358,  18,   0,  65, 60),
    ( 47, 222, 371,  12,   0,  50, 53),
    ( 37, 239, 382,   8,   0,  36, 41),
    ( 28, 250, 392,   3,   0,  26, 27),
    ( 19, 254, 402,   0,   0,  19, 0),
]


def station():
    zc, w, mid, depth, _, outer, rise = base.ribs(SECTIONS).T[:, :, None]
    theta = np.arange(SEG)[None, :] * math.tau / SEG
    u, v = np.cos(theta), np.sin(theta)
    s = abs(u)
    broad = smooth((mid-289)/90)
    close = smooth((mid-345)/57)
    x = w*u
    y = mid + depth*v + broad*(41*(1-np.exp(-s/.17)) - 32*s**4)
    z = zc + (outer-zc)*s**2 + rise*v
    # Rounded contact pads on the lower side of each lobe, a central split,
    # and two separate convex shoulder lines.
    notch = np.exp(-(s/.23)**2)
    crest = np.exp(-((s-.46)/.29)**2)
    z += broad*15*crest*v*rise/60
    z += broad*notch*(31-18*v*rise/60)
    z += broad*(22*np.exp(-((s-.79)/.21)**2)-12)*close
    z += broad*5*s**4
    ridge = 17*np.exp(-((abs(x)-112)/67)**2) - 18*np.exp(-(x/60)**2)
    z += ridge*smooth((v+.02)/.85)*smooth((mid-277)/63)*smooth((402-mid)/53)
    z = base.bearing(z-5.6*smooth((z-160)/130))
    # The fan turns as a unit in its own horizontal plane.
    turn = math.radians(23)*smooth((mid-254)/63)
    y += 21*smooth((mid-263)/91)
    pivot = 380
    xx = x*np.cos(turn) + (y-pivot)*np.sin(turn)
    yy = pivot - x*np.sin(turn) + (y-pivot)*np.cos(turn)
    return xx, yy, z, x, v, mid


def form():
    return base.close_ribs(*station()[:3])


def paint(mesh, pts):
    _, _, _, x, v, mid = station()
    x, v, mid = [a.ravel()[:len(pts)] for a in np.broadcast_arrays(x, v, mid)]
    z = pts[:, 2]*1000
    nx, ny, _ = np.array([a.normal[:] for a in mesh.vertices]).T
    color = np.tile((.011, .037, .39), (len(pts), 1))

    def tint(rgb, mask):
        color[:] += np.clip(mask, 0, 1)[:, None]*(np.array(rgb)-color)

    tint((.025, .077, .73), .77*(1-nx*nx))
    tint((.64, .79, 1.05), smooth((-v-.045)/.62)*smooth((z-60)/123)*smooth((490-z)/88))
    fan = smooth((mid-287)/70)
    tint((.13, .36, .94), fan*smooth((125-z)/111))
    tint((.35, .62, 1.04), fan*smooth((51-z)/49))
    tint((.46, .74, 1.18), smooth((mid-397)/5)*.49)
    tint((.037, .093, .53), fan*smooth((-v-.03)/.59)*.8)
    run = np.clip(121-z, 0, 108)
    streak = abs(x)-.34*run-.0062*run*run
    brush = np.exp(-((streak-65)/4.5)**2) + .65*np.exp(-((streak-112)/5.5)**2)
    tint((.45, .76, 1.05), fan*brush*.22*smooth((v+.1)/.45)*np.sin(math.pi*run/108)**2)
    fold = np.exp(-((abs(x)-z*.38)/19)**2)
    tint((.24, .54, 1.12), fan*fold*.19*smooth((v+.15)/.45))
    mark = np.maximum(0., 1-np.abs((z-331)/59-np.rint((z-331)/59))*2.8)
    tint((.25, .58, 1.), smooth((mark-abs(x)/5)*1.8)*smooth((z-167)/59)*smooth((461-z)/95)*(ny>0)*.7)
    base.add_blue_material(mesh, color, "Q08")
    # A cool grazing edge makes the pale underside legible on a light backdrop.
    tree = mesh.materials[-1].node_tree
    geo = next(n for n in tree.nodes if n.type == "NEW_GEOMETRY")
    facing = tree.nodes.new("ShaderNodeVectorMath")
    facing.operation = "DOT_PRODUCT"
    tree.links.new(geo.outputs["Normal"], facing.inputs[0])
    tree.links.new(geo.outputs["Incoming"], facing.inputs[1])
    edge = base.ramp(tree, facing.outputs["Value"], .045, .32, .92, 0.)
    emit = next(n for n in tree.nodes if n.type == "EMISSION")
    src = emit.inputs["Color"].links[0].from_socket
    ink = base.mix(tree, edge, src, (.008, .019, .136))
    tree.links.new(ink, emit.inputs["Color"])


def camera(scene, azimuth, elevation):
    a, b = math.radians(azimuth), math.radians(elevation)
    axis = Vector((math.sin(a)*math.cos(b), -math.cos(a)*math.cos(b), math.sin(b)))
    camera = scene.camera
    camera.location = q.CAM_TARGET + 6.3*axis
    camera.rotation_euler = (-axis).to_track_quat("-Z", "Y").to_euler()
    camera.data.type = "ORTHO"
    camera.data.ortho_scale = q.ORTHO_SCALE
    bpy.context.view_layer.update()


def image_gap(path, projected):
    """Measure the negative space in the final PNG. Ignore translucent floor shadows."""
    image = bpy.data.images.load(str(path), check_existing=False)
    try:
        w, h = image.size
        pixels = np.empty(w*h*4, dtype=np.float32)
        image.pixels.foreach_get(pixels)
        opaque = pixels.reshape(h, w, 4)[::-1, :, 3] > .5
    finally:
        bpy.data.images.remove(image)
    if opaque[[0, -1], :].any() or opaque[:, [0, -1]].any():
        raise ValueError(f"Clipped {path.name}")
    notch, near, far = np.rint(projected[:, 0]*w/q.DESIGN_SIZE).astype(int)
    left, right = sorted((near, far))
    radius = (right-left)//8
    if min(notch-left, right-notch) < 2*radius:
        raise ValueError(f"One lobe disappears in {path.name}")
    bottom = h-1-np.argmax(opaque[::-1], axis=0)
    bottom[~opaque.any(axis=0)] = -1
    center = notch-radius+np.argmin(bottom[notch-radius:notch+radius])
    first = int(bottom[left:center].max())
    second = int(bottom[center:right].max())
    height = min(first, second)-int(bottom[center])
    y = int(bottom[center])+height//2
    a = np.flatnonzero(opaque[y, :center])
    b = np.flatnonzero(opaque[y, center:])
    width = int(center+b[0]-a[-1]-1) if len(a) and len(b) else 0
    if min(width, height) < w/128:
        raise ValueError(f"Masked fluke split in {path.name}: {width} by {height}")
    return dict(tip_span_px=int(right-left), gap_height_px=height, half_height_width_px=width)


def inspect_mesh(tail, body, arm, grid):
    skin = Surface(tail, bpy.context.evaluated_depsgraph_get())
    pts = skin.points
    if pts[:, 2].min() < -1.e-6:
        raise ValueError("Tail below contact plane")
    # The last row welds both sides. Test corresponding material points
    # from the spread to the row before the welded edge, in world space.
    pairs = grid[15*base.STEPS:-1]
    upper = pairs[:, 1:SEG//2]
    lower = pairs[:, -1:SEG//2:-1]
    thickness = (pts[upper, 2]-pts[lower, 2])*1000
    if thickness.min() <= 0:
        raise ValueError("Reversed lobe surfaces")
    # At each lobe, compare winding on both sides of the fan. Exclude
    # curved side walls and the sharp crease where upper and lower sheets meet.
    a, b, c = pts[skin.triangles].transpose(1, 0, 2)
    normals = np.cross(b-a, c-a)
    zone = np.arange(SEG//10, SEG//5)
    zone = np.r_[zone, SEG//2-zone]
    crowns = grid[16*base.STEPS:18*base.STEPS, zone]
    soles = grid[16*base.STEPS:18*base.STEPS, SEG-zone]
    dorsal = normals[np.isin(skin.triangles, crowns).all(axis=1), 2]
    ventral = normals[np.isin(skin.triangles, soles).all(axis=1), 2]
    if not len(dorsal) or not len(ventral) or dorsal.min() <= 0 or ventral.max() >= 0:
        raise ValueError(f"Reversed fluke normals {len(dorsal)} {len(ventral)} {dorsal.min()} {ventral.max()}")
    ids = grid[-1, [SEG//4, 0, SEG//2]]
    notch, left, right = pts[ids]
    if min(left[2], right[2]) <= 0 or notch[2] < max(left[2], right[2]):
        raise ValueError("Lost the central split")
    return dict(root_mm=base.clearance(body, arm, tail),
                support=base.footprint(pts, skin.triangles, pts, 3500, 45),
                span_mm=float(np.linalg.norm(left-right)*1000),
                split_and_tips_mm=np.round(pts[ids].astype(float)*1000, 3).tolist(),
                checked_normals=len(dorsal)+len(ventral), pairs=int(thickness.size),
                min_pair_height_mm=float(thickness.min())), pts[ids]


def verify_saved():
    bpy.ops.wm.open_mainfile(filepath=str(OUT / "chibi.blend"))
    body = bpy.data.objects["Mzkagami | Original full body, with native vertex IDs"]
    tail = bpy.data.objects[base.TAIL]
    arm = bpy.data.objects["Prefab rig | 171 ordered original bind matrices"]
    base.verify_attachment(tail, arm)
    base.check_standing(tail, body)
    report, landmarks = inspect_mesh(tail, body, arm, form()[2])
    missing = [i.name for i in bpy.data.images if i.source == "FILE" and i.filepath
               and not i.packed_file and not Path(bpy.path.abspath(i.filepath)).is_file()]
    if missing:
        raise ValueError(f"Missing textures: {missing}")
    for name in ("hero", "back-angle", "rear"):
        camera(bpy.context.scene, *VIEWS[name])
        report[name] = image_gap(OUT / (name+".png"), q.screen(bpy.context.scene.camera, landmarks))
    (OUT / "geometry.json").write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(json.dumps(report), flush=True)


def main():
    if not bpy.app.background:
        raise RuntimeError("Isolated Blender required")
    args = sys.argv[sys.argv.index("--")+1:] if "--" in sys.argv else []
    if args == ["--verify-saved"]:
        verify_saved()
        return
    if args not in (["--draft"], ["--views"]):
        raise ValueError("Choose --draft, --views or --verify-saved")
    draft = args == ["--draft"]
    scene, _, arm, _, body, tail, _, grid, _ = base.build_character(form, paint, "Q08")
    dst = OUT / "draft" if draft else OUT
    dst.mkdir(parents=True, exist_ok=True)
    report, _ = inspect_mesh(tail, body, arm, grid)
    print("CONTACT", report["support"], flush=True)
    if draft:
        scene.render.resolution_x = scene.render.resolution_y = 800
        scene.cycles.samples = 8
    scene.render.use_persistent_data = True
    base.root_views(scene, dst, draft)
    for name, angles in VIEWS.items():
        camera(scene, *angles)
        q.render_file(scene, dst / (name+".png"))
    scene.render.use_persistent_data = False
    if not draft:
        camera(scene, *VIEWS["hero"])
        bpy.ops.wm.save_as_mainfile(filepath=str(dst/"chibi.blend"), copy=True)


if __name__ == "__main__":
    main()
