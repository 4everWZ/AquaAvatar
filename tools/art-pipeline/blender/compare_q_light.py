"""Compare the same Q performances in Cycles. Run in a disposable background process.

blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P tools/art-pipeline/blender/compare_q_light.py -- --name q-light

No changes are saved to the source scene or the runtime pack. Keep the local
1024px masters and the diffuse layer so a highlight can be checked in isolation.
"""

from __future__ import annotations

import argparse
import json
import re
import subprocess
import sys
import time
from pathlib import Path

import bpy

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from bake_sprites import (  # noqa: E402
    CAM_TARGET, CLIPS_SPEC, FACING_ANGLES, ORTHO_SCALE, REPO_ROOT, PoseCtx,
    apply_clip_frame, configure_fast_cycles, ensure_props, ensure_shadow_plane,
    point_camera, render_file, set_shadow_visible, setup_inner_lineart_compositor,
)
from q_repair_and_npr import MASTER_BLEND  # noqa: E402


def shots(probe):
    groups = ("idle", "read_in", "read", "read_out", "sit_in", "walk")
    for clip in groups:
        spec = CLIPS_SPEC[clip]
        if probe and clip not in ("idle", "read", "sit_in"):
            continue
        indices = [spec["hero_idx"]] if clip == "idle" or probe else range(spec["frames"])
        for index in indices:
            yield {"clip": clip, "frame": index, "key": f"{clip}_{index:03d}",
                   "fps": spec["fps"], "angle": FACING_ANGLES[spec["facing"]]}


def compare(root, takes, current):
    bpy.ops.wm.open_mainfile(filepath=str(MASTER_BLEND))
    sc = bpy.context.scene
    shadow = ensure_shadow_plane()
    configure_fast_cycles(sc)
    sc.render.use_persistent_data = True
    arm = bpy.data.objects["Prefab rig | 171 ordered original bind matrices"]
    mzk = bpy.data.objects["Mzkagami | Original full body, with native vertex IDs"]
    arm.animation_data_clear()
    ctx, props = PoseCtx(arm, mzk), ensure_props(arm)
    if current:
        setup_inner_lineart_compositor(sc)
    else:
        from q_illustration import illustrate
        capture = illustrate(sc, mzk)
    started = time.perf_counter()
    for take in takes:
        key, clip, index = take["key"], take["clip"], take["frame"]
        apply_clip_frame(ctx, props, clip, index)
        set_shadow_visible(shadow, clip, index)
        point_camera(sc.camera, take["angle"], tuple(CAM_TARGET), ORTHO_SCALE)
        if current:
            render_file(sc, root / "current" / f"{key}.png")
        else:
            capture(root, key)
        print(f"{key} {time.perf_counter() - started:.2f}s", flush=True)
    sc.render.use_persistent_data = False


def main():
    if not bpy.app.background:
        raise RuntimeError("Use a separate background process.")
    parser = argparse.ArgumentParser()
    parser.add_argument("--name", required=True)
    parser.add_argument("--probe", action="store_true", help="Compare three stills only")
    args = parser.parse_args(sys.argv[sys.argv.index("--") + 1:])
    if not re.fullmatch("[a-z0-9_-]+", args.name):
        parser.error("Use a simple local review name.")
    root = REPO_ROOT / ".local" / "reviews" / args.name
    root.mkdir(parents=True, exist_ok=False)
    takes = list(shots(args.probe))
    (root / "takes.json").write_text(json.dumps(takes, indent=2), encoding="utf-8")
    compare(root, takes, current=True)
    compare(root, takes, current=False)
    (root / "passes").rmdir()
    subprocess.run(["uv", "run", "--project", str(HERE.parent), "--locked", "--offline",
                    "python", "-B", str(HERE / "q_light_review.py"), str(root)], check=True)


if __name__ == "__main__":
    main()
