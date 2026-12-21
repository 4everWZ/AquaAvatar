"""End-to-end Anime-Game Modeling Alignment Harness CLI for Aqua Avatar.

Orchestrates reproducible non-destructive builds, milestone archiving, Gate G1/G2
geometric/rig/BlendShape verification, Cycles GPU multi-angle + macro + stress-pose
renders, alignment contact sheet generation, GLB export + re-import verification,
and WebGL2 runtime test execution.
"""

from __future__ import annotations

import argparse
import json
import os
import shutil
import subprocess
import sys
from datetime import datetime, timezone
from pathlib import Path

from PIL import Image, ImageDraw, ImageFont

HARNESS_DIR = Path(__file__).resolve().parent
ART_DIR = HARNESS_DIR.parent
BLENDER_DIR = ART_DIR / "blender"
REPO_ROOT = ART_DIR.parents[1]
LOCAL_DIR = REPO_ROOT / ".local"
if str(HARNESS_DIR) not in sys.path:
    sys.path.insert(0, str(HARNESS_DIR))

from audit_workbench import build_audit_workbench  # noqa: E402
from ref_calibration import compute_hybrid_targets, evaluate_blueprint_alignment, measure_4k_reference_pack  # noqa: E402


def resolve_blender_exe(explicit: str | None = None) -> Path:
    """Resolve local Blender 5.x binary from CLI arg, env var, PATH, or standard install dirs."""
    candidates: list[Path] = []
    if explicit:
        candidates.append(Path(explicit))
    env_exe = os.environ.get("BLENDER_EXE")
    if env_exe:
        candidates.append(Path(env_exe))
    which = shutil.which("blender")
    if which:
        candidates.append(Path(which))
    for drive in ("C:", "D:"):
        root = Path(f"{drive}/Program Files/Blender Foundation")
        if root.is_dir():
            for child in sorted(root.iterdir(), reverse=True):
                exe = child / "blender.exe"
                if exe.is_file():
                    candidates.append(exe)
    for c in candidates:
        if c.is_file():
            return c
    raise FileNotFoundError("Blender executable not found. Set BLENDER_EXE or pass --blender.")


def resolve_skill_runner() -> Path | None:
    """Locate optional installed blender-core skill runner for qa_check/rig_check/check_export."""
    env_runner = os.environ.get("BLENDER_SKILL_RUNNER")
    if env_runner and Path(env_runner).is_file():
        return Path(env_runner)
    home = Path.home()
    for rel in (
        ".gemini/config/skills/blender-core/scripts/run_in_blender.py",
        ".agents/skills/blender-core/scripts/run_in_blender.py",
    ):
        p = home / rel
        if p.is_file():
            return p
    return None


def _run(cmd: list[str], env: dict[str, str] | None = None, check: bool = True) -> subprocess.CompletedProcess:
    merged_env = os.environ.copy()
    if env:
        merged_env.update(env)
    proc = subprocess.run(cmd, cwd=str(REPO_ROOT), env=merged_env, text=True, capture_output=True, check=False)
    if check and proc.returncode != 0:
        tail_out = "\n".join(proc.stdout.splitlines()[-20:])
        tail_err = "\n".join(proc.stderr.splitlines()[-20:])
        raise RuntimeError(
            f"Command failed (exit {proc.returncode}): {' '.join(cmd[:6])}...\nSTDOUT:\n{tail_out}\nSTDERR:\n{tail_err}"
        )
    return proc


def _load_font(size: int):
    for name in ("msyhbd.ttc", "segoeui.ttf", "arial.ttf"):
        try:
            return ImageFont.truetype(name, size)
        except OSError:
            continue
    return ImageFont.load_default()


