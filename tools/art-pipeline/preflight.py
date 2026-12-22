"""Validate the local reference sheets without disclosing their paths."""

import argparse
import json
import os
from pathlib import Path
import stat
from typing import BinaryIO
import warnings

from PIL import Image


ROOT = Path(__file__).resolve().parents[2]
# PNG IEND consists of a zero length, the chunk type, and a fixed CRC.
PNG_IEND = b"\0\0\0\0IEND\xae\x42\x60\x82"
SLOTS = (
    "q-design-sheet",
    "q-anatomy-sheet",
    "mature-design-sheet",
    "mature-anatomy-sheet",
)


class ConfigError(Exception):
    """A configuration error with a message safe for preflight output."""


class PreflightParser(argparse.ArgumentParser):
    def error(self, message: str) -> None:
        super().error("unsupported arguments")


def unique_object(pairs: list[tuple[str, object]]) -> dict[str, object]:
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError
        result[key] = value
    return result


def read_json(path: Path, label: str) -> object:
    try:
        return json.loads(path.read_text(encoding="utf-8-sig"), object_pairs_hook=unique_object)
    except FileNotFoundError:
        raise ConfigError(f"{label} is missing") from None
    except OSError:
        raise ConfigError(f"{label} is unreadable") from None
    except (ValueError, RecursionError):
        raise ConfigError(f"{label} contains invalid or duplicate JSON entries") from None


def read_manifest(path: Path) -> dict[str, tuple[int, int]]:
    manifest = read_json(path, "manifest")
    if not isinstance(manifest, dict) or manifest.keys() != {
        "schema_version", "allowed_use", "redistribution_allowed", "references", "references_role", "current_art", "supplementary_art"
    }:
        raise ConfigError("manifest has an invalid structure")
    if type(manifest["schema_version"]) is not int or manifest["schema_version"] != 2:
        raise ConfigError("manifest schema version must be 2")
    if (
        manifest["allowed_use"] != "local-production-reference-only"
        or manifest["redistribution_allowed"] is not False
    ):
        raise ConfigError("manifest must limit use to local production reference without redistribution")

    if manifest["references_role"] != "legacy-control":
        raise ConfigError("the four original reference slots must be marked legacy-control")
    extra = manifest["supplementary_art"]
    if not isinstance(extra, dict) or any(not isinstance(v,dict) or v.get("form") not in ("chibi","mature") or v.get("source") != "author-approved-generated" or v.get("use") != "visual-review-only" or v.get("calibrated") is not False for v in extra.values()):
        raise ConfigError("supplementary artwork must be identified and limited to visual review")
    entries = manifest["references"]
    if not isinstance(entries, dict) or entries.keys() != set(SLOTS):
        raise ConfigError("manifest must contain the four reference slots")
    dimensions = {}
    for slot in SLOTS:
        entry = entries[slot]
        if not isinstance(entry, dict) or entry.keys() != {"format", "width", "height"}:
            raise ConfigError(f"{slot} manifest entry must declare format, width and height")
        if entry["format"] != "PNG":
            raise ConfigError(f"{slot} manifest format must be PNG")
        width, height = entry["width"], entry["height"]
        if type(width) is not int or type(height) is not int or min(width, height) < 1:
            raise ConfigError(f"{slot} manifest dimensions must be positive integers")
        dimensions[slot] = (width, height)
    return dimensions


def read_bindings(path: Path) -> dict[str, Path]:
    bindings = read_json(path, "local reference map")
    if not isinstance(bindings, dict) or bindings.keys() != set(SLOTS):
        raise ConfigError("local reference map must contain the four reference slots")
    paths = {}
    for slot in SLOTS:
        value = bindings[slot]
        if not isinstance(value, str) or "\0" in value:
            raise ConfigError(f"{slot} requires an absolute local file path")
        if value.replace("\\", "/").startswith(("//", "/??/")):
            raise ConfigError(f"{slot} requires a local path outside UNC shares and device namespaces")
        target = Path(value)
        if not target.is_absolute():
            raise ConfigError(f"{slot} requires an absolute local file path")
        paths[slot] = target
    return paths


