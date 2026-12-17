"""Pack raw sprite frames and optional face patches into WebP/PNG atlases."""

from __future__ import annotations

import argparse
from dataclasses import dataclass
import html
import json
import math
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile
from typing import Any

from PIL import Image


API_VERSION = 1
FORMAT_ID = "aqua-sprite-pack"
CORE_CLIPS = ("idle", "thinking", "listening", "speaking", "working", "success")
DESKTOP_CLIPS = (
    *CORE_CLIPS, "pet_head", "poke_body", "tap_tail", "drag_dangle",
    "nap", "walk", "sit", "eat", "read", "sulk",
    "sit_in", "sit_out", "nap_in", "nap_out", "read_in", "read_out", "eat_in", "eat_out",
)
PROFILE_MAX_HEIGHT = {
    "q": {"full": 512, "lite": 256},
    "mature": {"full": 1152, "lite": 768},
}
MATURE_FULL_HEIGHTS = (PROFILE_MAX_HEIGHT["mature"]["full"], 1536)
VALID_FORMS = tuple(PROFILE_MAX_HEIGHT)
VALID_PROFILES = ("full", "lite")
VALID_FACINGS = ("front", "three_quarter", "side", "back")
VALID_FACE_OVERLAYS = ("full", "mouth-only", "none")
VALID_FORMATS = ("webp", "png")
HIT_ZONE_KEYS = ("head", "body", "tail")
ATLAS_FILE_RE = re.compile(r"^[a-z0-9][a-z0-9._-]*\.(webp|png)$")
ATLAS_ID_RE = re.compile(r"^[a-z0-9][a-z0-9._-]*$")
ALPHA_THRESHOLD = 4
DEFAULT_MAX_ATLAS = 2048
DEFAULT_PADDING = 4


def _is_int(v: Any) -> bool:
    return isinstance(v, int) and not isinstance(v, bool)

def _is_num(v: Any) -> bool:
    return isinstance(v, (int, float)) and not isinstance(v, bool) and math.isfinite(v)

def _clean_num(v: float) -> int | float:
    r = round(float(v), 4)
    return int(r) if r.is_integer() else r

def _check_nums(value: Any, length: int, label: str, lo: float | None = None, hi: float | None = None, gt_zero: bool = False) -> list[float]:
    if not isinstance(value, list) or len(value) != length or not all(_is_num(v) for v in value):
        raise ValueError(f"{label} must be {length} finite numbers")
    if any((gt_zero and v <= 0) or (lo is not None and v < lo) or (hi is not None and v > hi) for v in value):
        raise ValueError(f"{label} value out of range")
    return value


def _check_rect(rect: Any, atlas: dict[str, Any], label: str) -> None:
    if not isinstance(rect, list) or len(rect) != 4 or not all(_is_int(v) for v in rect):
        raise ValueError(f"{label} must be 4 integers [x, y, w, h]")
    x, y, w, h = rect
    if w < 1 or h < 1 or x < 0 or y < 0 or x + w > atlas["width"] or y + h > atlas["height"]:
        raise ValueError(f"{label} rect {rect} out of atlas bounds {atlas['width']}x{atlas['height']}")


def _check_safe_atlas_file(filename: Any, atlas_id: str) -> str:
    if not isinstance(filename, str) or ".." in filename or "/" in filename or "\\" in filename:
        raise ValueError(f"atlas {atlas_id!r} has unsafe file path {filename!r}")
    if not ATLAS_FILE_RE.match(filename):
        raise ValueError(f"atlas {atlas_id!r} file {filename!r} violates naming rule")
    return filename


def _resolve_input_path(raw_dir: Path, rel_path: str, extra_base: Path | None = None) -> Path:
    if not isinstance(rel_path, str) or not rel_path or rel_path.startswith(("/", "\\")) or ":" in rel_path:
        raise ValueError(f"invalid relative path {rel_path!r}")
    candidate = Path(rel_path)
    if candidate.is_absolute() or ".." in candidate.parts:
        raise ValueError(f"unsafe input path {rel_path!r}")
    raw_resolved = raw_dir.resolve()
    for base in [raw_dir] + ([extra_base] if extra_base is not None else []):
        resolved = (base / candidate).resolve()
        if not resolved.is_relative_to(raw_resolved):
            raise ValueError(f"path escapes input directory: {rel_path!r}")
        if resolved.is_file():
            return resolved
    raise ValueError(f"missing input asset {rel_path!r}")


