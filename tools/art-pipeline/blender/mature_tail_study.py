"""A local, non-destructive Mature test. Animate attention and caudal balance.

Load the original Mature blend, work on the in-memory scene and render to a
separate review directory. No asset packaging or host changes.
"""
import argparse
import json
import math
import sys
from pathlib import Path

import bpy
import numpy as np
from bpy_extras.object_utils import world_to_camera_view
from mathutils import Matrix, Vector

RIG = "Aqua | Mature character rig"
TAIL = "Aqua Mature | Pelvis-to-flukes"
CHAIN = [f"Aqua_caudal_{i:02d}" for i in range(1, 8)]
LEAVES = ["Aqua_fluke.L", "Aqua_fluke.R"]
FPS = 30
END = 75
FACE_KEYS = ("EA_blink", "EA_happy_mouth", "EA_aa", "EA_brow_happy")


def hair(name):
    return name.startswith("DS_hair_") and name.endswith(("_01", "_02", "_03", "_04"))


def rot(axis, degrees):
    return Matrix.Rotation(math.radians(degrees), 3, axis)


def ease(t, start, end):
    u = min(1, max(0, (t-start)/(end-start)))
    return u*u*(3-2*u)


def wave(t, start, peak, end):
    return ease(t, start, peak) - ease(t, peak, end)


def vertices(mesh, graph):
    ev = mesh.evaluated_get(graph)
    xyz = np.empty(3*len(ev.data.vertices), dtype=np.float32)
    ev.data.vertices.foreach_get("co", xyz)
    m = np.asarray(ev.matrix_world, dtype=np.float64)
    return xyz.reshape(-1, 3) @ m[:3, :3].T + m[:3, 3]


def pose(rig, face, t, basis, stretch_adjust=0, *, drive_tail=True):
    bones = rig.pose.bones
    def turn(name, delta, scale=1):
        b = bones[name]
        m = b.bone.matrix_local.to_3x3()
        b.rotation_quaternion = (m.transposed() @ delta @ m).to_quaternion() @ basis[name]
        b.scale.y = scale

    look = ease(t, 7, 23) - .62*ease(t, 50, 72)
    torso = ease(t, 11, 30) - .64*ease(t, 52, 74)
    nod = wave(t, 31, 39, 47)
    settle = wave(t, 20, 26, 34)
    breath = math.sin(math.pi*2*t/75)
    turn("spine", rot("Y", -2.0*torso) @ rot("Z", 2.5*torso))
    turn("chest", rot("Z", 4*torso) @ rot("X", .6*breath-1.4*nod))
    turn("neck", rot("Z", 6*look) @ rot("X", 2*look-3*nod))
    turn("head", rot("Z", 14*look+2*settle) @ rot("Y", 4*look) @ rot("X", 2*look-4*nod))
    for name in basis:
        if hair(name):
            lag = int(name[-1])
            swing = wave(t-lag*1.6, 7, 17, 27) - .45*wave(t-lag*1.6, 19, 28, 37)
            swing -= .62*wave(t-lag*1.3, 50, 62, 74)
            turn(name, rot("Z",-2.5*swing) @ rot("Y", 1.7*swing))
    face["EA_blink"].value = max(wave(t, 6, 8, 11), wave(t, 49, 51, 55))
    face["EA_happy_mouth"].value = .31+.54*look
    face["EA_aa"].value = .025+.31*wave(t,26,30,36)+.15*wave(t,35,38,43)
    face["EA_brow_happy"].value = .32*look

    if not drive_tail:
        return 0.

    # Each target orientation is relative to the original armature, so
    # twists do not add up down the chain. The tips follow a few beats late.
    angles = []
    for i, bend in enumerate([0, 1.5, 7, 20, 26, 15, 0]):
        a = t-1.65*i
        sweep = .55 + .48*ease(a, 10, 32) + .062*wave(a, 28, 34, 44) - .24*ease(a, 48, 65)
        angles.append(rot("Z", (13-7*sweep)*i/6) @ rot("Y", -bend*sweep))
    # A lateral arc shortens the vertical reach. Spread the small length
    # correction across flexible links instead of folding the flukes upright.
    axis = [bones[n].bone.tail_local-bones[n].bone.head_local for n in CHAIN]
    rotated = [d@v for d,v in zip(angles,axis)]
    dz = sum(v.z-u.z for v,u in zip(rotated,axis))
    extension = (dz+.00265/rig.scale.z+stretch_adjust) / -sum(v.z for v in rotated[1:6])
    prev = Matrix.Identity(3)
    for i,(name,angle) in enumerate(zip(CHAIN,angles)):
        turn(name, prev.transposed() @ angle, 1+extension if 1<=i<=5 else 1)
        prev = angle
    turn(LEAVES[0],rot("Y",-3.9*wave(t,18,29,42)+.8*wave(t,43,46,51)))
    turn(LEAVES[1],rot("Y",2.7*wave(t,27,37,47)))
    return extension


