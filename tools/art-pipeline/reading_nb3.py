"""Make a full reading illustration for review, or an individual production plate."""

import hashlib
import json
import logging
from datetime import datetime, timezone
from io import BytesIO
from pathlib import Path

from PIL import Image

from nano_banana_layers import (
    API_VERSION, MODEL, ROOT, TIMEOUT_MS, Master, PipelineError, PreflightParser, client_options,
    prepare_request, read_api_key, read_master, run_request,
)
from reading_layers import DEFAULT_OUTPUT, PORTRAIT, local_path
from reading_scene import SCENE, COMPOSITIONS, REVISE

POSE = """Create ONE exquisite full-body anime game character illustration on actual transparent
alpha. Use this reference as the exact model sheet of Aqua, an adult whale maid. A new original
sitting pose for her bedtime reading idle. Match her face and the sophisticated deep blue painterly
art direction, bright sapphire eyes, blue ombre waves, fin ears, twin tiny blue bows, curled antenna,
frilled head band, royal navy and gold dress, white apron with blue whale, brooch and Mary Janes.
Preserve adult anatomy: 7.2 heads tall in standing equivalent, measured without the hair ornaments.
Change the pose substantially. Show a physically convincing relaxed seated three-quarter view,
her knees pointing diagonally toward the viewer's LEFT, rotated about 40 degrees away from frontal.
Imagine a level sofa cushion 43 cm above the floor, seen from slightly above. Her weight settles
well back on the cushion on her sitting bones. Torso inclines gently forward over the book,
neck slightly bowed, shoulders lowered, relaxed elbows near waist. Let the skirt flatten and
spread sideways on the cushion around her hips. Show the LENGTH of her nearly horizontal thighs
from seated pelvis toward viewer's left, the dress and apron lying in soft folds over both thighs
and knees, skirt hem falling down with gravity. Knees close, bent near a right angle, calves
descending almost vertically. Feet below the knees, slightly staggered, full soles and heels of
both shoes resting on the same level ground. Do not cross the legs or suspend feet in midair.
Both hands naturally cradle a single open teal hardcover storybook with gold celestial ocean
filigree and a tiny whale medallion, a fine ribbon bookmark and warm ivory pages, at waist level
above her lap. Its covers face the viewer, the pages face her. Accurate delicate fingers, thumbs
on pages. Book must be well BELOW her collar and clear of her face. Eyes OPEN and gently reading
downward, slight closed-lip smile, serene focus, three-quarter light from a warm lamp at left and
cool blue rim light at right. Fine strand highlights and beautifully shaded garment folds.
All hair, head tuft, shoes and flukes fully in
frame, a narrow transparent margin on each side. Fill the composition, no clipping. Render the
woman, her clothes, whale tail, and book ONLY. No furniture, scenery, background, floor, ground
shadow, glow halo, text, label, framing or watermark. One standalone transparent RGBA PNG cutout.

Repose the whale tail FOR SITTING. A substantial muscular blue whale tail emerges low behind the
hips under the back of the skirt. The heavy base rests ON the empty cushion on her right, curving
forward to drape down OVER its front edge beside her knees. A single gentle gravity-led S-curve
to the floor, no unsupported arch. The fluke lies FLAT ON THE FLOOR to viewer's right and a little
farther back than her shoes. Show the shallow foreshortened crescent of the two broad flukes
seen almost edge-on from slightly above. Keep the blue edges of both lobes flush with the floor.
The tail should balance her figure gracefully, sturdy with a soft taper. Reduce apparent bulk
from the example through perspective. Avoid a balloon shape or a huge upright fin. Keep a gap
between the fluke and the shoes. Both flukes are on the same plane. Uninterrupted dark blue dorsal
surface from the thick muscular shaft over the whole junction, smoothly spreading INTO BOTH
flukes before grading lighter blue at their distant edges. Continuous glossy highlights. Only a
tiny shallow notch at the center of the far trailing edge. NO central dividing line up the joint,
no fold, no roll, no axial twist. The ivory underside is mostly hidden below the blue dorsal
surface. No upturned fin, no mermaid split. Keep both human legs. No extra tail behind the book."""

ROOM = """Paint a beautiful hand-painted horizontal 16:9 anime visual novel background, an intimate
miniature ocean-themed bedroom at dusk on a whimsical ship. No people, no characters or creatures.
Mostly straight-on dollhouse camera with gentle perspective. Show the entire composition wall to
floor. IMPORTANT blocking: CENTER at 47 percent of picture width, a front-facing EMPTY low two-seat
plush coral-pink seashell loveseat, its flat unoccupied seat cushion at 62 percent of image HEIGHT,
its width one third of the image. Full sofa visible. Floor at 84 percent height. Keep empty
space in front of sofa, no coffee table. LEFT third a warm reading lamp glowing on a wooden desk
with a little stack of antique books, a cup, above it a round brass porthole revealing stars, a
slender crescent moon, distant lights and ocean. RIGHT third a low cozy navy and sky-blue bed
with a folded blanket and golden star embroidery, cream pillows at right, framed whale art above.
Teal paneled walls, warm brass fixtures, a few hanging golden star garlands, soft indigo rug
underfoot. Polished illustration, confident delicate linework, sophisticated blue and lavender
shadows and soft pools of warm light from left. Quiet, elegant, inviting. Clear shapes even at
small size. Keep the center calm, no visible words, no border, no labels, no watermark."""