def _validate_hit_zones(hit_zones: Any) -> None:
    if not isinstance(hit_zones, dict):
        raise ValueError("hitZones must be an object")
    for zone in HIT_ZONE_KEYS:
        if zone == "tail" and zone not in hit_zones:
            continue
        x0, y0, x1, y1 = _check_nums(hit_zones.get(zone), 4, f"hitZones.{zone}", lo=0.0, hi=1.0)
        if not (x0 < x1 and y0 < y1):
            raise ValueError(f"hitZones.{zone} must satisfy x0 < x1 and y0 < y1")


def _validate_atlases(atlases: Any, root_dir: str | Path | None) -> dict[str, Any]:
    if not isinstance(atlases, dict) or not (1 <= len(atlases) <= 64):
        raise ValueError("atlases must contain 1..64 entries")
    root_resolved = Path(root_dir).resolve() if root_dir is not None else None
    for aid, entry in atlases.items():
        if not isinstance(aid, str) or not isinstance(entry, dict):
            raise ValueError(f"invalid atlas entry {aid!r}")
        fn = _check_safe_atlas_file(entry.get("file"), aid)
        for dim in ("width", "height"):
            if not _is_int(entry.get(dim)) or not (1 <= entry[dim] <= DEFAULT_MAX_ATLAS):
                raise ValueError(f"atlas {aid!r} {dim} must be 1..{DEFAULT_MAX_ATLAS}")
        if entry.get("mime") != ("image/webp" if fn.endswith(".webp") else "image/png"):
            raise ValueError(f"atlas {aid!r} mime mismatch for {fn!r}")
        if root_resolved is not None:
            resolved = (root_resolved / fn).resolve()
            if not resolved.is_relative_to(root_resolved) or not resolved.is_file():
                raise ValueError(f"atlas {aid!r} file missing or outside root: {fn!r}")
    return atlases


def _validate_face(face: Any, atlases: dict[str, Any]) -> dict[str, Any] | None:
    if face is None:
        return None
    if not isinstance(face, dict):
        raise ValueError("face must be an object")
    for vid, view in face.items():
        if not isinstance(view, dict) or view.get("atlas") not in atlases:
            raise ValueError(f"face.{vid} must reference a valid atlas")
        atlas = atlases[view["atlas"]]
        _check_nums(view.get("baseSize"), 2, f"face.{vid}.baseSize", gt_zero=True)
        _check_nums(view.get("anchor"), 2, f"face.{vid}.anchor")
        _check_nums(view.get("irisRange"), 2, f"face.{vid}.irisRange", lo=0.0)
        for grp in ("brows", "eyes", "mouths"):
            mapping = view.get(grp)
            if not isinstance(mapping, dict):
                raise ValueError(f"face.{vid}.{grp} must be an object")
            for k, rect in mapping.items():
                _check_rect(rect, atlas, f"face.{vid}.{grp}.{k}")
        _check_rect(view.get("iris"), atlas, f"face.{vid}.iris")
        if view.get("bangs") is not None:
            _check_rect(view["bangs"], atlas, f"face.{vid}.bangs")
    return face


def _validate_clip(cid: str, clip: Any, profile: str, atlases: dict[str, Any], face: dict[str, Any] | None) -> None:
    if profile == "lite" and cid not in CORE_CLIPS:
        raise ValueError(f"lite profile forbids non-core clip {cid!r}")
    if not isinstance(clip, dict) or not _is_num(clip.get("fps")) or not (0 < clip["fps"] <= 60):
        raise ValueError(f"clip {cid!r} requires valid fps in (0, 60]")
    if not all(isinstance(clip.get(f), bool) for f in ("loop", "mirrorable")):
        raise ValueError(f"clip {cid!r} loop and mirrorable must be boolean")
    if clip.get("facing") not in VALID_FACINGS or clip.get("faceOverlay") not in VALID_FACE_OVERLAYS:
        raise ValueError(f"clip {cid!r} invalid facing or faceOverlay")
    overlay, fview = clip["faceOverlay"], clip.get("faceView")
    if overlay != "none" and (not isinstance(fview, str) or not isinstance(face, dict) or fview not in face):
        raise ValueError(f"clip {cid!r} requires valid faceView in face")
    if overlay == "none" and fview is not None and (not isinstance(face, dict) or fview not in face):
        raise ValueError(f"clip {cid!r} unknown faceView {fview!r}")
    _check_nums(clip.get("pivot"), 2, f"clip {cid!r} pivot", lo=0.0, hi=1.0)
    frames = clip.get("frames")
    if not isinstance(frames, list) or not frames:
        raise ValueError(f"clip {cid!r} frames must be non-empty")
    for idx, fr in enumerate(frames):
        if not isinstance(fr, dict) or fr.get("atlas") not in atlases:
            raise ValueError(f"clip {cid!r} frame {idx} references unknown atlas")
        _check_rect(fr.get("rect"), atlases[fr["atlas"]], f"{cid}.frames[{idx}].rect")
        _check_nums(fr.get("offset"), 2, f"{cid}.frames[{idx}].offset")
        head = fr.get("head")
        if overlay != "none" and not isinstance(head, dict):
            raise ValueError(f"{cid}.frames[{idx}] requires head anchor")
        if head is not None:
            if not isinstance(head, dict) or not all(_is_num(head.get(a)) and 0 <= head[a] <= 1 for a in ("x", "y")):
                raise ValueError(f"{cid}.frames[{idx}].head x/y must be in [0..1]")
            if not (_is_num(head.get("scale")) and head["scale"] > 0) or not _is_num(head.get("rot")):
                raise ValueError(f"{cid}.frames[{idx}].head requires scale > 0 and finite rot")


