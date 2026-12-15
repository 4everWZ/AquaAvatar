"""Generate the mature turn study from the two approved adult sheets, or separate its registered plates."""
import argparse
import base64
import json
from pathlib import Path

from nano_banana_layers import (
    MODEL, ROOT, PipelineError, client_options, read_api_key, read_master, run_request,
)


VIEWS = """Use the two supplied official model sheets as exact identity and drawing-style references for the
same adult whale-girl Aqua. Study the large beautiful portrait detail in the upper right of each. Output
one ultra detailed transparent RGBA animation production sheet of THREE evenly spaced matching busts, left
to right in three equal columns. Each goes from the very tip of her arcing ahoge down to the same
horizontal cut just below the collar jewel and upper blouse. No text, labels, borders, logos or diagram.
One isolated character per panel. Each centred with clear air between busts. No overlap. Identical zoom.
Panel 1: her nose points to screen LEFT, TRUE 45 degree three-quarter face. Far eye foreshortened.
Panel 2: exact symmetrical straight-on front view, looking ahead, NO tilt.
Panel 3: nose points to screen RIGHT, TRUE 45 degree three-quarter face. Reverse occlusion of ear fins.
The shoulders and neck base stay facing the viewer in all three. Level camera and same chin and eye height.
Same slight parted joyful smile with little fang, warm blush, adult tapered chin, large deep gradient blue
sparkling irises, fine upper lashes, delicate lower lids, gentle slightly half-lidded smiling crescent eyes.
Keep her precise mature proportions, beautiful expressive eyes, jewel-like lighting, soft painterly gradients,
tiny flyaway strands, fine ultramarine-violet line work and luminous highlights EXACTLY like the official art.
Faithfully match dark sapphire hair, its tapering parted forelocks, her single long looping cowlick swept
left, white frill headband, TWO small bright blue temple bows and whale fin ears with white scalloped
undersides, side braids, flowing cobalt to sky-blue curls, navy ribbon at her throat with gold edged blue
gem and white ruffled outfit. Keep asymmetries attached as she turns. No new accessories, no redesign,
no different expressions, no hands, no full figures, no 3D, no chibi, no chest emphasis. Transparent only."""


TURN = """Make the next key drawings for this exact approved animation sheet. Return ONE transparent PNG,
same dimensions, exact same registration, crop and scale as the input. Keep CENTER drawing unchanged.
The LEFT and RIGHT drawings are now much more turned than the input, a true deep three-quarter view,
approximately 55 to 60 degrees from the camera. In the left panel her nose points to the LEFT EDGE of
the picture. In the right panel her nose points to the RIGHT EDGE of the picture. In BOTH side poses
the bridge of her nose is close to the facial silhouette, the far eye is mostly occluded by perspective,
the far ear fin is almost entirely hidden by the back of the skull. Show the rounded volume of the hair
at the back of the skull with side braids. Keep the face beautiful and anatomically natural.
Keep the gaze in the direction of the head, the same smile, eyes level, the same hair colors, cowlick,
the same size and headband and the same white frills. Keep identical front-facing shoulder and gem
placement across all three panels. No text or labels. Do not add features. Do not mirror the cowlick.
Leave a vertical strip of transparent space between each bust."""

PROFILE = """Draw TWO NEW profile animation key poses of the adult whale maid from these references.
Match the official SIDE view of the face in the first reference. Match the colors, line detail and
the joyful small-fang smile of the second reference. Only TWO portraits with a transparent gap between.
LEFT half: Her head looks OUT of the frame to the LEFT. TRUE near-profile. The tip of her nose projects
LEFT of her cheek and breaks the face outline. ONLY ONE full blue eye and a tiny sliver of the far lashes.
Her visible large dark blue WHALE FIN EAR with a white frilly underside and tiny bright blue bow
projects BACKWARD across the back of her head, to the right. Side braid behind the ear.
RIGHT half: NEW drawing of the SAME pose facing OUT to the RIGHT. ONLY ONE eye fully visible,
nose pointing right, blue whale fin ear pointing backward to the left with white frills and bow.
Both necks and torsos rotate halfway with the heads. Preserve the dress, the collar with sapphire gem,
the white maid headpiece, flyaway wisps, long looped single blue ahoge, long gradient blue curls.
Two separate upper chest busts, level eye line, matching sizes, from crown of cowlick to top of
white blouse. Keep each portrait narrow enough to fit entirely within its half with space around it.
Beautiful hand-painted highly detailed 2D anime character art, transparent RGBA, no text no frame.
Do NOT repeat the shallow rotation in the second reference. The character must be looking away to the side."""