def grounded_pose(rig, tail, face, f, basis):
    # Solve from the evaluated skin. The bone tips are above the actual soles.
    pose(rig, face, f, basis)
    points = vertices(tail, bpy.context.evaluated_depsgraph_get())
    correction = (points[:, 2].min() - .0003) / rig.scale.z
    stretch = pose(rig, face, f, basis, correction)
    return stretch, vertices(tail, bpy.context.evaluated_depsgraph_get())


def key_pose(rig, face, f):
    for b in rig.pose.bones:
        if b.name in ("spine", "chest", "neck", "head", *CHAIN, *LEAVES) or hair(b.name):
            b.keyframe_insert("rotation_quaternion", frame=f, group=b.name)
        if b.name in CHAIN[1:6]:
            b.keyframe_insert("scale", frame=f, group=b.name)
    for name in FACE_KEYS:
        face[name].keyframe_insert("value", frame=f)


def camera(scene, azimuth, ortho=False, height=1.72, distance=4.0):
    cam=bpy.data.objects.new("Study | fixed lens",bpy.data.cameras.new("Study perspective"))
    scene.collection.objects.link(cam)
    scene.camera=cam
    a=math.radians(azimuth)
    target=Vector((.096,.04,.795))
    if ortho:
        target=Vector((0, .08, .82))
        height=target.z
        cam.data.type="ORTHO"
        cam.data.ortho_scale=1.95
    cam.location=target+Vector((math.sin(a)*distance,-math.cos(a)*distance,height-target.z))
    cam.rotation_euler=(target-cam.location).to_track_quat("-Z","Y").to_euler()
    cam.data.sensor_fit="VERTICAL"
    cam.data.sensor_height=24
    cam.data.lens=24*(target-cam.location).length/2.10
    return cam


def setup(scene, look, width, samples, original=False, gpu=False):
    scene.frame_set(1)
    rig=bpy.data.objects[RIG]
    tail=bpy.data.objects[TAIL]
    keys=bpy.data.objects["Head"].data.shape_keys
    for obj in (rig,keys):
        if obj.animation_data and any(not tr.mute for tr in obj.animation_data.nla_tracks):
            raise ValueError("An active NLA track needs review")
        if obj.animation_data:
            obj.animation_data.action=None
    for name in CHAIN+LEAVES:
        rig.data.bones[name].inherit_scale='NONE'
    sys.path.insert(0,str(Path(__file__).resolve().parent))
    if not original:
        from mature_caudal import build
        build(tail,CHAIN,LEAVES)
    if gpu:
        from q_actions import configure_fast_cycles
        configure_fast_cycles(scene)
    else:
        scene.cycles.device="CPU"
    if look:
        from mature_look import apply_look
        apply_look(scene)

    scene.render.fps=FPS
    scene.render.fps_base=1
    scene.frame_start=1
    scene.frame_end=END
    scene.render.resolution_x=width
    scene.render.resolution_y=width*3//2
    scene.render.resolution_percentage=100
    scene.render.use_border=False
    scene.render.use_sequencer=False
    scene.render.film_transparent=True
    scene.render.dither_intensity=0
    scene.render.use_freestyle=False
    scene.render.use_compositing=look
    scene.render.use_persistent_data=True
    scene.render.image_settings.file_format='PNG'
    scene.render.image_settings.color_mode='RGBA'
    scene.render.image_settings.color_depth='8'
    scene.cycles.samples=samples
    scene.cycles.seed=0
    scene.cycles.use_animated_seed=False
    scene.cycles.use_adaptive_sampling=False
    scene.cycles.use_denoising=False
    return rig,tail,keys.key_blocks,{b.name:b.rotation_quaternion.copy() for b in rig.pose.bones}