def validate_manifest(data: dict[str, Any], root_dir: str | Path | None = None) -> dict[str, Any]:
    """Validate manifest.json against Canonical manifest.json Contract (apiVersion 1)."""
    if not isinstance(data, dict):
        raise ValueError("manifest must be a JSON object")
    if not _is_int(data.get("apiVersion")) or data["apiVersion"] != API_VERSION:
        raise ValueError("apiVersion must be integer 1")
    if data.get("format") != FORMAT_ID or data.get("form") not in VALID_FORMS or data.get("profile") not in VALID_PROFILES:
        raise ValueError("invalid format, form, or profile")
    for key in ("designWidth", "designHeight"):
        if not _is_int(data.get(key)) or data[key] <= 0:
            raise ValueError(f"{key} must be a positive integer")
    bounds = _check_nums(data.get("bounds"), 4, "bounds")
    if bounds[0] >= bounds[2] or bounds[1] >= bounds[3]:
        raise ValueError("bounds must satisfy left < right and top < bottom")
    if not _is_int(data.get("padding")) or data["padding"] < 0:
        raise ValueError("padding must be a non-negative integer")
    _validate_hit_zones(data.get("hitZones"))
    atlases = _validate_atlases(data.get("atlases"), root_dir)
    face = _validate_face(data.get("face"), atlases)
    clips = data.get("clips")
    if not isinstance(clips, dict) or not clips or data.get("defaultClip") != "idle" or "idle" not in clips:
        raise ValueError("clips must be non-empty and defaultClip must be 'idle' present in clips")
    for cid, clip in clips.items():
        _validate_clip(cid, clip, data["profile"], atlases, face)
    desktop = "character" in data
    if desktop or any("gait" in clip for clip in clips.values()):
        # Keep the desktop's identity and required actions in its adapter.
        # Both validation paths share the engine's contact and loop checks.
        module = Path(__file__).resolve().parents[2] / "packages" / (
            "contracts/desktop-pack.mjs" if desktop else "engine/sprite-manifest.mjs"
        )
        validator = "validateDesktopPack" if desktop else "validateSpriteManifest"
        check = subprocess.run(
            ["node", "--input-type=module", "-e",
             "import {readFileSync} from 'node:fs';"
             "const contract=await import(process.argv[1]);"
             "contract[process.argv[2]](JSON.parse(readFileSync(0,'utf8')));", module.as_uri(), validator],
            input=json.dumps(data), capture_output=True, text=True, encoding="utf-8",
        )
        if check.returncode:
            raise ValueError("invalid sprite gait or pack: " + check.stderr)
    return data


@dataclass
class PackItem:
    key: Any
    image: Image.Image
    extra: dict[str, Any]


def _tight_alpha_crop(image: Image.Image) -> tuple[Image.Image, tuple[int, int, int, int]]:
    mask = image.getchannel("A").point(lambda a: 255 if a > ALPHA_THRESHOLD else 0)
    bbox = mask.getbbox()
    if bbox is None:
        raise ValueError("frame contains no visible pixels with alpha > 4")
    return image.crop(bbox), bbox


def _pack_shelf(items: list[PackItem], max_size: int, padding: int) -> list[tuple[int, int, list[tuple[PackItem, list[int]]]]]:
    """Pack items into max_size x max_size pages with transparent padding around each item."""
    for item in items:
        if item.image.width + 2 * padding > max_size or item.image.height + 2 * padding > max_size:
            raise ValueError(f"item {item.key!r} ({item.image.width}x{item.image.height} + 2*{padding}px) exceeds {max_size}")
    pages: list[tuple[int, int, list[tuple[PackItem, list[int]]]]] = []
    cur_x = cur_y = row_h = used_w = used_h = 0
    placed: list[tuple[PackItem, list[int]]] = []
    for item in sorted(items, key=lambda it: (-it.image.height, -it.image.width)):
        cw, ch = item.image.width + 2 * padding, item.image.height + 2 * padding
        if cur_x + cw > max_size:
            cur_y, cur_x, row_h = cur_y + row_h, 0, 0
        if cur_y + ch > max_size:
            pages.append((max(1, used_w), max(1, used_h), placed))
            cur_x = cur_y = row_h = used_w = used_h = 0
            placed = []
        placed.append((item, [cur_x + padding, cur_y + padding, item.image.width, item.image.height]))
        cur_x, row_h = cur_x + cw, max(row_h, ch)
        used_w, used_h = max(used_w, cur_x), max(used_h, cur_y + row_h)
    if placed:
        pages.append((max(1, used_w), max(1, used_h), placed))
    return pages