MID = """Animate an in-between keyframe. The first reference has two shallow turns and a frontal key;
the second has left and right full profiles. Output TWO new 45 degree poses, exactly halfway between the
first sheet and the second. Match the second sheet canvas, zoom and registration. Draw two upper chest
portraits of the very same adult Aqua separated by a generous transparent gap.
Left half: looks to screen LEFT but turned 30 degrees towards us compared to the second reference.
Right half: looks to screen RIGHT but turned 30 degrees towards us compared to the second reference.
In both, a narrow section of the FAR BLUE EYE MUST BE VISIBLE, about a third as wide as near eye.
Nose almost touches cheek outline, subtle sliver of far eyebrow, with dark hair framing it.
The viewer-side ear is a broad blue whale fin with scalloped white ruffle, with little blue bow,
braids and bun behind it as in the second reference. Keep the nearer eye, narrow curved happy smile,
tiny fang, delicate linework, flowing asymmetrical bangs, white headband and looping cowlick,
blushing cheeks and luminous painted gradient hair from the supplied references. SAME chin level
and exactly the same costume and rendering. Upper bodies face mostly to camera.
Two busts, true transparent background. No logo, no text. Both drawings must be midway between
the front and the full profile. Avoid copying a full profile."""

LAYERS = """Separate this registered three-pose character artwork into exactly SIX full-canvas transparent PNGs.
All three views remain on EVERY relevant plate in their exact original positions and scale. Preserve
every painted pixel. Inpaint behind overlap only. Do not lay out pieces again or add a preview.
1 All rear hair behind the body and neck, completed beneath occluders.
2 All clothing and shoulders and neck, including throat bow, brooch and white ruffles, completed behind curls.
3 Fin ears, their white frill and both temple bows.
4 Face skin with nose, soft blush and eyebrow, upper and lower lashes, white eyeballs. Remove irises
and mouth. Repaint under the bangs. Keep the face shape, shading, turned perspectives and eye openings.
5 Only the six irises with pupils and reflections, full and perfectly registered.
6 Bangs, side locks, white hair band, cowlick, front curls and all hair in front of the face and body.
Return SIX separate transparent RGBA images, in order, same dimensions, no text or backdrop."""


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument('stage', choices=('views', 'layers', 'turn', 'profile', 'mid', 'profile-layers', 'mid-layers'))
    parser.add_argument('--attempt', type=int, default=1)
    parser.add_argument('--source', type=int, default=1)
    parser.add_argument('--credential-file', type=Path)
    parser.add_argument('--run', action='store_true')
    args = parser.parse_args()
    if min(args.attempt, args.source) < 1:
        parser.error('attempts start at 1')
    base = ROOT / '.local' / 'multiview' / 'mature'
    out = base / f'{args.stage}-{args.attempt:02}'
    if args.stage == 'views':
        refs = json.loads((ROOT / '.local/references.json').read_text(encoding='utf-8-sig'))
        sources = [Path(refs[k]) for k in ('mature-design-sheet', 'mature-anatomy-sheet')]
        prompt = VIEWS
    else:
        sources = [base / f'views-{args.source:02}' / '01.png']
        prompt = TURN if args.stage == 'turn' else LAYERS
        if args.stage == 'profile':
            refs = json.loads((ROOT / '.local/references.json').read_text(encoding='utf-8-sig'))
            sources.insert(0, Path(refs['mature-design-sheet']))
            prompt = PROFILE
        if args.stage == 'mid':
            sources.append(base / 'profile-01/01.png')
            prompt = MID
        if args.stage.endswith('-layers'):
            source = args.stage.split('-')[0]
            sources = [base / f'{source}-{args.source:02}' / '01.png']
            eyes = 'two' if source == 'profile' else 'four'
            prompt = LAYERS.replace('three-pose', 'two-pose').replace('All three', 'Both').replace('six irises', f'{eyes} irises')
    parts = [{'type': 'image', 'mime_type': 'image/png',
              'data': base64.b64encode(read_master(source).data).decode('ascii')} for source in sources]
    fmt = dict(type='image', aspect_ratio='21:9' if args.stage in ('views', 'turn', 'layers') else '3:2', image_size='2K',
               mime_type='image/png', background='transparent')
    request = dict(model=MODEL, input=parts + [{'type': 'text', 'text': prompt}],
                   response_modalities=['text', 'image'], generation_config={'thinking_level': 'high'},
                   response_format=fmt, store=False, automatic_continuation=False)
    if not args.run:
        print(args.stage, len(parts), 'inputs, no submission')
        return 0
    from google import genai

    record = dict(schema_version=1, model=MODEL, stage=args.stage, prompt=prompt, source=args.source,
                  response_format=fmt, outputs=[], store=False, status='submitted')
    with genai.Client(api_key=read_api_key(args.credential_file), enterprise=False,
                      http_options=client_options()) as client:
        rc = run_request(client, out, record, request)
    print(record['status'], record.get('http_status'), len(record['outputs']), 'outputs')
    return rc


if __name__ == '__main__':
    try:
        raise SystemExit(main())
    except PipelineError as exc:
        raise SystemExit(str(exc)) from None
    except Exception:
        raise SystemExit('No completed receipt. Check local inputs and the private output folder.') from None
