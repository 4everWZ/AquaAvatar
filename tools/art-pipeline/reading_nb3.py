"""Make a full reading illustration for review, or an individual production plate."""

import hashlib
import json
import logging
from datetime import datetime, timezone
from pathlib import Path

from nano_banana_layers import (
    API_VERSION, MODEL, ROOT, TIMEOUT_MS, PipelineError, PreflightParser, client_options,
    prepare_request, read_api_key, read_master, run_request,
)
from reading_layers import PORTRAIT, local_path
from reading_scene import SCENE, COMPOSITIONS, REVISE

ATLAS = "source-assets/mature/atlas"
QUIET_SHEET = "aqua-quiet-01.png"

LAYERS = """Separate the supplied finished reading illustration into exactly FOUR transparent
RGBA PNG images, registered to the exact same full canvas, pixel positions and scale as the source.
Preserve all visible pixels, colors, character design, pose, shading, face, fingers and book art.
Return four independent images in this back-to-front order:
1. ONLY the complete whale tail, including flukes and its root behind the seated body.
2. ONLY the long flowing hair behind the shoulders, completing the hidden locks behind the torso.
3. The entire seated character including face with the ORIGINAL OPEN reading eyes and closed
mouth, ears, neck, clothing, shoes, hands and open book. Remove all hair and headband, reconstruct
the clean forehead, temples and clothing behind it. No holes in the face.
4. ONLY the foreground hair, crown, headband, bows, curled antenna, bangs and front sidelocks.
Keep the entire original canvas for EACH output. Do not move or resize individual parts. Extend
the occluded artwork only underneath overlaps to enable animation. Outside each part must be true
transparency. No contact sheet, labels, combined preview, furniture or extra images."""

EXPRESSIONS = {
    "blink": "Her eyes are gently and completely closed for a natural blink. Keep lips closed.",
    "look": "She lifts her pupils to look directly at the viewer, bright friendly eyes and closed lips.",
    "speak": "She looks up at the viewer and is speaking with a warm, open smiling mouth, visible tongue.",
    "small": "Her lips part just a little in a small rounded o vowel while speaking softly.",
    "half": "She is midway through a blink with eyelids half lowered, lashes across pupils.",
}
EDIT = """Edit the supplied full-body seated reading illustration in place. Only change the eyes
or mouth as described. Preserve the face shape, nose, head angle, body, fingers, hair, book, dress
and tail pixel-for-pixel exactly. Identical framing and scale on the full transparent canvas.
Return a single transparent RGBA PNG. """
PROMPTS = {"scene": SCENE, "layers": LAYERS, **{k: EDIT + v for k, v in EXPRESSIONS.items()}}


def private_root() -> Path:
    root = ROOT / ".local"
    if root.resolve() != root:
        raise PipelineError("reference directory must not be aliased")
    return root


def registered_sheet():
    """The local atlas verifies a fixed identity sheet. It cannot select another file."""
    root = private_root()
    manifest = local_path(root, f"{ATLAS}/manifest.json")
    atlas = json.loads(manifest.read_text(encoding="utf-8"))
    matches = [sheet for sheet in atlas["sheets"] if sheet.get("file") == QUIET_SHEET]
    if atlas.get("version") != 2 or len(matches) != 1 or not matches[0].get("sha256"):
        raise PipelineError("the Mature atlas must register the quiet standing sheet once with its SHA-256")
    master = read_master(local_path(root, f"{ATLAS}/{QUIET_SHEET}"))
    if matches[0]["sha256"] != hashlib.sha256(master.data).hexdigest():
        raise PipelineError("the quiet standing sheet does not match the Mature atlas")
    return master


def registered_portrait():
    """Layers and facial edits require the registered reading artwork."""
    root = private_root()
    source = local_path(root, PORTRAIT)
    report = local_path(root, "reading/review/quality.json")
    record = json.loads(report.read_text(encoding="utf-8"))
    master = read_master(source)
    if record.get("reference_sha256", {}).get(source.name) != hashlib.sha256(master.data).hexdigest():
        raise PipelineError("rebuild the registered portrait before using it as a reference")
    return master


