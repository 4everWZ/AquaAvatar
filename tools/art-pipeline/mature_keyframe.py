"""Use the user-selected ImageGen environment for one private storyboard shot."""

import argparse
import json
import os
from pathlib import Path
import struct
import sys


ART = Path(__file__).resolve().parents[2] / ".local/source-assets/mature/reading-5b"
SHOTS = ("06-walk", "07-bed", "08-tail", "09-quilt", "10-sleep")
ANCHORS = ("reading-neutral-a", "aqua-neutral-a", "02-close", "03-place", "04-rise", "05-turn")


def local_file(folder, filename):
    path = folder / filename
    if (path.is_symlink() or not path.is_file() or path.resolve().parent != folder.resolve()
            or path.stat().st_nlink != 1):
        raise ValueError("missing or linked input")
    return path


def shot_inputs(folder, name):
    if name not in SHOTS:
        raise ValueError("unknown shot")
    data = json.loads(local_file(folder, name + ".json").read_text("utf-8-sig"))
    refs = data["refs"]
    if (data["name"] != name or not isinstance(data["prompt"], str) or not data["prompt"].strip()
            or not isinstance(refs, list) or not 1 <= len(refs) <= 3
            or not set(refs).issubset(ANCHORS + SHOTS[:SHOTS.index(name)])):
        raise ValueError("unexpected prompt or reference")
    return data["prompt"], [local_file(folder, ref + ".png") for ref in refs]


def run(name, render):
    # Invoke with the external project's own interpreter. Nothing is installed
    # in the avatar environment, and no .env or credential is copied.
    from imagegen_lora.augment.gpt_image import (
        DEFAULT_GPT_IMAGE_MODEL, create_openai_client, generate_with_gpt_image,
    )
    from imagegen_lora.config import load_project_config

    prompt, anchors = shot_inputs(ART, name)
    target = ART / (name + ".png")
    client = None
    if render:
        if os.path.lexists(target):
            raise FileExistsError("preserve existing artwork")
        load_project_config(Path(sys.prefix).parent)
        client = create_openai_client().with_options(max_retries=0)
        if str(client.base_url).rstrip("/") != "https://api.openai.com/v1":
            raise ValueError("unexpected image endpoint")
    result = generate_with_gpt_image(
        prompt=prompt, anchor_paths=anchors, model=DEFAULT_GPT_IMAGE_MODEL,
        num_images=1, size="1536x1024", quality="high", complexity="medium",
        moderation="auto", output_format="png", dry_run=not render, client=client,
    )
    if render:
        raw, = result.images_bytes
        if not raw.startswith(b"\x89PNG\r\n\x1a\n") or struct.unpack(">II", raw[16:24]) != (1536, 1024):
            raise ValueError("unexpected image response")
        with target.open("xb") as out:
            out.write(raw)
    print(name, result.model, len(anchors), "saved" if render else "dry-run")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("name", choices=SHOTS)
    parser.add_argument("--render", action="store_true", help="Send one request to OpenAI Images")
    args = parser.parse_args()
    try:
        run(args.name, args.render)
    except Exception as error:
        # Provider responses can echo inputs or account details.
        print(type(error).__name__, getattr(error, "status_code", None), file=sys.stderr)
        sys.exit(1)