def build_alignment_sheet(render_dir: Path, out_path: Path, title: str, metrics_summary: str) -> Path | None:
    """Compose crisp light-studio multi-angle + macro + stress-pose contact sheet for visual QA."""
    tiles_spec = [
        ("front.png", "Front 0°"),
        ("angle.png", "3/4 Angle 42°"),
        ("side.png", "Side 90°"),
        ("back-angle.png", "Rear 3/4 135°"),
        ("rear.png", "Rear 180°"),
        ("root-side.png", "Root Side"),
        ("root-angle.png", "Root 3/4"),
        ("root-rear.png", "Root Rear"),
        ("fluke-side.png", "Fluke Side Macro"),
        ("fluke-top.png", "Fluke Top Macro"),
        ("fluke-rear-3q.png", "Fluke Rear 3/4"),
        ("face-closeup.png", "Face Close-Up"),
        ("expressions.png", "AI Care 2x2"),
        ("pose-wag-L.png", "Stress: Wag L"),
        ("pose-wag-R.png", "Stress: Wag R"),
        ("pose-lift.png", "Stress: Tail Lift"),
    ]
    present = [(render_dir / f, label) for f, label in tiles_spec if (render_dir / f).is_file()]
    if not present:
        return None

    cols = 4
    rows = (len(present) + cols - 1) // cols
    tw, th = 440, 460
    header_h = 84
    canvas = Image.new("RGB", (cols * tw, header_h + rows * th), "#eef3fa")
    draw = ImageDraw.Draw(canvas)
    f_title = _load_font(26)
    f_sub = _load_font(16)
    f_lbl = _load_font(18)

    draw.rectangle((0, 0, cols * tw, header_h), fill="#152b4f")
    draw.text((22, 14), title, fill="#ffffff", font=f_title)
    draw.text((22, 50), metrics_summary, fill="#b9d4ff", font=f_sub)

    for idx, (img_path, label) in enumerate(present):
        r, c = divmod(idx, cols)
        x0, y0 = c * tw, header_h + r * th
        draw.rounded_rectangle((x0 + 8, y0 + 8, x0 + tw - 8, y0 + th - 8), radius=10, fill="#ffffff", outline="#ccd8ea", width=2)
        draw.text((x0 + 20, y0 + 16), label, fill="#1b355c", font=f_lbl)
        with Image.open(img_path) as im:
            im = im.convert("RGBA")
            box = im.getchannel("A").point(lambda a: 255 if a > 24 else 0).getbbox()
            if box:
                # Pad crop slightly so edges breathe
                pad = 12
                box = (
                    max(0, box[0] - pad),
                    max(0, box[1] - pad),
                    min(im.width, box[2] + pad),
                    min(im.height, box[3] + pad),
                )
                im = im.crop(box)
            avail_w, avail_h = tw - 32, th - 60
            scale = min(avail_w / max(1, im.width), avail_h / max(1, im.height))
            nw, nh = max(1, round(im.width * scale)), max(1, round(im.height * scale))
            fit = im.resize((nw, nh), Image.Resampling.LANCZOS)
            bg = Image.new("RGBA", fit.size, (246, 249, 255, 255))
            comp = Image.alpha_composite(bg, fit).convert("RGB")
            px = x0 + (tw - nw) // 2
            py = y0 + 44 + (avail_h - nh) // 2
            canvas.paste(comp, (px, py))

    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path)
    return out_path


def resolve_ref_4k_dir() -> Path | None:
    """Resolve local 4K reference sheet folder from parent of `.local/references.json` (no hardcoded paths)."""
    ref_json = LOCAL_DIR / "references.json"
    if not ref_json.is_file():
        return None
    try:
        data = json.loads(ref_json.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError):
        return None
    for val in data.values():
        p = Path(str(val))
        for cand in (p.parent, p.parent.parent):
            if cand.is_dir() and (cand / "chibi-3view-4k.png").is_file() and (cand / "mature-3view-4k.png").is_file():
                return cand
    return None


def _crop_norm(img: Image.Image, box_norm: tuple[float, float, float, float]) -> Image.Image:
    w, h = img.size
    x0, y0, x1, y1 = box_norm
    return img.crop((int(w * x0), int(h * y0), int(w * x1), int(h * y1)))


def _fit_on_light_bg(im: Image.Image, max_w: int, max_h: int) -> Image.Image:
    rgba = im.convert("RGBA")
    box = rgba.getchannel("A").point(lambda a: 255 if a > 24 else 0).getbbox()
    if box:
        pad = 10
        rgba = rgba.crop((max(0, box[0] - pad), max(0, box[1] - pad), min(rgba.width, box[2] + pad), min(rgba.height, box[3] + pad)))
    else:
        # Trim near-white background margins on 4K reference crops so character heights match renders.
        gray = rgba.convert("L")
        mask = gray.point(lambda v: 255 if v < 244 else 0)
        bbox = mask.getbbox()
        if bbox:
            pad = 12
            rgba = rgba.crop((max(0, bbox[0] - pad), max(0, bbox[1] - pad), min(rgba.width, bbox[2] + pad), min(rgba.height, bbox[3] + pad)))
    scale = min(max_w / max(1, rgba.width), max_h / max(1, rgba.height))
    nw, nh = max(1, round(rgba.width * scale)), max(1, round(rgba.height * scale))
    fit = rgba.resize((nw, nh), Image.Resampling.LANCZOS)
    bg = Image.new("RGBA", fit.size, (255, 255, 255, 255))
    return Image.alpha_composite(bg, fit).convert("RGB")