def _save_atlas(width: int, height: int, placements: list[tuple[PackItem, list[int]]], out_path: Path, fmt: str, lossless: bool) -> None:
    canvas = Image.new("RGBA", (width, height), (0, 0, 0, 0))
    for item, rect in placements:
        canvas.paste(item.image, (rect[0], rect[1]))
    if fmt == "webp":
        canvas.save(out_path, format="WEBP", quality=92, method=6, lossless=lossless)
    else:
        canvas.save(out_path, format="PNG", optimize=True)


def _discover_face_views(raw_dir: Path, raw_manifest: dict[str, Any]) -> dict[str, dict[str, Any]]:
    declared = raw_manifest.get("face") or {}
    if not isinstance(declared, dict):
        raise ValueError("raw_manifest face must be an object")
    face_root = raw_dir / "face"
    view_names = set(declared) | ({c.name for c in face_root.iterdir() if c.is_dir()} if face_root.is_dir() else set())
    views: dict[str, dict[str, Any]] = {}
    for vid in sorted(view_names):
        if not ATLAS_ID_RE.match(vid):
            raise ValueError(f"invalid face view name {vid!r}")
        spec, vdir = dict(declared.get(vid) or {}), face_root / vid
        for meta in ("face.json", "meta.json"):
            if (vdir / meta).is_file():
                for k, v in json.loads((vdir / meta).read_text(encoding="utf-8")).items():
                    spec.setdefault(k, v)
        for grp in ("brows", "eyes", "mouths"):
            gmap = dict(spec.get(grp) or {})
            if (vdir / grp).is_dir():
                for f in sorted((vdir / grp).iterdir()):
                    if f.is_file() and f.suffix.lower() in (".png", ".webp"):
                        gmap.setdefault(f.stem, f.relative_to(raw_dir).as_posix())
            spec[grp] = gmap
        for single in ("iris", "bangs"):
            if single not in spec:
                for ext in (".png", ".webp"):
                    if (vdir / f"{single}{ext}").is_file():
                        spec[single] = (vdir / f"{single}{ext}").relative_to(raw_dir).as_posix()
                        break
        views[vid] = spec
    return views


def _load_rgba(path: Path, scale: float = 1.0) -> Image.Image:
    with Image.open(path) as img:
        img.load()
        rgba = img.convert("RGBA")
    if math.isclose(scale, 1.0):
        return rgba
    return rgba.resize((max(1, round(rgba.width * scale)), max(1, round(rgba.height * scale))), Image.Resampling.LANCZOS)


def _pack_face_views(
    raw_dir: Path, out_dir: Path, raw_manifest: dict[str, Any], scale: float,
    max_atlas_size: int, padding: int, fmt: str, lossless: bool, atlases: dict[str, dict[str, Any]],
) -> dict[str, dict[str, Any]]:
    mime = "image/webp" if fmt == "webp" else "image/png"
    face_out: dict[str, dict[str, Any]] = {}
    for view_id, spec in _discover_face_views(raw_dir, raw_manifest).items():
        view_dir = raw_dir / "face" / view_id
        face_items = [
            PackItem(key=(grp, name), image=_load_rgba(_resolve_input_path(raw_dir, rel, view_dir), scale), extra={})
            for grp in ("brows", "eyes", "mouths")
            for name, rel in sorted((spec.get(grp) or {}).items())
        ]
        if not spec.get("iris"):
            raise ValueError(f"face view {view_id!r} missing required iris patch")
        face_items.append(PackItem(key=("iris", ""), image=_load_rgba(_resolve_input_path(raw_dir, spec["iris"], view_dir), scale), extra={}))
        if spec.get("bangs"):
            face_items.append(PackItem(key=("bangs", ""), image=_load_rgba(_resolve_input_path(raw_dir, spec["bangs"], view_dir), scale), extra={}))
        pages = _pack_shelf(face_items, max_atlas_size, padding)
        if len(pages) != 1:
            raise ValueError(f"face view {view_id!r} exceeds single {max_atlas_size}x{max_atlas_size} atlas")
        pw, ph, placements = pages[0]
        atlas_id, filename = f"face-{view_id}", f"face-{view_id}.{fmt}"
        _save_atlas(pw, ph, placements, out_dir / filename, fmt, lossless)
        atlases[atlas_id] = {"file": filename, "width": pw, "height": ph, "mime": mime}
        view_entry: dict[str, Any] = {
            "atlas": atlas_id,
            "baseSize": [_clean_num(v * scale) for v in spec.get("baseSize", [128, 128])],
            "anchor": [float(v) for v in spec.get("anchor", [0.5, 0.5])],
            "irisRange": [_clean_num(v * scale) for v in spec.get("irisRange", [8, 6])],
            "brows": {}, "eyes": {}, "iris": [], "mouths": {}, "bangs": None,
        }
        for item, rect in placements:
            kind, name = item.key
            if kind in ("brows", "eyes", "mouths"):
                view_entry[kind][name] = rect
            else:
                view_entry[kind] = rect
        face_out[view_id] = view_entry
    return face_out


