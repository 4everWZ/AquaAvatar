"""Q clip registry, dispatcher, and Step 2A Hero Gate sheet renderer."""

from __future__ import annotations

import math
import subprocess
import sys
from pathlib import Path

import bpy
from mathutils import Vector

BLENDER_DIR = Path(__file__).resolve().parent
REPO_ROOT = BLENDER_DIR.parents[2]
if str(BLENDER_DIR) not in sys.path:
    sys.path.insert(0, str(BLENDER_DIR))

from q_actions_core import CORE_BUILDERS, PoseCtx, ensure_props, set_prop_visible  # noqa: E402
from q_actions_qq import QQ_BUILDERS, WALK_ANGLE, WALK_FPS  # noqa: E402

CLIPS_SPEC: dict[str, dict] = {
    "idle": {"frames": 16, "fps": 5, "loop": True, "facing": "front", "mirrorable": False, "faceOverlay": "full", "faceView": "front", "hero_idx": 4},
    "thinking": {"frames": 12, "fps": 6, "loop": True, "facing": "front", "mirrorable": False, "faceOverlay": "full", "faceView": "front", "hero_idx": 3},
    "listening": {"frames": 12, "fps": 6, "loop": True, "facing": "front", "mirrorable": False, "faceOverlay": "full", "faceView": "front", "hero_idx": 3},
    "speaking": {"frames": 12, "fps": 8, "loop": True, "facing": "front", "mirrorable": False, "faceOverlay": "full", "faceView": "front", "hero_idx": 3},
    "working": {"frames": 12, "fps": 8, "loop": True, "facing": "front", "mirrorable": False, "faceOverlay": "full", "faceView": "front", "hero_idx": 3},
    "success": {"frames": 12, "fps": 12, "loop": False, "facing": "front", "mirrorable": False, "faceOverlay": "none", "faceView": None, "hero_idx": 5},
    "pet_head": {"frames": 10, "fps": 10, "loop": True, "facing": "front", "mirrorable": False, "faceOverlay": "none", "faceView": None, "hero_idx": 2},
    "poke_body": {"frames": 10, "fps": 12, "loop": False, "facing": "front", "mirrorable": False, "faceOverlay": "none", "faceView": None, "hero_idx": 4},
    "tap_tail": {"frames": 12, "fps": 12, "loop": False, "facing": "three_quarter", "mirrorable": True, "faceOverlay": "none", "faceView": None, "hero_idx": 5},
    "drag_dangle": {"frames": 10, "fps": 12, "loop": True, "facing": "front", "mirrorable": False, "faceOverlay": "none", "faceView": None, "hero_idx": 2},
    "nap": {"frames": 10, "fps": 6, "loop": True, "facing": "three_quarter", "mirrorable": True, "faceOverlay": "none", "faceView": None, "hero_idx": 2},
    "walk": {"frames": WALK_FPS, "fps": WALK_FPS, "loop": True, "facing": "three_quarter", "angle": WALK_ANGLE, "mirrorable": True, "faceOverlay": "none", "faceView": None, "hero_idx": 7},
    "sit": {"frames": 12, "fps": 8, "loop": True, "facing": "front", "mirrorable": False, "faceOverlay": "full", "faceView": "front", "hero_idx": 3},
    "eat": {"frames": 12, "fps": 10, "loop": True, "facing": "front", "mirrorable": False, "faceOverlay": "none", "faceView": None, "hero_idx": 3},
    "read": {"frames": 12, "fps": 8, "loop": True, "facing": "three_quarter", "mirrorable": False, "faceOverlay": "full", "faceView": "reading", "hero_idx": 3},
    "sulk": {"frames": 10, "fps": 8, "loop": True, "facing": "front", "mirrorable": False, "faceOverlay": "none", "faceView": None, "hero_idx": 2},
    "sit_in": {"frames": 4, "fps": 10, "loop": False, "facing": "front", "mirrorable": False, "faceOverlay": "none", "faceView": None, "hero_idx": 2},
    "sit_out": {"frames": 4, "fps": 10, "loop": False, "facing": "front", "mirrorable": False, "faceOverlay": "none", "faceView": None, "hero_idx": 1},
    "nap_in": {"frames": 4, "fps": 10, "loop": False, "facing": "three_quarter", "mirrorable": True, "faceOverlay": "none", "faceView": None, "hero_idx": 2},
    "nap_out": {"frames": 4, "fps": 10, "loop": False, "facing": "three_quarter", "mirrorable": True, "faceOverlay": "none", "faceView": None, "hero_idx": 1},
    "read_in": {"frames": 4, "fps": 10, "loop": False, "facing": "three_quarter", "mirrorable": False, "faceOverlay": "none", "faceView": None, "hero_idx": 2},
    "read_out": {"frames": 8, "fps": 10, "loop": False, "facing": "three_quarter", "mirrorable": False, "faceOverlay": "none", "faceView": None, "hero_idx": 4},
    "put_book": {"frames": 28, "fps": 10, "loop": False, "facing": "three_quarter", "mirrorable": False, "faceOverlay": "none", "faceView": None, "hero_idx": 11},
    "eat_in": {"frames": 4, "fps": 10, "loop": False, "facing": "front", "mirrorable": False, "faceOverlay": "none", "faceView": None, "hero_idx": 2},
    "eat_out": {"frames": 4, "fps": 10, "loop": False, "facing": "front", "mirrorable": False, "faceOverlay": "none", "faceView": None, "hero_idx": 1},
}