def verify_png(source: BinaryIO, expected_size: tuple[int, int]) -> str | None:
    failure = "PNG verification failed"
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error")
            with Image.open(source, formats=("PNG",)) as image:
                if image.size != expected_size:
                    width, height = image.size
                    return f"dimensions differ from manifest (found {width}x{height})"
                image.verify()

            # Pillow verification stops at the IEND header. Check the full terminal chunk.
            source.seek(-len(PNG_IEND), os.SEEK_END)
            if source.read(len(PNG_IEND)) != PNG_IEND:
                return "PNG terminal IEND is invalid"

            failure = "PNG pixel decoding failed"
            with Image.open(source, formats=("PNG",)) as image:
                for frame in range(image.n_frames):
                    image.seek(frame)
                    image.load()
    except Image.UnidentifiedImageError:
        return "file is not a readable PNG"
    except (Image.DecompressionBombError, Image.DecompressionBombWarning):
        return "dimensions exceed safe decoding limits"
    except Exception:
        # Decoder errors and warnings can contain filenames or embedded metadata.
        return failure
    return None


def check_file(
    path: Path,
    expected_size: tuple[int, int],
    targets: dict[tuple[int, int], str],
    slot: str,
) -> str | None:
    try:
        if not stat.S_ISREG(path.stat().st_mode):
            return "target is not a regular file"
        with path.open("rb") as source:
            file_stat = os.fstat(source.fileno())
            identity = (file_stat.st_dev, file_stat.st_ino)
            if identity in targets:
                return f"same file target as {targets[identity]}"
            targets[identity] = slot
            return verify_png(source, expected_size)
    except FileNotFoundError:
        return "file is missing"
    except (OSError, ValueError):
        return "file is unreadable"


def main() -> int:
    parser = PreflightParser(prog="aqua-avatar-reference-preflight", allow_abbrev=False)
    parser.add_argument(
        "--manifest-only",
        action="store_true",
        help="check the public manifest without reading local bindings or image files",
    )
    parser.add_argument("--legacy-control", action="store_true", help="validate the archived four slots rather than the current artwork")
    args = parser.parse_args()
    mode = "manifest-only" if args.manifest_only else "strict"
    print(f"Reference preflight mode: {mode}")
    try:
        manifest_path = ROOT / "assets" / "references.json"
        dimensions = read_manifest(manifest_path)
        if args.legacy_control:
            bindings = None if args.manifest_only else read_bindings(ROOT / ".local" / "references.json")
        else:
            from harness.art_sources import current_spec, resolve_pack, SHEET_PANEL_SPECS
            try:
                pack_id, sizes = current_spec(manifest_path)
                directory = None if args.manifest_only else resolve_pack(bindings=ROOT / ".local" / "references.json")
            except (KeyError, TypeError, ValueError, OSError):
                raise ConfigError("current six-sheet manifest or local locator is invalid/incomplete; set AQUA_ART_REFERENCE_DIR") from None
            dimensions = {SHEET_PANEL_SPECS[f][s]["file"]: size for (f,s),size in sizes.items()}
            bindings = {name: directory / name for name in dimensions} if directory else None
            print(f"Current art: {pack_id}")
    except ConfigError as error:
        print(f"FAIL: {error}")
        return 1

    targets = {}
    failed = False
    for slot, expected_size in dimensions.items():
        width, height = expected_size
        failure = check_file(bindings[slot], expected_size, targets, slot) if bindings else None
        if failure:
            print(f"{slot}: FAIL (expected PNG {width}x{height}; {failure})")
            failed = True
        else:
            print(f"{slot}: OK (PNG {width}x{height})")
    return int(failed)


if __name__ == "__main__":
    raise SystemExit(main())