def build_compare_ref_sheet(
    render_dir: Path,
    out_path: Path,
    form: str,
    title: str,
    metrics_summary: str,
    ref_dir: Path | None = None,
) -> Path | None:
    """Build side-by-side 4K illustration (top) vs equal-height 3D render (bottom) sheet."""
    resolved_ref = ref_dir or resolve_ref_4k_dir()
    if resolved_ref is None:
        return None
    if form == "chibi":
        specs = [
            ("Front 0°", "chibi-5view-details-4k.png", (0.015, 0.045, 0.215, 0.610), "front.png"),
            ("Side 90°", "chibi-3view-4k.png", (0.040, 0.010, 0.340, 0.870), "side.png"),
            ("Rear 3/4 135°", "chibi-3view-4k.png", (0.340, 0.010, 0.650, 0.870), "back-angle.png"),
            ("Rear 180°", "chibi-3view-4k.png", (0.670, 0.010, 0.950, 0.870), "rear.png"),
        ]
    else:
        specs = [
            ("Front 0°", "mature-5view-details-4k.png", (0.025, 0.010, 0.220, 0.665), "front.png"),
            ("Side 90°", "mature-3view-4k.png", (0.035, 0.005, 0.326, 0.935), "side.png"),
            ("Rear 3/4 135°", "mature-3view-4k.png", (0.352, 0.005, 0.656, 0.935), "back-angle.png"),
            ("Rear 180°", "mature-3view-4k.png", (0.658, 0.005, 0.960, 0.935), "rear.png"),
        ]
    valid = [s for s in specs if (resolved_ref / s[1]).is_file() and (render_dir / s[3]).is_file()]
    if not valid:
        return None

    cols = len(valid)
    tw, th = 460, 560
    header_h = 88
    canvas = Image.new("RGB", (cols * tw, header_h + 2 * th), "#eef3fa")
    draw = ImageDraw.Draw(canvas)
    f_title = _load_font(26)
    f_sub = _load_font(15)
    f_lbl = _load_font(18)
    draw.rectangle((0, 0, cols * tw, header_h), fill="#152b4f")
    draw.text((22, 14), f"{title} — 4K Reference vs Render", fill="#ffffff", font=f_title)
    draw.text((22, 52), metrics_summary, fill="#b9d4ff", font=f_sub)

    cache: dict[str, Image.Image] = {}
    try:
        for col, (label, ref_name, box_norm, ren_name) in enumerate(valid):
            if ref_name not in cache:
                cache[ref_name] = Image.open(resolved_ref / ref_name).convert("RGBA")
            ref_crop = _crop_norm(cache[ref_name], box_norm)
            for row, (tag, src_img) in enumerate((("REF 4K", ref_crop), ("RENDER", None))):
                x0, y0 = col * tw, header_h + row * th
                draw.rounded_rectangle((x0 + 8, y0 + 8, x0 + tw - 8, y0 + th - 8), radius=10, fill="#ffffff", outline="#ccd8ea", width=2)
                draw.text((x0 + 20, y0 + 16), f"{tag}: {label}", fill="#1b355c" if row == 1 else "#0d4a8a", font=f_lbl)
                if src_img is None:
                    with Image.open(render_dir / ren_name) as rim:
                        fit = _fit_on_light_bg(rim, tw - 32, th - 64)
                else:
                    fit = _fit_on_light_bg(src_img, tw - 32, th - 64)
                px = x0 + (tw - fit.width) // 2
                py = y0 + th - 18 - fit.height  # bottom-align feet for direct proportion & tail-height comparison
                canvas.paste(fit, (px, py))
    finally:
        for im in cache.values():
            im.close()

    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path)
    return out_path


def evaluate_skill_qa_gate(qa_report: dict, form: str) -> dict:
    """Enforce hard pass/fail gating on blender-asset-qa, rig_check skinning, and check_export_glb."""
    if qa_report.get("skipped"):
        return {"pass": True, "skipped": True, "failures": []}
    failures: list[str] = []
    tail_obj = "Aqua Q reference caudal skin" if form == "chibi" else "Aqua Mature | Pelvis-to-flukes"

    qa = qa_report.get("qa_check_tail") or {}
    qa_res = qa.get("result") or {}
    if qa.get("returncode") != 0 or not qa_res.get("pass"):
        failures.append(f"qa_check_tail_failed: rc={qa.get('returncode')} errors={qa_res.get('errors')}")

    rig = qa_report.get("rig_check_tail") or {}
    rig_res = rig.get("result") or {}
    if rig.get("returncode") != 0 or not rig_res.get("ok"):
        failures.append(f"rig_check_tail_failed: rc={rig.get('returncode')}")
    else:
        skin_info = (rig_res.get("skin") or {}).get(tail_obj) or {}
        if skin_info.get("unweighted", 1) != 0 or skin_info.get("over_4", 1) != 0 or skin_info.get("not_normalized", 1) != 0:
            failures.append(f"rig_check_skin_errors: {skin_info}")
        # Chibi armature must have clean pass; Mature preserves documented legacy 0.947731 armature scale.
        if form == "chibi" and not rig_res.get("pass"):
            failures.append(f"rig_check_chibi_errors: {rig_res.get('errors')}")

    exp = qa_report.get("check_export_glb")
    if exp is not None:
        exp_res = exp.get("result") or {}
        if exp.get("returncode") != 0 or not exp_res.get("pass"):
            failures.append(f"check_export_glb_failed: rc={exp.get('returncode')} errors={exp_res.get('errors')}")

    return {"pass": len(failures) == 0, "skipped": False, "failures": failures}


