"""Run a single Nano Banana 3 comparison request against a local P1 master."""

import argparse
import base64
import binascii
from dataclasses import dataclass
from datetime import datetime, timezone
import hashlib
from io import BytesIO
import json
import logging
import math
import os
from pathlib import Path
import re
import shlex
import time
import warnings

from PIL import Image

from preflight import PreflightParser, ROOT, verify_png


MODEL = "gemini-nano-banana-3"
API_VERSION = "v1beta"
GEMINI_DEVELOPER_BASE_URL = "https://generativelanguage.googleapis.com"
TIMEOUT_MS = 300_000
IMAGE_SIZE = "2K"
MIME_EXTENSIONS = {
    "image/svg+xml": ".svg",
    "image/png": ".png",
    "image/jpeg": ".jpg",
    "image/webp": ".webp",
    "image/avif": ".avif",
    "image/gif": ".gif",
}
ASPECT_RATIOS = (
    "1:1", "1:4", "4:1", "1:8", "8:1", "2:3", "3:2", "3:4", "4:3",
    "4:5", "5:4", "9:16", "16:9", "21:9",
)
LAYERS = (
    ("tail", "The whale tail, including its visible root, shaft, fins and flukes. "
     "Complete the part of the tail root hidden by the clothed body. Keep its attachment point."),
    ("back_hair", "Only hair behind the head or body, with strands completed beneath the overlaps."),
    ("body_outfit", "The clothed body below the head, including the neck, arms, hands, outfit, "
     "attached clothing accessories, legs and shoes. Restore the garment under hair and preserve the outfit."),
    ("face_eye_whites", "The clean head and face without front or back hair. Keep ears, brows, "
     "nose, mouth, eyelids, lashes, and intact eye whites. Complete the forehead and face hidden by bangs. "
     "Exclude irises, pupils and their highlights."),
    ("iris_pupils_highlights", "Only the two irises, pupils and their highlights, with each iris "
     "completed behind the eyelids. Keep the original size, position, color and catchlights."),
    ("front_hair", "Bangs and all locks in front of the face or body, with any accessories "
     "attached to those locks. Complete hidden strand attachment points."),
)
PROMPT_ORDERS = {
    "svg": "Return one editable layered SVG with exactly six separately movable top-level groups. "
           "Use the layer identifiers as group IDs and use a transparent full-canvas viewBox. "
           "Embedded raster plates are allowed to preserve the painting. The preview may be flattened.",
    "png": "Return exactly six separate transparent RGBA PNG images in response order, one image "
           "per layer. The first image is the isolated tail layer. Do not add an empty base image, "
           "background plate, flattened preview, contact sheet, or extra output image.",
}
CREDENTIAL_KEYS = ("GEMINI_API_KEY", "GOOGLE_API_KEY")
RESPONSE_STATUSES = {
    "completed", "failed", "incomplete", "cancelled", "requires_action",
    "requires_approval", "requires_continuation", "in_progress", "queued",
}


class PipelineError(Exception):
    """A diagnostic suitable for display without request or credential data."""


@dataclass(frozen=True)
class Master:
    data: bytes
    size: tuple[int, int]


def destination(form: str, mode: str, attempt: int) -> tuple[Path, Path]:
    private = ROOT / ".local" / "p1" / "v1" / form
    output = private / mode
    if attempt != 1:
        output /= f"attempt-{attempt:02}"
    source = private / "master.png"
    if any(path.resolve() != path for path in (source, output)):
        raise PipelineError("input and output must stay in the local repository")
    return source, output


def read_master(path: Path) -> Master:
    try:
        data = path.read_bytes()
        with warnings.catch_warnings():
            warnings.simplefilter("error")
            with Image.open(BytesIO(data), formats=("PNG",)) as image:
                size = image.size
                if image.n_frames != 1:
                    raise PipelineError("master must be a single-frame PNG")
    except FileNotFoundError:
        raise PipelineError("master PNG is missing") from None
    except (OSError, Image.DecompressionBombError, Image.DecompressionBombWarning):
        raise PipelineError("master PNG is unreadable") from None
    if failure := verify_png(BytesIO(data), size):
        raise PipelineError(f"master: {failure}")
    return Master(data=data, size=size)