CLIP_ORDER = tuple(CLIPS_SPEC.keys())
ALL_BUILDERS = {**CORE_BUILDERS, **QQ_BUILDERS}
for _tc in ("sit", "nap", "read", "eat"):
    def _mk_trans(target_id: str, is_in: bool):
        def _fn(ctx: PoseCtx, t: float):
            s = t * t * (3.0 - 2.0 * t)
            w = s if is_in else (1.0 - s)
            if target_id == "read":
                # Interpolate the prop, then solve the wrists at both contact points.
                QQ_BUILDERS["read"](ctx, 0.0, lift=w)
                return

            def snap(fn):
                fn(ctx, 0.0)
                bones = {pb.name: (pb.location.copy(), pb.rotation_quaternion.copy()) for pb in ctx.p_bones}
                sk = {kb.name: kb.value for kb in ctx.mzk.data.shape_keys.key_blocks} if ctx.mzk.data.shape_keys else {}
                return bones, sk
            b0, s0 = snap(CORE_BUILDERS["idle"])
            b1, s1 = snap(QQ_BUILDERS[target_id])
            ctx.reset()
            for pb in ctx.p_bones:
                l0, q0 = b0[pb.name]
                l1, q1 = b1[pb.name]
                pb.location = l0.lerp(l1, w)
                pb.rotation_mode = "QUATERNION"
                pb.rotation_quaternion = q0.slerp(q1, w)
            if ctx.mzk.data.shape_keys:
                for kb in ctx.mzk.data.shape_keys.key_blocks:
                    kb.value = s0[kb.name] * (1.0 - w) + s1[kb.name] * w
            ctx.clamp_floor(0.0, include_tail=(target_id in ("sit", "nap")), include_body=(target_id == "nap"))
        return _fn
    ALL_BUILDERS[f"{_tc}_in"] = _mk_trans(_tc, True)
    ALL_BUILDERS[f"{_tc}_out"] = _mk_trans(_tc, False)
FACING_ANGLES = {"front": 0.0, "three_quarter": 38.0, "side": 90.0, "back": 180.0}


def clip_angle(spec):
    return spec.get("angle", FACING_ANGLES[spec["facing"]])