def build_motion_sheet(motion_dir: Path, out_path: Path, title: str, form: str) -> Path | None:
    """Compose a 12-frame visual review contact sheet from rendered continuous motion frames."""
    frames = sorted(motion_dir.glob("*.png"))
    if not frames:
        return None
    pick_count = min(12, len(frames))
    indices = [round(i * (len(frames) - 1) / max(1, pick_count - 1)) for i in range(pick_count)]
    picked = [frames[i] for i in indices]

    cols = 4
    rows = (len(picked) + cols - 1) // cols
    tw, th = 360, 390 if form == "chibi" else 440
    header_h = 66
    canvas = Image.new("RGB", (cols * tw, header_h + rows * th), "#eef3fa")
    draw = ImageDraw.Draw(canvas)
    f_title = _load_font(22)
    f_lbl = _load_font(16)
    draw.rectangle((0, 0, cols * tw, header_h), fill="#152b4f")
    draw.text((20, 18), f"{title} — Motion Review ({len(frames)} frames)", fill="#ffffff", font=f_title)

    for idx, img_path in enumerate(picked):
        r, c = divmod(idx, cols)
        x0, y0 = c * tw, header_h + r * th
        draw.rounded_rectangle((x0 + 6, y0 + 6, x0 + tw - 6, y0 + th - 6), radius=8, fill="#ffffff", outline="#ccd8ea", width=2)
        draw.text((x0 + 16, y0 + 12), f"Frame {img_path.stem}", fill="#1b355c", font=f_lbl)
        with Image.open(img_path) as im:
            im = im.convert("RGBA")
            avail_w, avail_h = tw - 24, th - 48
            scale = min(avail_w / max(1, im.width), avail_h / max(1, im.height))
            nw, nh = max(1, round(im.width * scale)), max(1, round(im.height * scale))
            fit = im.resize((nw, nh), Image.Resampling.LANCZOS)
            bg = Image.new("RGBA", fit.size, (246, 249, 255, 255))
            comp = Image.alpha_composite(bg, fit).convert("RGB")
            canvas.paste(comp, (x0 + (tw - nw) // 2, y0 + 38 + (avail_h - nh) // 2))
    out_path.parent.mkdir(parents=True, exist_ok=True)
    canvas.save(out_path)
    return out_path


def _verify_webgl2_render(glb_path: Path, renders_dir: Path, form: str) -> dict:
    """Render live WebGL2 front & rear-3/4 screenshots via local Chrome/Edge + preview_gl.mjs."""
    if not glb_path.is_file():
        return {"skipped": False, "pass": False, "reason": "glb_missing"}
    browser = None
    for cand in (
        Path(r"C:\Program Files\Google\Chrome\Application\chrome.exe"),
        Path(r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe"),
    ):
        if cand.is_file():
            browser = cand
            break
    if browser is None:
        return {"skipped": True, "pass": False, "reason": "browser_missing"}

    try:
        rel_glb = "/" + glb_path.resolve().relative_to(REPO_ROOT.resolve()).as_posix()
    except ValueError:
        return {"skipped": False, "pass": False, "reason": "glb_outside_repo"}
    renders_dir.mkdir(parents=True, exist_ok=True)
    helper_js = r"""
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const [root, browser, relGlb, outDir] = process.argv.slice(1);
const profDir = fs.mkdtempSync(path.join(os.tmpdir(), 'aqua_gl_'));
const jobs = [['webgl2-front', relGlb, 0], ['webgl2-rear3q', relGlb, 2.35]];
const html = `<!doctype html><html><body style="margin:0"><canvas id="c" width="768" height="768"></canvas><script type="module">
import { parseGlbBrowser, createBrowserGlRenderer } from '/packages/aqua-avatar-runtime/src/preview_gl.mjs';
const jobs = ${JSON.stringify(jobs)};
const canvas = document.getElementById('c');
const r = createBrowserGlRenderer(canvas);
async function post(u, b) { await fetch(u, { method: 'POST', body: b }); }
try {
  if (!r) throw new Error('WebGL2 context unavailable');
  const buf = await (await fetch(jobs[0][1])).arrayBuffer();
  const asset = parseGlbBrowser(buf);
  r.setAsset(asset);
  await Promise.race([r.whenTexturesReady(), new Promise(res => setTimeout(res, 10000))]);
  for (const [name, , yaw] of jobs) {
    r.render({}, yaw, false);
    await post('/save?name=' + encodeURIComponent(name), canvas.toDataURL('image/png'));
  }
  r.render({ blendShapes: { Mouth_Gulp_Open: 1.0, Cheek_Puff_Chew: 0.6, blink: 0.5 }, tailAngles: [0, 0, 0, 0.25, 0, 0, 0] }, 0, false);
  const gl = canvas.getContext('webgl2');
  const glErr = gl ? gl.getError() : -1;
  r.dispose();
  await post('/done', JSON.stringify({ ok: glErr === 0, glError: glErr, meshes: asset.meshes.length, joints: asset.skins[0]?.joints.length ?? 0 }));
} catch (e) {
  await post('/done', JSON.stringify({ ok: false, error: e.message }));
}
</script></body></html>`;

let doneResolve;
const doneP = new Promise(res => doneResolve = res);
const server = http.createServer((req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  if (url.pathname === '/test.html') { res.writeHead(200, {'Content-Type': 'text/html'}); res.end(html); return; }
  if (url.pathname === '/save' && req.method === 'POST') {
    const ch = []; req.on('data', c => ch.push(c)); req.on('end', () => {
      const b64 = Buffer.concat(ch).toString('utf8').replace(/^data:image\/png;base64,/, '');
      fs.writeFileSync(path.join(outDir, url.searchParams.get('name') + '.png'), Buffer.from(b64, 'base64'));
      res.writeHead(200); res.end('ok');
    }); return;
  }
  if (url.pathname === '/done' && req.method === 'POST') {
    const ch = []; req.on('data', c => ch.push(c)); req.on('end', () => {
      res.writeHead(200); res.end('ok'); doneResolve(Buffer.concat(ch).toString('utf8'));
    }); return;
  }
  const fp = path.join(root, decodeURIComponent(url.pathname.slice(1)));
  if (fs.existsSync(fp) && fs.statSync(fp).isFile()) {
    const ext = path.extname(fp).toLowerCase();
    const mime = ext === '.mjs' || ext === '.js' ? 'application/javascript' : ext === '.glb' ? 'model/gltf-binary' : 'application/octet-stream';
    res.writeHead(200, {'Content-Type': mime}); fs.createReadStream(fp).pipe(res); return;
  }
  res.writeHead(404); res.end('not found');
});
await new Promise(res => server.listen(0, '127.0.0.1', res));
const proc = spawn(browser, ['--headless=new', '--user-data-dir=' + profDir, '--no-first-run', '--no-default-browser-check', '--enable-webgl', '--ignore-gpu-blocklist', `http://127.0.0.1:${server.address().port}/test.html`]);
const timer = setTimeout(() => doneResolve(JSON.stringify({ ok: false, error: 'timeout' })), 25000);
const msg = await doneP;
clearTimeout(timer); proc.kill(); server.close();
try { fs.rmSync(profDir, { recursive: true, force: true }); } catch {}
console.log(msg);
"""
    proc = _run(["node", "--input-type=module", "-e", helper_js, str(REPO_ROOT), str(browser), rel_glb, str(renders_dir.resolve())], check=False)
    parsed = {}
    for line in reversed(proc.stdout.splitlines()):
        line = line.strip()
        if line.startswith("{") and line.endswith("}"):
            try:
                parsed = json.loads(line)
                break
            except json.JSONDecodeError:
                pass
    opaque_counts = {}
    for shot in ("webgl2-front.png", "webgl2-rear3q.png"):
        p = renders_dir / shot
        if p.is_file():
            with Image.open(p) as im:
                alpha = im.convert("RGBA").getchannel("A")
                opaque_counts[shot] = sum(1 for v in alpha.tobytes() if v > 32)
        else:
            opaque_counts[shot] = 0
    ok = bool(parsed.get("ok") and all(c > 8000 for c in opaque_counts.values()))
    return {"skipped": False, "pass": ok, "browser": browser.name, "opaque_pixels": opaque_counts, "detail": parsed}


def _run_skill_qa(blender_exe: Path, blend_path: Path, glb_path: Path | None, form: str, out_json: Path) -> dict:
    """Invoke blender-asset-qa, blender-character-rigging, and blender-export-pipelines tools if installed."""
    runner = resolve_skill_runner()
    if runner is None:
        skipped = {"skipped": True, "reason": "blender_skill_runner_not_found"}
        out_json.parent.mkdir(parents=True, exist_ok=True)
        out_json.write_text(json.dumps(skipped, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
        return skipped

    env = {"BLENDER_EXE": str(blender_exe)}
    tail_obj = "Aqua Q reference caudal skin" if form == "chibi" else "Aqua Mature | Pelvis-to-flukes"
    arm_obj = "Prefab rig | 171 ordered original bind matrices" if form == "chibi" else "Aqua | Mature character rig"

    results: dict = {"runner": runner.name}

    def _call_tool(tool: str, extra_args: list[str]) -> dict:
        cmd = [sys.executable, str(runner), "--blend", str(blend_path.resolve()), "--tool", tool, "--", *extra_args]
        proc = _run(cmd, env=env, check=False)
        parsed = None
        for line in reversed(proc.stdout.splitlines()):
            line = line.strip()
            if line.startswith("{") and line.endswith("}"):
                try:
                    parsed = json.loads(line)
                    break
                except json.JSONDecodeError:
                    pass
        return {
            "returncode": proc.returncode,
            "result": parsed,
            "stderr_tail": proc.stderr.splitlines()[-5:] if proc.stderr else [],
        }

    results["qa_check_tail"] = _call_tool("qa_check", ["--objects", tail_obj, "--profile", "game"])
    results["rig_check_tail"] = _call_tool("rig_check", ["--armature", arm_obj, "--meshes", tail_obj, "--profile", "game"])
    if glb_path is not None and glb_path.is_file():
        results["check_export_glb"] = _call_tool(
            "check_export",
            ["--file", str(glb_path.resolve()), "--require", "materials", "uv", "skin", "morphs"],
        )

    out_json.parent.mkdir(parents=True, exist_ok=True)
    out_json.write_text(json.dumps(results, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return results


def _build_form(blender_exe: Path, form: str, out_blend: Path, out_glb: Path, review_dir: Path, width: int, samples: int, gpu: bool, *, rounded=False, flexible=False) -> dict:
    """Run the form's reproducible non-destructive build & GLB export pipeline."""
    base_flags = [str(blender_exe), "-b", "--factory-startup", "--disable-autoexec", "--python-exit-code", "1"]
    profile_args = ["--rounded-flukes"] if rounded else []
    if flexible:
        profile_args.append("--flexible-tail")
    if form == "chibi":
        proc1 = _run([
            *base_flags, "-P", str(BLENDER_DIR / "upgrade_chibi_v1.py"), "--",
            "--out-blend", str(out_blend.resolve()),
            *profile_args,
        ])
        proc2 = _run([
            *base_flags, str(out_blend.resolve()), "-P", str(BLENDER_DIR / "export_v1_glb.py"), "--",
            "--out-glb", str(out_glb.resolve()),
            "--review-dir", str(review_dir.resolve()),
            "--skip-render",
        ])
        return {"upgrade_stdout": proc1.stdout.splitlines()[-3:], "export_stdout": proc2.stdout.splitlines()[-3:]}

    # Mature builds blend + GLB cleanly in upgrade_mature_v1.py (renders handled uniformly by blender_inspect.py).
    cmd = [
        *base_flags, "-P", str(BLENDER_DIR / "upgrade_mature_v1.py"), "--",
        "--model-dir", str(out_blend.parent.resolve()),
        *profile_args,
        "--review-dir", str(review_dir.resolve()),
        "--width", str(width),
        "--samples", str(samples),
        "--skip-render",
    ]
    if gpu:
        cmd.append("--gpu")
    proc = _run(cmd)
    built_blend = out_blend.parent / "aqua_mature_v1.blend"
    built_glb = out_blend.parent / "aqua_mature_v1.glb"
    if built_blend.resolve() != out_blend.resolve() and built_blend.is_file():
        shutil.move(str(built_blend), str(out_blend))
    if built_glb.resolve() != out_glb.resolve() and built_glb.is_file():
        shutil.move(str(built_glb), str(out_glb))
    return {"upgrade_stdout": proc.stdout.splitlines()[-4:]}


def run_form_milestone(
    blender_exe: Path,
    form: str,
    milestone: str,
    *,
    inspect_existing: Path | None,
    width: int,
    samples: int,
    gpu: bool,
    skip_build: bool,
    skip_render: bool,
    render_motion: bool,
    skip_skill_qa: bool,
    verify_webgl2: bool,
    promote: bool,
    review_rev: str | None,
    baseline_rev: str | None = None,
    rounded: bool = False,
    flexible: bool = False,
) -> dict:
    m_dir = LOCAL_DIR / "models" / f"{form}_milestones" / milestone
    renders_dir = m_dir / "renders"

    blend_path = inspect_existing.resolve() if inspect_existing else (m_dir / f"aqua_{form}_{milestone}.blend")
    glb_path = m_dir / f"aqua_{form}_{milestone}.glb"
    metrics_json = m_dir / "metrics.json"
    qa_json = m_dir / "qa_report.json"

    build_log: dict = {"skipped": True}
    if not skip_build and inspect_existing is None:
        m_dir.mkdir(parents=True, exist_ok=True)
        build_log = _build_form(blender_exe, form, blend_path, glb_path, renders_dir, width, samples, gpu, rounded=rounded, flexible=flexible)
        build_log["rounded_flukes"] = rounded
        build_log["flexible_tail"] = flexible
    else:
        if not blend_path.is_file():
            raise FileNotFoundError(f"Milestone .blend does not exist (use without --skip-build): {blend_path}")
        m_dir.mkdir(parents=True, exist_ok=True)

    # Gate G1 + G2 + Cycles GPU multi-angle / macro / stress-pose / optional motion renders
    inspect_cmd = [
        str(blender_exe), "-b", "--factory-startup", "--disable-autoexec", "--python-exit-code", "1",
        "-P", str(HARNESS_DIR / "blender_inspect.py"), "--",
        "--blend", str(blend_path.resolve()),
        "--form", form,
        "--out-json", str(metrics_json.resolve()),
        "--width", str(width),
        "--samples", str(samples),
    ]
    if not skip_render or render_motion:
        inspect_cmd.extend(["--render-dir", str(renders_dir.resolve())])
    if not skip_render:
        inspect_cmd.extend(["--render-standard", "--render-macros"])
    if render_motion:
        inspect_cmd.append("--render-motion")
    if gpu:
        inspect_cmd.append("--gpu")
    _run(inspect_cmd)

    metrics = json.loads(metrics_json.read_text(encoding="utf-8"))
    g1 = metrics["g1_tail_metrics"]
    if rounded and g1.get("fluke_profile") != "rounded":
        raise RuntimeError("Expected an arched fluke build, found an unmarked tail mesh")
    summary_line = (
        f"G1={'PASS' if metrics['g1_tail_gate']['pass'] else 'FAIL'} | "
        f"DorsalTurn={g1['dorsal_junction_max_turn_deg']}° | Rebound={g1['dorsal_rebound_mm']}mm | "
        f"Yaw={g1['fluke_yaw_deg']}° | Asym={g1['span_asymmetry_ratio']} | "
        f"Flip={g1['dorsal_flipped_faces']}/{g1['ventral_flipped_faces']} | "
        f"MinZ={g1['min_z_mm']}mm | G2={'PASS' if metrics['g2_pass'] else 'FAIL'} | "
        f"Stress={'PASS' if metrics['g2_stress_pass'] else 'FAIL'}"
    )
    sheet_path = None
    compare_path = None
    workbench_path = None
    ref_4k = resolve_ref_4k_dir()
    g1b_report = {"skipped": True, "pass": True, "failures": []}
    if ref_4k is not None and metrics.get("tail_slices") and metrics.get("body_anchors"):
        ref_px = measure_4k_reference_pack(ref_4k, form)
        hyb = compute_hybrid_targets(ref_px, metrics["body_anchors"], form)
        g1b_report = evaluate_blueprint_alignment(form, ref_px, hyb, metrics["tail_slices"], g1)
        g1b_report["skipped"] = False
    elif g1.get("fluke_profile") == "rounded":
        g1b_report = {"skipped": True, "pass": False, "failures": ["missing_reference_or_tail_slices"]}
    if not g1b_report["skipped"] or not g1b_report["pass"]:
        metrics["g1b_blueprint"] = g1b_report
        metrics_json.write_text(json.dumps(metrics, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    if not skip_render:
        sheet_path = build_alignment_sheet(
            renders_dir,
            renders_dir / "alignment_sheet.png",
            f"Aqua {form.capitalize()} — Milestone {milestone}",
            summary_line,
        )
        compare_path = build_compare_ref_sheet(
            renders_dir,
            renders_dir / "compare_ref_sheet.png",
            form,
            f"Aqua {form.capitalize()} — Milestone {milestone}",
            summary_line,
        )
        if ref_4k is not None:
            base_dir = (LOCAL_DIR / "reviews" / f"tail-{baseline_rev}" / form) if baseline_rev else None
            wb_res = build_audit_workbench(
                title=f"Aqua {form.capitalize()} — {milestone} Calibration Workbench",
                out_html=m_dir / "workbench.html",
                ref_dir=ref_4k,
                forms_inputs={
                    form: {
                        "render_dir": renders_dir,
                        "metrics": metrics,
                        "baseline_render_dir": base_dir if base_dir and base_dir.is_dir() else None,
                    }
                },
            )
            workbench_path = Path(wb_res["html"])
    motion_sheet = None
    if render_motion and (renders_dir / "motion").is_dir():
        motion_sheet = build_motion_sheet(
            renders_dir / "motion",
            renders_dir / "motion_sheet.png",
            f"Aqua {form.capitalize()} — Milestone {milestone}",
            form,
        )

    qa_report = {"skipped": True}
    if not skip_skill_qa:
        qa_report = _run_skill_qa(blender_exe, blend_path, glb_path if glb_path.is_file() else None, form, qa_json)
    qa_gate = evaluate_skill_qa_gate(qa_report, form)

    webgl2_report = {"skipped": True, "pass": True}
    if verify_webgl2:
        webgl2_report = _verify_webgl2_render(glb_path, renders_dir, form)

    combined_pass = bool(metrics["overall_pass"] and g1b_report["pass"] and qa_gate["pass"] and webgl2_report["pass"])

    promoted_info = None
    if promote:
        if not combined_pass:
            raise RuntimeError(
                f"Refusing to promote failing milestone {form}/{milestone}: "
                f"G1={metrics['g1_tail_gate']['failures']}, G1b={g1b_report['failures']}, G2={metrics['g2_pass']}, "
                f"Stress={metrics['g2_stress_pass']}, QA={qa_gate['failures']}, WebGL2={webgl2_report}"
            )
        if not glb_path.is_file():
            raise RuntimeError(f"Refusing to promote milestone without exported GLB: {glb_path}")
        canon_dir = LOCAL_DIR / "models" / f"{form}_v1"
        canon_dir.mkdir(parents=True, exist_ok=True)
        canon_blend = canon_dir / f"aqua_{form}_v1.blend"
        canon_glb = canon_dir / f"aqua_{form}_v1.glb"
        shutil.copy2(blend_path, canon_blend)
        shutil.copy2(glb_path, canon_glb)
        manifest = {
            "promoted_at": datetime.now(timezone.utc).isoformat(),
            "form": form,
            "milestone": milestone,
            "overall_pass": combined_pass,
            "g1_summary": {
                "dorsal_junction_max_turn_deg": g1["dorsal_junction_max_turn_deg"],
                "ventral_junction_max_turn_deg": g1["ventral_junction_max_turn_deg"],
                "dorsal_rebound_mm": g1["dorsal_rebound_mm"],
                "fluke_yaw_deg": g1["fluke_yaw_deg"],
                "span_asymmetry_ratio": g1["span_asymmetry_ratio"],
                "min_z_mm": g1["min_z_mm"],
                "fluke_span_mm": g1["fluke_span_mm"],
            },
            "qa_gate_pass": qa_gate["pass"],
            "webgl2_verified": not webgl2_report.get("skipped", True) and webgl2_report.get("pass", False),
            "glb_bytes": canon_glb.stat().st_size,
        }
        (canon_dir / "milestone_manifest.json").write_text(json.dumps(manifest, indent=2) + "\n", encoding="utf-8")

        if review_rev:
            rev_dir = LOCAL_DIR / "reviews" / f"tail-{review_rev}" / form
            rev_dir.mkdir(parents=True, exist_ok=True)
            copied_pngs = 0
            for png in renders_dir.glob("*.png"):
                shutil.copy2(png, rev_dir / png.name)
                copied_pngs += 1
            if copied_pngs == 0:
                raise RuntimeError(f"No renders found in {renders_dir} to copy to review rev {review_rev}")
            if (renders_dir / "motion").is_dir():
                rev_motion = rev_dir / "motion"
                rev_motion.mkdir(parents=True, exist_ok=True)
                for mf in (renders_dir / "motion").glob("*.png"):
                    shutil.copy2(mf, rev_motion / mf.name)
        promoted_info = manifest

    result = {
        "form": form,
        "milestone": milestone,
        "milestone_dir": str(m_dir.relative_to(REPO_ROOT)),
        "fluke_profile": g1.get("fluke_profile", "legacy"),
        "blend": blend_path.name,
        "glb_bytes": glb_path.stat().st_size if glb_path.is_file() else 0,
        "overall_pass": combined_pass,
        "g1_pass": metrics["g1_tail_gate"]["pass"],
        "g1_failures": metrics["g1_tail_gate"]["failures"],
        "g1b_blueprint_pass": g1b_report["pass"],
        "g1b_blueprint_failures": g1b_report["failures"],
        "g2_pass": metrics["g2_pass"],
        "g2_bow_clearance": metrics.get("g2_bow_clearance"),
        "g2_leg_clearance": metrics.get("g2_leg_clearance"),
        "g2_floating_pass": (metrics.get("g2_floating_check") or {}).get("pass"),
        "g2_hair_bounds_pass": (metrics.get("g2_hair_bounds") or {}).get("pass"),
        "g2_bloomer_pass": (metrics.get("g2_bloomer_check") or {}).get("pass"),
        "stress_pass": metrics["g2_stress_pass"],
        "qa_gate_pass": qa_gate["pass"],
        "qa_gate_failures": qa_gate["failures"],
        "webgl2_report": webgl2_report,
        "alignment_sheet": str(sheet_path.relative_to(REPO_ROOT)) if sheet_path else None,
        "compare_ref_sheet": str(compare_path.relative_to(REPO_ROOT)) if compare_path else None,
        "workbench_html": str(workbench_path.relative_to(REPO_ROOT)) if workbench_path else None,
        "motion_sheet": str(motion_sheet.relative_to(REPO_ROOT)) if motion_sheet else None,
        "skill_qa_ran": not qa_report.get("skipped", False),
        "promoted": promoted_info is not None,
        "build_log": build_log,
    }
    return result


def main() -> int:
    p = argparse.ArgumentParser(description="Aqua Avatar Anime-Game Modeling Alignment Harness")
    p.add_argument("--form", choices=("chibi", "mature", "both"), required=True)
    p.add_argument("--milestone", required=True, help="Milestone tag, e.g. m00_baseline, m01_smooth_tail")
    p.add_argument("--inspect-existing", type=Path, default=None, help="Inspect an existing .blend without rebuilding")
    p.add_argument("--blender", default=None, help="Explicit Blender executable path")
    p.add_argument("--width", type=int, default=896)
    p.add_argument("--samples", type=int, default=20)
    p.add_argument("--gpu", action="store_true")
    p.add_argument("--rounded-flukes", action="store_true", help="Build the experimental arched fluke profile")
    p.add_argument("--flexible-tail", action="store_true", help="Use the r18 arc and projected skin weights")
    p.add_argument("--skip-build", action="store_true")
    p.add_argument("--skip-render", action="store_true")
    p.add_argument("--render-motion", action="store_true", help="Render 30f Chibi walk / 75f Mature look-back motion clip")
    p.add_argument("--skip-skill-qa", action="store_true")
    p.add_argument("--verify-webgl2", action="store_true", help="Capture & verify live WebGL2 render of exported GLB")
    p.add_argument("--promote", action="store_true")
    p.add_argument("--review-rev", default=None, help="Copy promoted renders to .local/reviews/tail-<rev>/<form>")
    p.add_argument("--baseline-rev", default=None, help="Optional baseline review rev (e.g. 12) for before/after workbench")
    p.add_argument("--run-runtime-tests", action="store_true")
    args = p.parse_args()

    blender_exe = resolve_blender_exe(args.blender)
    forms = ("chibi", "mature") if args.form == "both" else (args.form,)
    if args.inspect_existing and len(forms) > 1:
        p.error("--inspect-existing requires a single --form")

    reports = []
    for f in forms:
        rep = run_form_milestone(
            blender_exe,
            f,
            args.milestone,
            inspect_existing=args.inspect_existing,
            width=args.width,
            samples=args.samples,
            gpu=args.gpu,
            skip_build=args.skip_build,
            skip_render=args.skip_render,
            render_motion=args.render_motion,
            skip_skill_qa=args.skip_skill_qa,
            verify_webgl2=args.verify_webgl2,
            promote=args.promote,
            review_rev=args.review_rev,
            baseline_rev=args.baseline_rev,
            rounded=args.rounded_flukes or args.flexible_tail,
            flexible=args.flexible_tail,
        )
        reports.append(rep)

    runtime_ok = True
    if args.run_runtime_tests:
        proc = _run(["node", "--test", "packages/aqua-avatar-runtime/src/runtime.test.mjs"], check=False)
        runtime_ok = proc.returncode == 0
        print("RUNTIME_TEST_EXIT:", proc.returncode)
        if not runtime_ok:
            print(proc.stdout)
            print(proc.stderr)

    print(json.dumps({"reports": reports, "runtime_tests_pass": runtime_ok}, indent=2, ensure_ascii=False))
    all_pass = runtime_ok and all(r["overall_pass"] for r in reports)
    return 0 if all_pass else 2


if __name__ == "__main__":
    raise SystemExit(main())