def select_aspect_ratio(size: tuple[int, int]) -> str:
    width, height = size
    source = math.log(width / height)

    def distance(ratio: str) -> float:
        horizontal, vertical = map(int, ratio.split(":"))
        return abs(math.log(horizontal / vertical) - source)

    return min(ASPECT_RATIOS, key=distance)


def make_prompt(mode: str, size: tuple[int, int]) -> str:
    width, height = size
    layer_list = "\n".join(
        f"{index}. {layer_id}: {description}"
        for index, (layer_id, description) in enumerate(LAYERS, 1)
    )
    return (
        "Separate this front-facing, fully clothed character master into its animation layers. "
        "Keep the identity, proportions, pose, linework, colors, markings, shading and costume "
        "design closely matched to the input. Preserve the complete silhouette, including the tail. "
        f"The source canvas is {width} by {height}. Keep each layer registered to the same full "
        "canvas at its original position and scale, so the layers stack directly. Keep art in place "
        "without centering, cropping, resizing individual layers or moving their registration. "
        "All pixels outside the intended part should be transparent. Reconstruct only the artwork "
        "belonging to each part where normal overlaps conceal it. Fill underneath overlaps so "
        "small animation motions can expose continuous artwork. Omit background, cast shadow, "
        "labels and layout. Use this order from bottom to top:\n"
        f"{layer_list}\n{PROMPT_ORDERS[mode]}"
    )


def prepare_request(mode: str, master: Master, *, image_size=IMAGE_SIZE, thinking_level="high") -> tuple[str, dict]:
    prompt = make_prompt(mode, master.size)
    generation_config = {"thinking_level": thinking_level}
    response_format = {
        "type": "image", "aspect_ratio": select_aspect_ratio(master.size), "image_size": image_size,
    }
    if mode == "svg":
        generation_config["image_config"] = {"task": "svg_layering"}
    else:
        response_format.update(mime_type="image/png", background="transparent")
    return prompt, {
        "model": MODEL,
        "input": [
            {"type": "image", "mime_type": "image/png", "data": base64.b64encode(master.data).decode("ascii")},
            {"type": "text", "text": prompt},
        ],
        "response_modalities": ["text", "image"],
        "generation_config": generation_config,
        "response_format": response_format,
        "store": False,
        "automatic_continuation": False,
    }


def read_api_key(credential_file: Path | None) -> str:
    if credential_file is None:
        key = next((value for name in CREDENTIAL_KEYS if (value := os.getenv(name))), None)
    else:
        values = {}
        try:
            with credential_file.open(encoding="utf-8-sig") as source:
                for line in source:
                    assignment = re.match(r"^\s*(?:export\s+)?(GEMINI_API_KEY|GOOGLE_API_KEY)\s*=", line)
                    if not assignment:
                        continue
                    words = shlex.split(line[assignment.end():], comments=True)
                    if len(words) > 1:
                        raise ValueError
                    values[assignment[1]] = words[0] if words else ""
        except (OSError, ValueError):
            raise PipelineError("credential file is unreadable") from None
        key = next((value for name in CREDENTIAL_KEYS if (value := values.get(name))), None)
    if not key or not key.strip():
        raise PipelineError("Google Gemini API key is unavailable in the selected source")
    return key.strip()


def client_options():
    from google.genai import types

    return types.HttpOptions(
        api_version=API_VERSION,
        base_url=GEMINI_DEVELOPER_BASE_URL,
        timeout=TIMEOUT_MS,
        retry_options=types.HttpRetryOptions(attempts=1),
    )


def generate_svg_content(client, request: dict):
    from google.genai import types

    source, instruction = request["input"]
    return client.models.generate_content(
        model=request["model"],
        contents=[types.Part.from_bytes(data=base64.b64decode(source["data"]), mime_type=source["mime_type"]),
                  instruction["text"]],
        config=types.GenerateContentConfig(
            response_modalities=["TEXT", "IMAGE"],
            automatic_continuation=False,
            thinking_config=types.ThinkingConfig(
                thinking_level=types.ThinkingLevel(request["generation_config"]["thinking_level"].upper()),
            ),
            image_config=types.ImageConfig(
                aspect_ratio=request["response_format"]["aspect_ratio"],
                image_size=request["response_format"]["image_size"],
                task=types.ImageTask.SVG_LAYERING,
            ),
        ),
    )