HERO_TILE_PY = r'''
import json
from pathlib import Path
from PIL import Image, ImageChops, ImageDraw, ImageFilter

out_dir = Path(r"{OUT_DIR}")
raw_dir = out_dir / "hero_raw"

def contour_512(p: Path) -> Image.Image:
    im = Image.open(p).convert("RGBA")
    mask64 = im.getchannel("A").point(lambda a: 255 if a > 64 else 0)
    rgb = Image.composite(im.convert("RGB"), Image.new("RGB", im.size, (0, 0, 0)), mask64)
    mr, mg, mb = (c.filter(ImageFilter.MaxFilter(5)) for c in rgb.split())
    a = im.getchannel("A")
    ring = ImageChops.subtract(a.filter(ImageFilter.MaxFilter(5)), a)
    skin_m = Image.eval(ImageChops.subtract(mr, mb), lambda v: 255 if v > 22 else 0)
    skin_m = ImageChops.darker(skin_m, Image.eval(mr, lambda v: 255 if v > 190 else 0))
    spread = ImageChops.subtract(ImageChops.lighter(ImageChops.lighter(mr, mg), mb), ImageChops.darker(ImageChops.darker(mr, mg), mb))
    white_m = ImageChops.darker(Image.eval(ImageChops.darker(ImageChops.darker(mr, mg), mb), lambda v: 255 if v > 155 else 0),
                                Image.eval(spread, lambda v: 255 if v < 68 else 0))
    ink = Image.new("RGB", im.size, (18, 26, 64))
    ink = Image.composite(Image.new("RGB", im.size, (104, 118, 174)), ink, white_m)
    ink = Image.composite(Image.new("RGB", im.size, (118, 72, 58)), ink, skin_m)
    outline = Image.merge("RGBA", (*ink.split(), ring.point(lambda v: min(230, v))))
    return Image.alpha_composite(outline, im).resize((512, 512), Image.Resampling.LANCZOS)

def make_grid(items, cols, dst):
    rows = (len(items) + cols - 1) // cols
    sheet = Image.new("RGB", (512 * cols, 512 * rows), (246, 249, 255))
    draw = ImageDraw.Draw(sheet)
    for i, (label, path) in enumerate(items):
        r, c = divmod(i, cols)
        tile = Image.new("RGBA", (512, 512), (246, 249, 255, 255))
        tile.alpha_composite(contour_512(path))
        sheet.paste(tile.convert("RGB"), (c * 512, r * 512))
        draw.text((c * 512 + 12, r * 512 + 10), label, fill=(20, 30, 70))
    sheet.save(out_dir / dst)

clips = json.loads(r"""{HERO_JSON}""")
make_grid([(f"{cid} (f{idx}, {fac})", raw_dir / f"hero_{cid}.png") for cid, idx, fac in clips], 4, "actions_hero_16.png")
angles = json.loads(r"""{ANG_JSON}""")
make_grid([(f"{cid} | {ang}", raw_dir / f"ang_{cid}_{ang}.png") for cid in angles for ang in ("front", "three_quarter", "side")], 3, "actions_hero_angles.png")
print("HERO_SHEETS_OK")
'''


def configure_fast_cycles(sc):
    prefs = bpy.context.preferences.addons["cycles"].preferences
    sc.render.engine = "CYCLES"
    try:
        prefs.compute_device_type = "CUDA"
        prefs.get_devices()
        has_cuda = any(d.type == "CUDA" for d in prefs.devices)
        if has_cuda:
            for d in prefs.devices:
                d.use = d.type == "CUDA"
            sc.cycles.device = "GPU"
        else:
            sc.cycles.device = "CPU"
    except Exception:
        sc.cycles.device = "CPU"
    sc.cycles.samples = 12
    sc.cycles.use_denoising = False
    sc.cycles.max_bounces = 0
    sc.cycles.diffuse_bounces = 0
    sc.cycles.glossy_bounces = 0
    sc.cycles.transmission_bounces = 0
    sc.cycles.volume_bounces = 0
    sc.cycles.transparent_max_bounces = 32
    sc.render.resolution_x = sc.render.resolution_y = 1024
    sc.render.resolution_percentage = 100
    sc.render.film_transparent = True
    sc.view_settings.view_transform = "Standard"
    sc.view_settings.look = "None"
    sc.render.image_settings.file_format = "PNG"
    sc.render.image_settings.color_mode = "RGBA"