def reviewed_scene(attempt: int):
    """Only a complete scene produced from the current registered reference is eligible."""
    root = private_root()
    name = f"reading/nb3/scene-{attempt:02}"
    receipt = local_path(root, f"{name}/request.json")
    data = json.loads(receipt.read_text(encoding="utf-8"))
    if data.get("revised_from") is not None or data.get("composition") not in COMPOSITIONS:
        raise PipelineError("select a first-pass illustration")
    source = registered_sheet()
    if (data.get("status") != "received" or data.get("stage") != "scene"
            or data.get("prompt") != COMPOSITIONS[data["composition"]][1]
            or data.get("attempt") != attempt or data.get("requested_model") != MODEL
            or data.get("master_sha256") != hashlib.sha256(source.data).hexdigest()):
        raise PipelineError("not a completed scene for this character")
    item, = data["outputs"]
    scene = read_master(local_path(root, f"{name}/01.png"))
    if (item.get("filename") != "01.png" or item.get("mime_type") != "image/png"
            or item.get("bytes") != len(scene.data)
            or item.get("sha256") != hashlib.sha256(scene.data).hexdigest()):
        raise PipelineError("image does not match the scene receipt")
    return scene


def prepare_illustration(master, composition: str | None):
    """Keep image input and model settings, omit cutout and layer instructions."""
    _, request = prepare_request("png", master)
    request["response_format"].pop("background", None)
    prompt = REVISE
    if composition:
        aspect, prompt = COMPOSITIONS[composition]
        request["response_format"]["aspect_ratio"] = aspect
    request["input"][-1]["text"] = prompt
    return prompt, request


def main(argv=None) -> int:
    parser = PreflightParser(prog="aqua-reading-nb3", allow_abbrev=False)
    parser.add_argument("stage", choices=PROMPTS)
    parser.add_argument("--attempt", type=int, default=1)
    scene = parser.add_mutually_exclusive_group()
    scene.add_argument("--composition", choices=COMPOSITIONS)
    scene.add_argument("--revise", type=int, metavar="SCENE_NUMBER")
    parser.add_argument("--credential-file", type=Path)
    parser.add_argument("--run", action="store_true")
    args = parser.parse_args(argv)
    if args.attempt < 1 or (args.revise is not None and args.revise < 1):
        parser.error("attempt numbers start at 1")
    if (args.composition or args.revise) and args.stage != "scene":
        parser.error("composition only applies to a complete scene")
    logging.disable(logging.CRITICAL)
    try:
        output = private_root() / "reading/nb3" / f"{args.stage}-{args.attempt:02}"
        if output.resolve() != output or output.exists():
            raise PipelineError("output path is aliased or this attempt already exists")
        prompt = PROMPTS[args.stage]
        if args.stage == "scene":
            master = reviewed_scene(args.revise) if args.revise else registered_sheet()
            composition = None if args.revise else (args.composition or "alcove")
            prompt, request = prepare_illustration(master, composition)
        else:
            master = registered_portrait()
            _, request = prepare_request("png", master)
            request["input"][-1]["text"] = prompt
        if not args.run:
            print(f"Ready: {args.stage}, {MODEL}, 2K, {request['response_format']['aspect_ratio']}. No request sent.")
            return 0
        from google import genai

        record = {
            "schema_version": 1, "stage": args.stage, "attempt": args.attempt, "status": "started",
            "started_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "requested_model": MODEL, "api_version": API_VERSION, "sdk_version": genai.__version__,
            "master_sha256": hashlib.sha256(master.data).hexdigest(), "prompt": prompt,
            "client_max_attempts": 1, "client_timeout_ms": TIMEOUT_MS,
            "response_format": request["response_format"], "outputs": [],
        }
        if args.stage == "scene":
            record.update(composition=composition, revised_from=args.revise)
        key = read_api_key(args.credential_file)
        with genai.Client(api_key=key, enterprise=False, http_options=client_options()) as client:
            result = run_request(client, output, record, request)
        print(output.name, record["status"], len(record["outputs"]), record.get("http_status", ""),
              record.get("provider_error_category", ""))
        return result
    except PipelineError as exc:
        print(f"FAIL: {exc}")
    except Exception:
        print("FAIL: check local inputs and request receipt before starting another attempt")
    return 1


if __name__ == "__main__":
    raise SystemExit(main())