def contact_plane():
    from model_render import ensure_shadow_plane
    ground = ensure_shadow_plane()
    ground.name = "Study | shoe and fluke contact"
    ground.scale = (1.6, 1.6, 1)
    for node in ground.active_material.node_tree.nodes:
        if node.type == "MAP_RANGE" and node.inputs["From Max"].default_value == .5:
            node.inputs["From Min"].default_value = .62
            node.inputs["From Max"].default_value = .84
        elif node.type == "AMBIENT_OCCLUSION":
            node.samples = 20
            node.inputs["Distance"].default_value = .145
    return ground


def main():
    if not bpy.app.background:
        raise RuntimeError("Use an isolated background Blender process")
    p=argparse.ArgumentParser()
    p.add_argument("--out",type=Path,required=True)
    p.add_argument("--width",type=int,default=400)
    p.add_argument("--samples",type=int,default=8)
    p.add_argument("--angles",nargs="+",type=float,default=[32])
    p.add_argument("--frames",nargs="+",type=int,default=list(range(1,END+1)))
    p.add_argument("--look",action="store_true")
    p.add_argument("--no-render",action="store_true")
    p.add_argument("--save", action="store_true", help="Save a keyed review copy")
    p.add_argument("--gpu", action="store_true")
    p.add_argument("--original", action="store_true", help="Retain the original tail")
    p.add_argument("--rest", action="store_true", help="No attention pose or grounding")
    p.add_argument("--ortho", action="store_true")
    args=p.parse_args(sys.argv[sys.argv.index("--")+1:])
    out=args.out.resolve()
    if not any(out.is_relative_to(Path(__file__).resolve().parents[3] / d)
               for d in (".local/reviews", "tmp")):
        p.error("Keep review output in .local/reviews or tmp")
    if args.width < 16 or args.samples < 1 or not all(1 <= f <= END for f in args.frames):
        p.error("Invalid dimensions, sample count or frame")
    if args.original and not args.rest:
        p.error("The original geometry has no compatible ground solve. Compare at rest.")
    if args.save and (args.rest or len(args.angles) != 1 or args.frames != list(range(1, END+1))):
        p.error("Baking needs the full animated range and one camera")
    out.mkdir(parents=True,exist_ok=True)
    s=bpy.context.scene
    rig,tail,face,basis=setup(s,args.look,args.width,args.samples,args.original,args.gpu)
    if not args.ortho:
        contact_plane()
    for angle in args.angles:
        cam=camera(s,angle,args.ortho)
        report=[]
        for f in args.frames:
            s.frame_set(f)
            if args.rest:
                stretch=0
                v=vertices(tail,bpy.context.evaluated_depsgraph_get())
            else:
                stretch,v=grounded_pose(rig,tail,face,f,basis)
            if args.save:
                key_pose(rig,face,f)
            tips=[rig.matrix_world @ rig.pose.bones[n].tail for n in LEAVES]
            uv=[list(world_to_camera_view(s,cam,u)) for u in tips]
            report.append(dict(frame=f,stretch=stretch,ground=v[:,2].min(),
                               tips=[list(u) for u in tips],uv=uv))
            if not args.no_render:
                s.render.filepath=str(out/f"{int(angle)}-{f:03d}.png")
                bpy.ops.render.render(write_still=True)
        (out/f"{int(angle)}.json").write_text(json.dumps(report),encoding="utf8")
    if args.save:
        s.frame_set(1)
        s.render.filepath="//renders/"
        bpy.ops.wm.save_as_mainfile(filepath=str(out/"Aqua-Mature-tail-04.blend"),
                                    copy=True, compress=True)

if __name__=="__main__":
    main()