def point_camera(cam, ang_deg: float, target=(0.0, 0.05, 0.67), ortho_scale: float = 1.56):
    rad = math.radians(ang_deg)
    cam.location = Vector((target[0] + 4.0 * math.sin(rad), target[1] - 4.0 * math.cos(rad), target[2]))
    cam.rotation_euler = (Vector(target) - cam.location).to_track_quat("-Z", "Y").to_euler()
    cam.data.type = "ORTHO"
    cam.data.ortho_scale = ortho_scale


def apply_clip_frame(ctx: PoseCtx, props: dict, clip_id: str, frame_idx: int):
    spec = CLIPS_SPEC[clip_id]
    # The master's back-of-dress cleanup uses a spatial cutoff. During a
    # stride it would delete the stocking on whichever leg moves behind it.
    # Evaluate that mask on the rest mesh, preserving the other clips' stack.
    mods = ctx.mzk.modifiers
    cleanup = mods.find("Q cleanup redundant rear dress and bow")
    if clip_id == "walk" and cleanup > 0:
        ctx.cleanup_index = cleanup
        mods.move(cleanup, 0)
    elif clip_id != "walk" and ctx.cleanup_index is not None:
        mods.move(cleanup, ctx.cleanup_index)
        ctx.cleanup_index = None
    n = spec["frames"]
    t = (frame_idx / float(n)) if spec["loop"] else (frame_idx / float(max(1, n - 1)))
    active_prop = "cookie" if clip_id.startswith("eat") else ("book" if clip_id.startswith("read") or clip_id == "put_book" else None)
    set_prop_visible(props, active_prop)
    if clip_id in ("read_out", "put_book"):
        from q_reading import transfer_book
        if clip_id == "put_book":
            transfer_book(ctx, min(1.0, frame_idx / 15), placing=True)
            if frame_idx > 15:
                from q_reading import turn_to_idle
                turn_to_idle(ctx, (frame_idx - 15) / (n - 16), FACING_ANGLES[spec["facing"]])
        else:
            transfer_book(ctx, t, placing=False)
        return
    ALL_BUILDERS[clip_id](ctx, t)


def render_hero_gate():
    import json

    out_dir = REPO_ROOT / ".local" / "sprite-build" / "q"
    raw_dir = out_dir / "hero_raw"
    raw_dir.mkdir(parents=True, exist_ok=True)
    bpy.ops.wm.open_mainfile(filepath=str(out_dir / "aqua_q_master.blend"))
    sc = bpy.context.scene
    configure_fast_cycles(sc)

    arm = bpy.data.objects["Prefab rig | 171 ordered original bind matrices"]
    mzk = bpy.data.objects["Mzkagami | Original full body, with native vertex IDs"]
    arm.animation_data_clear()
    ctx, props = PoseCtx(arm, mzk), ensure_props(arm)

    hero_meta = []
    for cid in CLIP_ORDER:
        spec = CLIPS_SPEC[cid]
        idx = spec["hero_idx"]
        apply_clip_frame(ctx, props, cid, idx)
        point_camera(sc.camera, clip_angle(spec))
        sc.render.filepath = str(raw_dir / f"hero_{cid}.png")
        bpy.ops.render.render(write_still=True)
        hero_meta.append([cid, idx, spec["facing"]])

    ang_clips = ["sit", "walk", "nap", "tap_tail", "drag_dangle"]
    for cid in ang_clips:
        apply_clip_frame(ctx, props, cid, CLIPS_SPEC[cid]["hero_idx"])
        for ang in ("front", "three_quarter", "side"):
            point_camera(sc.camera, FACING_ANGLES[ang])
            sc.render.filepath = str(raw_dir / f"ang_{cid}_{ang}.png")
            bpy.ops.render.render(write_still=True)

    py_src = HERO_TILE_PY.replace("{OUT_DIR}", str(out_dir)).replace("{HERO_JSON}", json.dumps(hero_meta)).replace("{ANG_JSON}", json.dumps(ang_clips))
    subprocess.run(
        ["uv", "run", "--project", str(REPO_ROOT / "tools" / "art-pipeline"), "--locked", "--offline", "python", "-"],
        input=py_src, text=True, check=True,
    )


if __name__ == "__main__":
    render_hero_gate()