LAYERS = """Separate the supplied finished reading illustration into exactly FOUR transparent
RGBA PNG images, registered to the exact same full canvas, pixel positions and scale as the source.
Preserve all visible pixels, colors, character design, pose, shading, face, fingers and book art.
Return four independent images in this back-to-front order:
1. ONLY the complete blue whale tail, including flukes and its root behind the seated body.
2. ONLY the long flowing hair behind the shoulders, completing the hidden locks behind the torso.
3. The entire seated character including face with the ORIGINAL OPEN reading eyes and closed
mouth, ears, neck, clothing, shoes, hands and open book. Remove all hair and headband, reconstruct
the clean forehead, temples and clothing behind it. No holes in the face.
4. ONLY the foreground hair, crown, headband, bows, curled antenna, bangs and front sidelocks.
Keep the entire original canvas for EACH output. Do not move or resize individual parts. Extend
the occluded artwork only underneath overlaps to enable animation. Outside each part must be true
transparency. No contact sheet, labels, combined preview, furniture or extra images."""

TAIL = """Redraw the isolated whale tail from the chosen illustration. Preserve the camera
perspective, seated contact points, weight, supporting surfaces and relative occlusion of the
lobes. Keep the rounded organic taper, naturally foreshortened wherever it faces the viewer.
The rich cobalt dorsal surface sweeps unbroken into BOTH flukes. A small shallow notch only at the
trailing edge. No pinched central fold, seam, twist, sudden underside flip or crease at the joint.
Keep the source's luminous sapphire and periwinkle blue painterly anime style. Delicate highlights,
pale blue belly visible on the inside of the curve, small white flecks. Keep the full silhouette,
no crop, no body, no additional parts, no background or shadows. Actual transparent RGBA PNG."""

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
PROMPTS = {"scene": SCENE, "pose": POSE, "room": ROOM, "layers": LAYERS, "tail": TAIL,
           **{k: EDIT + v for k, v in EXPRESSIONS.items()}}


def reference_for(stage: str):
    # No user-supplied path, P1 fallback, design sheet or unreviewed raw generation.
    root = ROOT / ".local"
    if root.resolve() != root:
        raise PipelineError("reference directory must not be aliased")
    source = local_path(root, f"{DEFAULT_OUTPUT}/tail.png" if stage == "tail" else PORTRAIT)
    report = local_path(root, "reading/review/quality.json")
    record = json.loads(report.read_text(encoding="utf-8"))
    master = read_master(source)
    if record.get("reference_sha256", {}).get(source.name) != hashlib.sha256(master.data).hexdigest():
        raise PipelineError("rebuild the registered portrait before using it as a reference")
    return master


def scene_reference(composition: str):
    master = reference_for("scene")
    if composition not in ("alcove", "tide"):
        return master
    # Limit the model's input to identity and costume cues. No previous tail,
    # seat or leg silhouette is included in these independent compositions.
    w, h = master.size
    with Image.open(BytesIO(master.data)) as image:
        region = image.crop((w // 8, 0, 3 * w // 4, 2 * h // 5))
        data = BytesIO()
        region.save(data, format="PNG")
        return Master(data.getvalue(), region.size)


def reviewed_scene(attempt: int):
    """Only a complete scene produced from the current registered reference is eligible."""
    root = ROOT / ".local"
    name = f"reading/nb3/scene-{attempt:02}"
    receipt = local_path(root, f"{name}/request.json")
    data = json.loads(receipt.read_text(encoding="utf-8"))
    if data.get("revised_from") is not None or data.get("composition") not in COMPOSITIONS:
        raise PipelineError("select a first-pass illustration")
    source = scene_reference(data["composition"])
    if (data.get("status") != "received" or data.get("stage") != "scene"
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
        aspect, direction = COMPOSITIONS[composition]
        prompt = SCENE + "\n\n" + direction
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
        output = ROOT / ".local/reading/nb3" / f"{args.stage}-{args.attempt:02}"
        if output.resolve() != output or output.exists():
            raise PipelineError("output path is aliased or this attempt already exists")
        prompt = PROMPTS[args.stage]
        master = None
        if args.stage == "room":
            request = {"model": MODEL, "input": [{"type": "text", "text": prompt}],
                       "response_modalities": ["text", "image"], "generation_config": {"thinking_level": "high"},
                       "response_format": {"type": "image", "aspect_ratio": "16:9", "image_size": "2K",
                                           "mime_type": "image/png"},
                       "store": False, "automatic_continuation": False}
        elif args.stage == "scene":
            composition = None if args.revise else (args.composition or "alcove")
            master = reviewed_scene(args.revise) if args.revise else scene_reference(composition)
            prompt, request = prepare_illustration(master, composition)
        else:
            master = reference_for(args.stage)
            _, request = prepare_request("png", master)
            if args.stage == "pose":
                request["response_format"]["aspect_ratio"] = "4:5"
            request["input"][-1]["text"] = prompt
        if not args.run:
            print(f"Ready: {args.stage}, {MODEL}, 2K, {request['response_format']['aspect_ratio']}. No request sent.")
            return 0
        from google import genai

        record = {
            "schema_version": 1, "stage": args.stage, "attempt": args.attempt, "status": "started",
            "started_at_utc": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "requested_model": MODEL, "api_version": API_VERSION, "sdk_version": genai.__version__,
            "master_sha256": hashlib.sha256(master.data).hexdigest() if master else None, "prompt": prompt,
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