def pack_profile(
    raw_dir: Path, out_dir: Path, profile: str,
    max_atlas_size: int = DEFAULT_MAX_ATLAS, padding: int = DEFAULT_PADDING,
    fmt: str = "webp", lossless: bool = False, *, mature_full_height: int | None = None,
) -> dict[str, Any]:
    """Pack raw frames & face patches for a given profile ('full' or 'lite')."""
    if profile not in VALID_PROFILES or fmt not in VALID_FORMATS or not (1 <= max_atlas_size <= DEFAULT_MAX_ATLAS) or padding < 0:
        raise ValueError("invalid profile, format, max-atlas-size, or padding")
    raw_manifest = json.loads((raw_dir / "raw_manifest.json").read_text(encoding="utf-8"))
    if not isinstance(raw_manifest, dict):
        raise ValueError("raw_manifest.json must be a JSON object")

    def render(destination: Path) -> dict[str, Any]:
        return _write_profile(raw_manifest, raw_dir, destination, profile, max_atlas_size,
                              padding, fmt, lossless, mature_full_height)

    if "character" not in raw_manifest:
        return render(out_dir)

    # A rejected replacement must not have already overwritten the atlas
    # pages referenced by the last successfully installed character.
    out_dir.parent.mkdir(parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(prefix=".pack-", dir=out_dir.parent) as staging:
        folder = Path(staging)
        packed = render(folder)
        out_dir.mkdir(exist_ok=True)
        for page in packed["atlases"].values():
            (folder / page["file"]).replace(out_dir / page["file"])
        (folder / "manifest.json").replace(out_dir / "manifest.json")
        return packed


def _write_profile(
    raw_manifest: dict[str, Any], raw_dir: Path, out_dir: Path, profile: str,
    max_atlas_size: int, padding: int, fmt: str, lossless: bool, mature_full_height: int | None,
) -> dict[str, Any]:
    form = raw_manifest.get("form", "q")
    if form not in VALID_FORMS:
        raise ValueError(f"invalid form {form!r}")
    max_height = PROFILE_MAX_HEIGHT[form][profile]
    if mature_full_height is not None:
        if form != "mature" or profile != "full":
            raise ValueError("--mature-full-height requires the mature form and full profile")
        if not _is_int(mature_full_height) or mature_full_height not in MATURE_FULL_HEIGHTS:
            raise ValueError(f"--mature-full-height must be one of {MATURE_FULL_HEIGHTS}")
        max_height = mature_full_height
    _validate_hit_zones(raw_manifest.get("hitZones"))
    raw_clips = raw_manifest.get("clips") or {}
    if not isinstance(raw_clips, dict) or "idle" not in raw_clips:
        raise ValueError("raw_manifest.json must define clips including 'idle'")

    selected_clip_ids = [cid for cid in raw_clips if profile == "full" or cid in CORE_CLIPS]
    resolved_clips: dict[str, list[tuple[Path, dict[str, Any] | None]]] = {}
    max_raw_w, max_raw_h = raw_manifest.get("designWidth") or 0, raw_manifest.get("designHeight") or 0
    for cid in selected_clip_ids:
        raw_frames = raw_clips[cid].get("frames") or []
        if not raw_frames:
            raise ValueError(f"clip {cid!r} has no frames")
        entries = []
        for entry in raw_frames:
            rel = entry if isinstance(entry, str) else (entry.get("file") or entry.get("path") or entry.get("src")) if isinstance(entry, dict) else None
            head = entry.get("head") if isinstance(entry, dict) else None
            if rel is None:
                raise ValueError(f"invalid frame entry in {cid!r}")
            path = _resolve_input_path(raw_dir, rel)
            with Image.open(path) as im:
                max_raw_w, max_raw_h = max(max_raw_w, im.width), max(max_raw_h, im.height)
            entries.append((path, head))
        resolved_clips[cid] = entries

    scale = min(1.0, max_height / max_raw_h)
    design_w, design_h = max(1, round(max_raw_w * scale)), max(1, round(max_raw_h * scale))
    out_dir.mkdir(parents=True, exist_ok=True)
    mime = "image/webp" if fmt == "webp" else "image/png"
    atlases: dict[str, dict[str, Any]] = {}
    clips_out: dict[str, dict[str, Any]] = {}
    default_pivot = raw_manifest.get("pivot", [0.5, 1.0])

    for cid in selected_clip_ids:
        if not ATLAS_ID_RE.match(cid):
            raise ValueError(f"clip id {cid!r} cannot form a safe atlas filename")
        spec = raw_clips[cid]
        pivot = spec.get("pivot", default_pivot)
        pivot_x, pivot_y = float(pivot[0]) * design_w, float(pivot[1]) * design_h
        pack_items: list[PackItem] = []
        for idx, (path, head) in enumerate(resolved_clips[cid]):
            cropped, (x0, y0, _, _) = _tight_alpha_crop(_load_rgba(path, scale))
            pack_items.append(PackItem(key=(cid, idx), image=cropped, extra={"offset": [_clean_num(x0 - pivot_x), _clean_num(y0 - pivot_y)], "head": head}))

        pages = _pack_shelf(pack_items, max_atlas_size, padding)
        frame_results: list[dict[str, Any] | None] = [None] * len(pack_items)
        for p_idx, (pw, ph, placements) in enumerate(pages, start=1):
            atlas_id = f"{cid}-{p_idx:02d}" if len(pages) > 1 else cid
            filename = f"{atlas_id}.{fmt}"
            _save_atlas(pw, ph, placements, out_dir / filename, fmt, lossless)
            atlases[atlas_id] = {"file": filename, "width": pw, "height": ph, "mime": mime}
            for item, rect in placements:
                f_obj: dict[str, Any] = {"atlas": atlas_id, "rect": rect, "offset": item.extra["offset"]}
                if item.extra["head"] is not None:
                    f_obj["head"] = item.extra["head"]
                frame_results[item.key[1]] = f_obj
        clip_entry: dict[str, Any] = {
            "fps": spec.get("fps", 12), "loop": bool(spec.get("loop", True)), "facing": spec.get("facing", "front"),
            "mirrorable": bool(spec.get("mirrorable", True)), "faceOverlay": spec.get("faceOverlay", "none"),
            "pivot": [float(pivot[0]), float(pivot[1])], "frames": frame_results,
        }
        if spec.get("faceView") is not None:
            clip_entry["faceView"] = spec["faceView"]
        if "gait" in spec:
            clip_entry["gait"] = spec["gait"]
        clips_out[cid] = clip_entry

    face_out = _pack_face_views(raw_dir, out_dir, raw_manifest, scale, max_atlas_size, padding, fmt, lossless, atlases)
    manifest: dict[str, Any] = {
        "apiVersion": API_VERSION, "format": FORMAT_ID, "form": form,
        "profile": profile, "designWidth": design_w, "designHeight": design_h,
        "bounds": [0, 0, design_w, design_h], "defaultClip": "idle", "padding": padding,
        "hitZones": raw_manifest["hitZones"], "atlases": atlases, "clips": clips_out,
    }
    if face_out:
        manifest["face"] = face_out
    if "character" in raw_manifest:
        manifest["character"] = raw_manifest["character"]
    validate_manifest(manifest, out_dir)
    (out_dir / "manifest.json").write_text(json.dumps(manifest, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    return manifest


def write_review_html(review_path: Path, profiles: dict[str, tuple[Path, dict[str, Any]]]) -> None:
    """Write a self-contained offline review.html (zero external URLs)."""
    review_path.parent.mkdir(parents=True, exist_ok=True)
    payload = {
        prof: {"base": "." if (rel := Path(os.path.relpath(out_dir, review_path.parent)).as_posix()) == "." else rel, "manifest": manifest}
        for prof, (out_dir, manifest) in profiles.items()
    }
    safe_json = json.dumps(payload, ensure_ascii=False).replace("</", "<\\/")
    title = html.escape(f"Aqua Sprite Review ({'/'.join(profiles.keys())})")
    doc = (
        f"<!doctype html><html lang=\"en\"><head><meta charset=\"utf-8\"><title>{title}</title><style>"
        "body{margin:0;font:13px/1.4 system-ui,sans-serif;background:#181b20;color:#e8edf2;display:flex;flex-direction:column;min-height:100vh}"
        ".bar{display:flex;flex-wrap:wrap;gap:8px;align-items:center;padding:10px 14px;background:#22262e;border-bottom:1px solid #343a46}"
        "button,select,label{font:inherit;color:inherit}button,select{background:#2e3440;border:1px solid #434c5e;border-radius:6px;padding:4px 10px;cursor:pointer}"
        "button.active{background:#3b82f6;border-color:#60a5fa;color:#fff}button:disabled{opacity:.4;cursor:not-allowed}"
        ".stage{flex:1;display:flex;align-items:center;justify-content:center;padding:24px}.bg-checker{background:repeating-conic-gradient(#2c313c 0% 25%,#22262e 0% 50%) 50%/20px 20px}"
        ".bg-dark{background:#111318}.bg-light{background:#eef2f7}canvas{max-width:92vw;max-height:76vh;border:1px solid rgba(128,128,128,.35)}"
        ".info{padding:6px 14px;background:#1e222a;border-top:1px solid #343a46;font-family:monospace;font-size:12px}</style></head><body><div class=\"bar\">"
        "<button id=\"prof-full\">Full</button><button id=\"prof-lite\">Lite</button><select id=\"clip-select\"></select>"
        "<button id=\"play-btn\">Pause</button><button id=\"prev-btn\">Prev</button><button id=\"next-btn\">Next</button>"
        "<button data-bg=\"checker\" class=\"active\">Checker</button><button data-bg=\"dark\">Dark</button><button data-bg=\"light\">Light</button>"
        "<label><input type=\"checkbox\" id=\"flip-cb\"> Flip H</label><label><input type=\"checkbox\" id=\"pivot-cb\" checked> Pivot</label>"
        "<label><input type=\"checkbox\" id=\"zones-cb\" checked> HitZones</label></div><div id=\"stage\" class=\"stage bg-checker\"><canvas id=\"cv\"></canvas></div>"
        f"<div id=\"info\" class=\"info\"></div><script id=\"pack-data\" type=\"application/json\">{safe_json}</script><script>"
        "const PACKS=JSON.parse(document.getElementById('pack-data').textContent),keys=Object.keys(PACKS);let prof=PACKS.full?'full':keys[0],clipId='',frameIdx=0,playing=true,lastTs=0,acc=0;"
        "const imgs=new Map(),cv=document.getElementById('cv'),ctx=cv.getContext('2d'),clipSel=document.getElementById('clip-select'),btnFull=document.getElementById('prof-full'),btnLite=document.getElementById('prof-lite'),playBtn=document.getElementById('play-btn'),flipCb=document.getElementById('flip-cb'),pivotCb=document.getElementById('pivot-cb'),zonesCb=document.getElementById('zones-cb'),info=document.getElementById('info');"
        "btnFull.disabled=!PACKS.full;btnLite.disabled=!PACKS.lite;"
        "function loadAtlas(p,id){const k=p+':'+id;if(!imgs.has(k)){const im=new Image();im.onload=draw;im.src=PACKS[p].base+'/'+PACKS[p].manifest.atlases[id].file;imgs.set(k,im);}return imgs.get(k);}"
        "function setProfile(p){prof=p;btnFull.classList.toggle('active',p==='full');btnLite.classList.toggle('active',p==='lite');const m=PACKS[p].manifest;cv.width=m.designWidth;cv.height=m.designHeight;clipSel.innerHTML='';Object.keys(m.clips).forEach(c=>{const o=document.createElement('option');o.value=o.textContent=c;clipSel.appendChild(o);});clipId=m.clips[clipId]?clipId:m.defaultClip;clipSel.value=clipId;frameIdx=0;acc=0;draw();}"
        "function draw(){const m=PACKS[prof].manifest,clip=m.clips[clipId],fr=clip.frames[frameIdx%clip.frames.length];ctx.clearRect(0,0,cv.width,cv.height);const im=loadAtlas(prof,fr.atlas),px=clip.pivot[0]*m.designWidth,py=clip.pivot[1]*m.designHeight,[rx,ry,rw,rh]=fr.rect,[dx,dy]=fr.offset;"
        "if(im.complete&&im.naturalWidth>0){ctx.save();if(flipCb.checked){ctx.translate(px,0);ctx.scale(-1,1);ctx.drawImage(im,rx,ry,rw,rh,dx,py+dy,rw,rh);}else{ctx.drawImage(im,rx,ry,rw,rh,px+dx,py+dy,rw,rh);}ctx.restore();}"
        "if(zonesCb.checked){const colors={head:'#38bdf8',body:'#4ade80',tail:'#f472b6'};ctx.save();ctx.lineWidth=2;for(const[k,[x0,y0,x1,y1]]of Object.entries(m.hitZones)){ctx.strokeStyle=colors[k]||'#fbbf24';ctx.strokeRect(x0*m.designWidth,y0*m.designHeight,(x1-x0)*m.designWidth,(y1-y0)*m.designHeight);ctx.fillStyle=ctx.strokeStyle;ctx.fillText(k,x0*m.designWidth+4,y0*m.designHeight+14);}ctx.restore();}"
        "if(pivotCb.checked){ctx.save();ctx.strokeStyle='#f43f5e';ctx.lineWidth=1.5;ctx.beginPath();ctx.moveTo(px-14,py);ctx.lineTo(px+14,py);ctx.moveTo(px,py-14);ctx.lineTo(px,py+14);ctx.stroke();ctx.restore();}"
        "info.textContent=`${prof} | ${clipId} | frame ${frameIdx+1}/${clip.frames.length} | atlas=${fr.atlas} rect=[${fr.rect}] offset=[${fr.offset}]`;}"
        "btnFull.onclick=()=>setProfile('full');btnLite.onclick=()=>setProfile('lite');clipSel.onchange=()=>{clipId=clipSel.value;frameIdx=0;acc=0;draw();};playBtn.onclick=()=>{playing=!playing;playBtn.textContent=playing?'Pause':'Play';};"
        "document.getElementById('prev-btn').onclick=()=>{const n=PACKS[prof].manifest.clips[clipId].frames.length;frameIdx=(frameIdx-1+n)%n;draw();};document.getElementById('next-btn').onclick=()=>{const n=PACKS[prof].manifest.clips[clipId].frames.length;frameIdx=(frameIdx+1)%n;draw();};"
        "document.querySelectorAll('[data-bg]').forEach(b=>b.onclick=()=>{document.querySelectorAll('[data-bg]').forEach(x=>x.classList.remove('active'));b.classList.add('active');document.getElementById('stage').className='stage bg-'+b.dataset.bg;});"
        "[flipCb,pivotCb,zonesCb].forEach(c=>c.onchange=draw);setProfile(prof);"
        "requestAnimationFrame(function tick(ts){if(lastTs&&playing){const clip=PACKS[prof].manifest.clips[clipId],dt=1/clip.fps;acc+=(ts-lastTs)/1000;if(acc>=dt){acc%=dt;if(frameIdx+1<clip.frames.length)frameIdx++;else if(clip.loop)frameIdx=0;draw();}}lastTs=ts;requestAnimationFrame(tick);});"
        "</script></body></html>"
    )
    review_path.write_text(doc, encoding="utf-8")


def main(argv: list[str] | None = None) -> int:
    p = argparse.ArgumentParser(description="Pack Aqua sprite frames into WebP/PNG atlases.")
    p.add_argument("--input", required=True, type=Path)
    p.add_argument("--output-full", type=Path,
                   help="Full pack directory. For external pets, use characters/<character.id>.")
    p.add_argument("--output-lite", type=Path,
                   help="Lightweight preview only. Not installable as a desktop pet.")
    p.add_argument("--mature-full-height", type=int, choices=MATURE_FULL_HEIGHTS,
                   help=f"Height cap in pixels for mature full only (default {MATURE_FULL_HEIGHTS[0]}). Never upscales.")
    p.add_argument("--review", type=Path)
    p.add_argument("--max-atlas-size", type=int, default=DEFAULT_MAX_ATLAS)
    p.add_argument("--padding", type=int, default=DEFAULT_PADDING)
    p.add_argument("--format", choices=VALID_FORMATS, default="webp")
    p.add_argument("--lossless", action="store_true")
    a = p.parse_args(argv)
    if a.output_full is None and a.output_lite is None:
        p.error("at least one of --output-full or --output-lite is required")
    if a.mature_full_height is not None and a.output_full is None:
        p.error("--mature-full-height requires --output-full")
    profiles: dict[str, tuple[Path, dict[str, Any]]] = {}
    try:
        for prof, out in (("full", a.output_full), ("lite", a.output_lite)):
            if out is not None:
                profiles[prof] = (out, pack_profile(
                    a.input, out, prof, a.max_atlas_size, a.padding, a.format, a.lossless,
                    mature_full_height=a.mature_full_height if prof == "full" else None,
                ))
        if a.review is not None:
            write_review_html(a.review, profiles)
    except (ValueError, OSError, KeyError, json.JSONDecodeError) as exc:
        print(f"error: {exc}", file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