def model_identifier(value: object) -> str | None:
    if isinstance(value, str) and re.fullmatch(r"(?:models/)?gemini-[a-z0-9][a-z0-9.-]{0,95}", value):
        return value.removeprefix("models/")
    return None


def write_record(output: Path, record: dict) -> None:
    temporary = output / ".request.json.tmp"
    temporary.write_text(json.dumps(record, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    temporary.replace(output / "request.json")


def provider_error_category(error: Exception, status_code: int) -> str:
    # Match known categories in memory. Never retain the provider message itself.
    message = str(error).casefold()
    if "overload" in message or "high demand" in message or "capacity" in message:
        return "overload"
    if status_code in (408, 504) or re.search(r"\b(?:timed? out|timeout|deadline exceeded)\b", message):
        return "timeout"
    if status_code == 429:
        return "rate_limit"
    if status_code in (401, 403):
        return "authentication_or_access"
    if status_code == 400:
        if re.search(r"\b(?:unsupported|not supported|unknown field|unknown name)\b", message):
            return "unsupported_request"
        return "invalid_request"
    if status_code == 503:
        return "unavailable_unspecified"
    return "unspecified"


def interaction_media(interaction):
    for step_index, step in enumerate(interaction.steps or []):
        if step.type != "model_output":
            continue
        for part_index, item in enumerate(step.content or []):
            if item.type != "image" or not item.data:
                continue
            try:
                data = base64.b64decode(item.data, validate=True)
            except (ValueError, binascii.Error):
                data = None
            yield {"step_index": step_index, "part_index": part_index}, item.mime_type, data


def content_media(content):
    for candidate_index, candidate in enumerate(content.candidates or []):
        if not candidate.content:
            continue
        for part_index, part in enumerate(candidate.content.parts or []):
            if part.thought or not part.inline_data or not part.inline_data.data:
                continue
            yield ({"candidate_index": candidate_index, "part_index": part_index},
                   part.inline_data.mime_type, part.inline_data.data)


def save_response(output: Path, record: dict, interaction) -> int:
    record["reported_model"] = model_identifier(interaction.model)
    record["model_version"] = model_identifier(getattr(interaction, "model_version", None))
    status = interaction.status
    record["provider_status"] = status if status in RESPONSE_STATUSES else "unknown"
    return save_media(output, record, interaction_media(interaction), complete=status == "completed")


def save_content_response(output: Path, record: dict, content) -> int:
    record["model_version"] = model_identifier(content.model_version)
    candidates = content.candidates or []
    complete = bool(candidates and candidates[0].finish_reason == "STOP")
    record["provider_status"] = "stop" if complete else "incomplete"
    return save_media(output, record, content_media(content), complete=complete)


def save_media(output: Path, record: dict, parts, *, complete: bool) -> int:
    invalid_media = 0
    for position, mime, data in parts:
        if not data:
            invalid_media += 1
            continue
        if not isinstance(mime, str) or not re.fullmatch(r"[A-Za-z0-9.+-]{1,40}/[A-Za-z0-9.+-]{1,60}", mime):
            mime = None
        number = len(record["outputs"]) + 1
        filename = f"{number:02}{MIME_EXTENSIONS.get(mime, '.bin')}"
        (output / filename).write_bytes(data)
        record["outputs"].append({
            "filename": filename, "mime_type": mime, **position, "bytes": len(data),
        })
        # A whole painting can be sent back for revision. Pin exactly what came back.
        if record.get("stage") == "scene":
            record["outputs"][-1]["sha256"] = hashlib.sha256(data).hexdigest()
    record["invalid_media_parts"] = invalid_media
    if not complete:
        record["status"] = "incomplete_response"
    elif not record["outputs"]:
        record["status"] = "no_media"
    elif invalid_media:
        record["status"] = "partial_media"
    else:
        record["status"] = "received"
    return int(record["status"] != "received")


def run_request(client, output: Path, record: dict, request: dict, *, generate_content=False) -> int:
    try:
        output.mkdir(parents=True, exist_ok=False)
    except FileExistsError:
        raise PipelineError("attempt directory already exists; inspect its recorded result") from None
    write_record(output, record)
    start = time.monotonic()
    try:
        response = generate_svg_content(client, request) if generate_content else client.interactions.create(**request)
    except Exception as exc:
        # SDK error strings can contain the request URL, key, or provider account details.
        status_code = getattr(exc, "status_code", None) or getattr(exc, "code", None)
        if type(status_code) is int and 400 <= status_code <= 599:
            record["http_status"] = status_code
            record["provider_error_category"] = provider_error_category(exc, status_code)
            record["status"] = (
                "provider_error" if status_code < 500 and status_code != 408 else "request_outcome_unknown"
            )
        elif isinstance(exc, TimeoutError) or "timeout" in type(exc).__name__.lower():
            record["status"] = "timeout_unknown"
        else:
            record["status"] = "request_outcome_unknown"
        return 1
    else:
        if generate_content:
            return save_content_response(output, record, response)
        return save_response(output, record, response)
    finally:
        record["duration_seconds"] = round(time.monotonic() - start, 3)
        write_record(output, record)


def main() -> int:
    parser = PreflightParser(prog="aqua-avatar-nano-banana-layers", allow_abbrev=False)
    parser.add_argument("--form", required=True, choices=("q", "mature"))
    parser.add_argument("--mode", required=True, choices=("svg", "png"))
    parser.add_argument("--attempt", type=int, default=1, help="use a new directory for a separate attempt")
    parser.add_argument("--generate-content", action="store_true", help="use the alternate official SVG endpoint")
    parser.add_argument("--svg-size", choices=("1K", "2K"), default=IMAGE_SIZE)
    parser.add_argument("--svg-thinking", choices=("medium", "high"), default="high")
    parser.add_argument("--credential-file", type=Path, help="optionally read Gemini credentials from a local .env")
    parser.add_argument("--run", action="store_true", help="send the single billable model request")
    args = parser.parse_args()
    svg_options = args.generate_content or args.svg_size != IMAGE_SIZE or args.svg_thinking != "high"
    if args.attempt < 1 or (svg_options and args.mode != "svg"):
        parser.error("invalid attempt or endpoint")
    # Disable dependency logs. Only the allowlisted receipt and summary may leave the request code.
    logging.disable(logging.CRITICAL)
    try:
        source, output = destination(args.form, args.mode, args.attempt)
        master = read_master(source)
        prompt, request = prepare_request(args.mode, master, image_size=args.svg_size, thinking_level=args.svg_thinking)
        if not args.run:
            if args.credential_file is not None:
                read_api_key(args.credential_file)
            width, height = master.size
            ratio = request["response_format"]["aspect_ratio"]
            print(f"{args.form} {args.mode}: ready ({width}x{height}, {ratio}, {args.svg_size}, {args.svg_thinking})")
            return 0

        from google import genai

        record = {
            "schema_version": 1,
            "form": args.form,
            "mode": args.mode,
            "attempt": args.attempt,
            "status": "started",
            "started_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "api": "Gemini Developer API " + ("GenerateContent" if args.generate_content else "Interactions"),
            "api_version": API_VERSION,
            "sdk_version": genai.__version__,
            "requested_model": MODEL,
            "reported_model": None,
            "model_version": None,
            "master_size": list(master.size),
            "master_sha256": hashlib.sha256(master.data).hexdigest(),
            "layer_order": [layer_id for layer_id, _ in LAYERS],
            "prompt": prompt,
            "store": None if args.generate_content else request["store"],
            "automatic_continuation": request["automatic_continuation"],
            "client_max_attempts": 1,
            "client_timeout_ms": TIMEOUT_MS,
            "response_format": request["response_format"],
            "generation_config": request["generation_config"],
            "outputs": [],
        }
        key = read_api_key(args.credential_file)
        with genai.Client(api_key=key, enterprise=False, http_options=client_options()) as client:
            result = run_request(client, output, record, request, generate_content=args.generate_content)
        http_status = f", HTTP {record['http_status']}" if "http_status" in record else ""
        category = f", {record['provider_error_category']}" if "provider_error_category" in record else ""
        print(f"{args.form} {args.mode}: {record['status']} ({len(record['outputs'])} media{http_status}{category})")
        return result
    except PipelineError as exc:
        print(f"FAIL: {exc}")
    except ImportError:
        print("FAIL: install the project layers extra with uv")
    except OSError:
        print("FAIL: could not access a local pipeline file")
    except Exception:
        print("FAIL: pipeline stopped without a completed receipt")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
