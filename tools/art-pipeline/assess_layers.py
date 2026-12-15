"""Inspect original P1 outputs in place, without contacting or rendering through a service."""

import base64
import binascii
from collections import Counter
from html import escape
from io import BytesIO
from itertools import combinations
import json
import math
from pathlib import Path
import re
import warnings
import xml.etree.ElementTree as ET

from PIL import Image, ImageChops

from preflight import ConfigError, PNG_IEND, PreflightParser, ROOT, read_json


RUN_ROOT = ROOT / ".local" / "p1" / "v1"
SVG_NS = "http://www.w3.org/2000/svg"
XML_NS = "http://www.w3.org/XML/1998/namespace"
INKSCAPE_NS = "http://www.inkscape.org/namespaces/inkscape"
VECTOR_TAGS = {"path", "rect", "circle", "ellipse", "polygon", "polyline", "line", "text"}
PAINT_TAGS = VECTOR_TAGS | {"image", "use"}
NONPAINT_TAGS = {"defs", "clipPath", "mask", "pattern", "symbol", "marker", "metadata"}
SVG_MIME = "image/svg+xml"
RASTER_FORMATS = {
    "image/png": "PNG", "image/jpeg": "JPEG", "image/webp": "WEBP", "image/gif": "GIF",
}
URL = re.compile(r"url\(\s*(['\"]?)(.*?)\1\s*\)", re.I | re.S)
PUBLIC_FILENAME = re.compile(r"[0-9]+\.[a-z0-9]+", re.I | re.ASCII)
ATTEMPT = re.compile(r"attempt-[0-9]+")
REPORTED_STATES = {
    "started", "incomplete_response", "no_media", "partial_media", "received", "provider_error",
    "request_outcome_unknown", "timeout_unknown",
}
LAYER_ORDER = (
    "tail", "back_hair", "body_outfit", "face_eye_whites", "iris_pupils_highlights", "front_hair",
)
ROLE_NAMES = set(LAYER_ORDER)
ROLE_LABELS = {
    "tail": "鲸尾", "back_hair": "后发", "body_outfit": "身体与衣装", "face_eye_whites": "脸底与眼白",
    "iris_pupils_highlights": "虹膜、瞳孔与高光", "front_hair": "前发、呆毛与发饰", "preview": "合成预览",
}
REVIEW_NOTES = {
    "q": ("关闭 05，检查两眼中央露出的透明孔。", "重新打开 05，再关闭 06，检查连续额头和同时消失的呆毛、头饰、部分长侧发。"),
    "mature": ("关闭 05，检查原虹膜位置留下的连续眼白。", "重新打开 05，再关闭 06，检查连续额头与同时露出的人耳和鳍耳。"),
}
OPAQUE = [255 if value >= 250 else 0 for value in range(256)]
TRANSPARENT = [255] + [0] * 255
CLOSE = [255 if value <= 10 else 0 for value in range(256)]


def ratio(numerator: int, denominator: int) -> float | None:
    return round(numerator / denominator, 6) if denominator else None


def count_mask(mask: Image.Image) -> int:
    return mask.histogram()[255]


def read_raster(data: bytes, image_format: str) -> tuple[Image.Image, str, bool]:
    with warnings.catch_warnings():
        warnings.simplefilter("error")
        with Image.open(BytesIO(data), formats=(image_format,)) as image:
            image.verify()
        if image_format == "PNG" and not data.endswith(PNG_IEND):
            raise ValueError("invalid PNG terminal chunk")
        with Image.open(BytesIO(data), formats=(image_format,)) as image:
            if image.n_frames != 1:
                raise ValueError("expected one static raster")
            image.load()
            has_alpha = any(band.casefold() == "a" for band in image.getbands())
            return image.convert("RGBA"), image.mode, has_alpha or "transparency" in image.info


def raster_stats(image: Image.Image, mode: str, has_alpha: bool) -> dict:
    alpha = image.getchannel("A")
    histogram = alpha.histogram()
    total = image.width * image.height
    return {
        "canvas": image.size,
        "source_mode": mode,
        "declares_transparency": has_alpha,
        "transparent_ratio": ratio(histogram[0], total),
        "semitransparent_ratio": ratio(sum(histogram[1:255]), total),
        "low_alpha_1_16_ratio": ratio(sum(histogram[1:17]), total),
        "opaque_ratio": ratio(histogram[255], total),
        "opaque_250_ratio": ratio(sum(histogram[250:]), total),
        "nonzero_alpha_bbox": alpha.getbbox(),
        "opaque_250_bbox": alpha.point(OPAQUE).getbbox(),
    }


def compare_pixels(image: Image.Image, master: Image.Image | None) -> dict:
    if master is None:
        return {"status": "master-unavailable"}
    if image.size != master.size:
        return {"status": "canvas-mismatch-no-registration"}

    image_alpha = image.getchannel("A").point(OPAQUE)
    master_alpha = master.getchannel("A").point(OPAQUE)
    common = ImageChops.darker(image_alpha, master_alpha)
    compared = count_mask(common)
    result = {
        "status": "same-canvas-native-coordinates" if compared else "no-common-opaque-pixels",
        "compared_pixels": compared,
        "fraction_of_image_opaque_pixels_compared": ratio(compared, count_mask(image_alpha)),
        "rgb_max_channel_diff_at_most_10_ratio": None,
        "rgb_mean_absolute_channel_difference": None,
    }
    if not compared:
        return result

    difference = ImageChops.difference(image.convert("RGB"), master.convert("RGB"))
    red, green, blue = difference.split()
    largest_difference = ImageChops.lighter(ImageChops.lighter(red, green), blue)
    result["rgb_max_channel_diff_at_most_10_ratio"] = ratio(
        count_mask(ImageChops.darker(common, largest_difference.point(CLOSE))), compared
    )
    channel_error = sum(
        value * count
        for channel in (red, green, blue)
        for value, count in enumerate(channel.histogram(mask=common))
    )
    result["rgb_mean_absolute_channel_difference"] = ratio(channel_error, compared * 3)
    return result


def compare_support(left: Image.Image, right: Image.Image) -> dict:
    if left.size != right.size:
        return {"status": "canvas-mismatch-no-registration"}
    left_alpha = left.getchannel("A")
    right_alpha = right.getchannel("A")
    left_mask = left_alpha.point(OPAQUE)
    right_mask = right_alpha.point(OPAQUE)
    left_count = count_mask(left_mask)
    right_count = count_mask(right_mask)
    intersection = count_mask(ImageChops.darker(left_mask, right_mask))
    return {
        "status": "same-canvas-native-coordinates",
        "overlap_pixels": intersection,
        "iou": ratio(intersection, left_count + right_count - intersection),
        "fraction_of_left_covered": ratio(intersection, left_count),
        "fraction_of_right_covered": ratio(intersection, right_count),
        "left_opaque_on_right_transparent_pixels": count_mask(ImageChops.darker(left_mask, right_alpha.point(TRANSPARENT))),
        "right_opaque_on_left_transparent_pixels": count_mask(ImageChops.darker(right_mask, left_alpha.point(TRANSPARENT))),
    }


def compare_layer_stack(layers: dict[str, Image.Image], outputs: list, master: Image.Image | None) -> dict:
    if master is None:
        return {"status": "master-unavailable"}
    candidates = [output for output in outputs if output.get("role") in ROLE_NAMES
                  and output.get("file") in layers and output["mime_type"] == "image/png"]
    if not candidates:
        return {"status": "no-visually-annotated-png-layers"}
    if len({output["role"] for output in candidates}) != len(candidates):
        return {"status": "ambiguous-layer-order"}

    candidates.sort(key=lambda output: LAYER_ORDER.index(output["role"]))
    images = [layers[output["file"]] for output in candidates]
    roles = [output["role"] for output in candidates]
    if any(image.size != images[0].size for image in images):
        return {"status": "mixed-output-canvases", "included_roles": roles}

    width, height = images[0].size
    report = {"source_canvas": (width, height), "target_canvas": master.size, "included_roles": roles}
    if width * master.height != height * master.width:
        return {"status": "aspect-ratio-mismatch-no-resize", **report}

    stack = Image.new("RGBA", (width, height))
    for image in images:
        stack = Image.alpha_composite(stack, image)
    status = "native-canvas-no-resize"
    if stack.size != master.size:
        stack = stack.resize(master.size, Image.Resampling.LANCZOS)
        status = "uniform-whole-canvas-lanczos"
    alpha_support = compare_support(stack, master)
    rgb_match = compare_pixels(stack, master)
    del alpha_support["status"]
    del rgb_match["status"]
    return {
        "status": status, **report,
        "alpha_support_vs_master": alpha_support,
        "rgb_vs_master": rgb_match,
    }


def tag_name(node: ET.Element) -> str:
    return node.tag.partition("}")[2] if node.tag.startswith(f"{{{SVG_NS}}}") else ""


def viewbox(root: ET.Element) -> tuple[float, float, float, float] | None:
    try:
        x, y, width, height = map(float, re.split(r"[\s,]+", root.get("viewBox", "").strip()))
    except ValueError:
        return None
    if min(width, height) <= 0 or not all(map(math.isfinite, (x, y, width, height))):
        return None
    return x, y, width, height


def drawing_nodes(node: ET.Element):
    """Skip resource definitions when counting painted objects on the canvas."""
    name = tag_name(node)
    if name in NONPAINT_TAGS:
        return
    if name in PAINT_TAGS:
        yield node
    for child in node:
        yield from drawing_nodes(child)


def embedded_raster(uri: str, master: Image.Image | None, extracted: list | None) -> dict:
    encoding, separator, payload = uri.partition(",")
    mime = encoding.removeprefix("data:").removesuffix(";base64").lower()
    if mime not in RASTER_FORMATS or not separator or not encoding.endswith(";base64"):
        return {"status": "unsupported-embedded-data"}
    try:
        data = base64.b64decode("".join(payload.split()), validate=True)
        image, mode, has_alpha = read_raster(data, RASTER_FORMATS[mime])
    except (binascii.Error, OSError, ValueError, SyntaxError, Warning, Image.DecompressionBombError):
        return {"status": "embedded-raster-decode-failed", "mime_type": mime}
    if extracted is not None:
        extracted.append((mime, data))
    return {
        "status": "decoded", "mime_type": mime, **raster_stats(image, mode, has_alpha),
        "payload_to_master_at_origin": compare_pixels(image, master),
    }


def inspect_svg(data: bytes, master: Image.Image | None, extracted: list | None = None) -> dict:
    try:
        xml = data.decode("utf-8-sig")
        if re.search(r"<!DOCTYPE|<!ENTITY", xml, re.I):
            return {"status": "xml-dtd-rejected"}
        root = ET.fromstring(xml)
    except (UnicodeError, ET.ParseError, LookupError):
        return {"status": "invalid-svg-xml"}
    if tag_name(root) != "svg":
        return {"status": "wrong-xml-root"}

    bounds = viewbox(root)
    identifiers = Counter(node.get("id") for node in root.iter() if node.get("id"))
    features = Counter()
    if re.search(r"<\?(?!xml\s)", xml, re.I):
        features["processing-instruction"] += 1
    image_payloads = {}
    for node in root.iter():
        name = tag_name(node)
        if name in {"script", "foreignObject", "animate", "animateMotion", "animateTransform", "set"}:
            features["active-or-foreign-element"] += 1
        if not name:
            features["non-svg-element"] += 1
        if name == "style":
            features["style-requires-review"] += 1
        targets = set()
        for key, value in node.attrib.items():
            attribute = key.rsplit("}", 1)[-1].lower()
            if attribute.startswith("on"):
                features["event-attribute"] += 1
            if key == f"{{{XML_NS}}}base":
                features["xml-base"] += 1
            if attribute == "style" and "\\" in value:
                features["style-requires-review"] += 1
            if attribute in {"href", "src"}:
                targets.add(value.strip())
            targets.update(match[2].strip() for match in URL.finditer(value))
        for target in targets - {""}:
            if target.startswith("#"):
                if identifiers[target[1:]] != 1:
                    features["unresolved-or-ambiguous-fragment"] += 1
            elif name == "image" and target.startswith("data:"):
                image_payloads[node] = embedded_raster(target, master, extracted)
                if image_payloads[node]["status"] != "decoded":
                    features["invalid-embedded-raster"] += 1
            else:
                features["non-fragment-reference"] += 1
        if name == "image" and node not in image_payloads:
            features["image-without-verified-raster"] += 1
        if name == "style":
            style = "".join(node.itertext())
            if re.search(r"@import", style, re.I):
                features["non-fragment-reference"] += 1
            for match in URL.finditer(style):
                target = match[2].strip()
                if not target.startswith("#"):
                    features["non-fragment-reference"] += 1
                elif identifiers[target[1:]] != 1:
                    features["unresolved-or-ambiguous-fragment"] += 1

    def summarize(node: ET.Element) -> dict:
        drawings = list(drawing_nodes(node))
        counts = Counter(map(tag_name, drawings))
        return {
            "svg_tag": tag_name(node),
            "svg_id": node.get("id"),
            "label": node.get(f"{{{INKSCAPE_NS}}}label"),
            "groupmode": node.get(f"{{{INKSCAPE_NS}}}groupmode"),
            "vector_nodes": sum(counts[name] for name in VECTOR_TAGS),
            "use_nodes": counts["use"],
            "image_nodes": counts["image"],
            "raster_payloads": [
                {
                    "svg_id": drawing.get("id"),
                    "placement": {key: drawing.get(key) for key in ("x", "y", "width", "height", "transform")},
                    **image_payloads.get(drawing, {"status": "missing-or-nonembedded-payload"}),
                }
                for drawing in drawings if tag_name(drawing) == "image"
            ],
        }

    try:
        layers = [summarize(child) for child in root if tag_name(child) in PAINT_TAGS | {"g", "svg", "a"}]
        artwork = summarize(root)
    except RecursionError:
        return {"status": "svg-nesting-exceeds-inspection-limit"}
    has_artwork = any(artwork[key] for key in ("vector_nodes", "use_nodes", "image_nodes"))
    if not bounds:
        features["missing-or-invalid-viewbox"] += 1
    if not has_artwork:
        features["no-drawing-nodes"] += 1

    return {
        "status": "valid-svg-xml",
        "viewbox": bounds,
        "width": root.get("width"),
        "height": root.get("height"),
        "viewbox_matches_master_at_origin": bounds == (0, 0, *master.size) if master else None,
        "standalone_static_candidate": not features,
        "rendered": False,
        "review_findings": dict(features),
        "vector_nodes": artwork["vector_nodes"],
        "use_nodes": artwork["use_nodes"],
        "image_nodes": artwork["image_nodes"],
        "top_level_artwork_in_paint_order": layers,
    }


def load_file(path: Path) -> bytes:
    if path.is_symlink() or not path.is_file():
        raise ValueError("expected a regular local file")
    if path.stat().st_size > 100 * 1024 * 1024:
        raise ValueError("file exceeds inspection limit")
    return path.read_bytes()


def assess_artifact(path: Path, mime: str | None, master: Image.Image | None) -> tuple[dict, Image.Image | None]:
    try:
        data = load_file(path)
        if mime == SVG_MIME:
            return inspect_svg(data, master), None
        if mime in RASTER_FORMATS:
            image, mode, has_alpha = read_raster(data, RASTER_FORMATS[mime])
            return {
                "status": "decoded",
                **raster_stats(image, mode, has_alpha),
                "to_master": compare_pixels(image, master) if master is not None else None,
            }, image
        return {"status": "unsupported-or-unverified-response-mime"}, None
    except (OSError, ValueError, SyntaxError, Warning, Image.DecompressionBombError):
        return {"status": "file-unavailable-or-format-verification-failed"}, None


def assess_response(path: Path, master: Image.Image | None, annotations: dict) -> dict:
    try:
        request = read_json(path / "request.json", "response inventory")
    except ConfigError as error:
        return {"status": str(error)}
    entries = request.get("outputs") if isinstance(request, dict) else None
    if not isinstance(entries, list):
        return {"status": "no-output-inventory"}
    reported_status = request.get("status")
    http_status = request.get("http_status")

    outputs = []
    layers = {}
    seen = set()
    for index, entry in enumerate(entries, 1):
        name = entry.get("filename") if isinstance(entry, dict) else None
        mime = entry.get("mime_type") if isinstance(entry, dict) else None
        if not isinstance(name, str) or not PUBLIC_FILENAME.fullmatch(name) or name in seen:
            outputs.append({"response_order": index, "status": "invalid-or-duplicate-inventory-entry"})
            continue
        seen.add(name)
        mime = mime if mime in (SVG_MIME, *RASTER_FORMATS) else None
        role = annotations.get(name)
        record, image = assess_artifact(path / name, mime, master)
        recorded_position = {
            key: entry[key] for key in ("step_index", "candidate_index", "part_index") if type(entry.get(key)) is int
        }
        outputs.append({"response_order": index, "file": name, "mime_type": mime, "role": role,
                        **recorded_position, **record})
        if image is not None and role != "preview":
            layers[name] = image

    pairs = [
        {"left": left, "right": right, **compare_support(layers[left], layers[right])}
        for left, right in combinations(layers, 2)
    ]
    return {
        "status": "measured" if outputs else "empty-output-inventory",
        "request_status": reported_status if isinstance(reported_status, str) and reported_status in REPORTED_STATES else None,
        "http_status": http_status if type(http_status) is int and 400 <= http_status <= 599 else None,
        "inventory_count": len(entries),
        "outputs": outputs,
        "non_preview_raster_pairs": pairs,
        "unbound_annotations": sorted(annotations.keys() - seen),
        "whole_canvas_stack_comparison": compare_layer_stack(layers, outputs, master),
        "mapped_decoded_png_roles": sorted({
            output["role"] for output in outputs
            if output.get("role") in ROLE_NAMES and output["mime_type"] == "image/png"
            and output["status"] == "decoded"
        }),
        "mapped_nonempty_transparent_same_size_png_roles": sorted({
            output["role"] for output in outputs
            if output.get("role") in ROLE_NAMES and output["mime_type"] == "image/png"
            and output["status"] == "decoded" and output["transparent_ratio"]
            and output["nonzero_alpha_bbox"] and master is not None and output["canvas"] == master.size
        }),
    }


def read_annotations(path: Path) -> dict:
    if not path.exists():
        return {}
    data = read_json(path, "annotations")
    if not isinstance(data, dict) or data.keys() - {"q", "mature"}:
        raise ConfigError("annotations must index q and mature variants")
    for by_mode in data.values():
        if not isinstance(by_mode, dict) or by_mode.keys() - {"svg", "png"}:
            raise ConfigError("annotations must index svg and png responses")
        for by_name in by_mode.values():
            if not isinstance(by_name, dict) or any(
                not valid_annotation_key(name) or not isinstance(role, str)
                or role not in ROLE_NAMES | {"preview", "unassigned"}
                for name, role in by_name.items()
            ):
                raise ConfigError("annotations must map response filenames to known roles")
    return data


def valid_annotation_key(name: str) -> bool:
    attempt, separator, file = name.partition("/")
    if not separator:
        return bool(PUBLIC_FILENAME.fullmatch(name))
    return bool(ATTEMPT.fullmatch(attempt) and PUBLIC_FILENAME.fullmatch(file))


def assess_attempts(path: Path, master: Image.Image | None, annotated: dict) -> dict:
    initial = {file: role for file, role in annotated.items() if "/" not in file}
    primary = assess_response(path, master, initial)
    attempts = {}
    for attempt in sorted(path.glob("attempt-*")):
        if not ATTEMPT.fullmatch(attempt.name) or attempt.is_symlink() or not attempt.is_dir():
            continue
        local = {file.split("/", 1)[1]: role for file, role in annotated.items()
                 if file.startswith(f"{attempt.name}/")}
        attempts[attempt.name] = assess_response(attempt, master, local)
    if attempts:
        primary["additional_attempts"] = attempts
    return primary


def assess_variant(path: Path, annotations: dict) -> dict:
    master_report, master = assess_artifact(path / "master.png", "image/png", None)
    return {
        "master": master_report,
        **{mode: assess_attempts(path / mode, master, annotations.get(mode, {})) for mode in ("svg", "png")},
    }


def png_review(variant: str, folder: str, report: dict, master_size: tuple[int, int] | None) -> str:
    decoded = [output for output in report.get("outputs", []) if output["status"] == "decoded"]
    master = review_figure(f"../{variant}/master.png", "母版") if master_size else "<p>母版不可用。</p>"
    if not decoded:
        return f'<div class="master-alone">{master}</div><p>无可解码的栅格输出。</p>'
    figures = []
    by_canvas = {}
    for item in decoded:
        file = item["file"]
        source = f"../{variant}/{folder}/{file}"
        label = f'{file} · {ROLE_LABELS.get(item["role"], "待判定")} · {item["canvas"][0]}×{item["canvas"][1]}'
        figures.append(review_figure(source, label))
        if item["mime_type"] == "image/png" and item["role"] != "preview" and item["transparent_ratio"] and item["nonzero_alpha_bbox"]:
            by_canvas.setdefault(item["canvas"], []).append(item)

    gallery = f'<div class="gallery">{"".join(figures)}</div>'
    if not by_canvas:
        return f'<div class="master-alone">{master}</div><p>无具有真透明像素的非空分层候选。</p>{gallery}'
    stacks = [png_stack(variant, folder, size, master_size, layers) for size, layers in by_canvas.items()]
    return "".join(stacks) + gallery


def png_stack(variant: str, folder: str, size: tuple[int, int], master_size: tuple[int, int] | None,
              layered: list) -> str:
    layered.sort(key=lambda item: LAYER_ORDER.index(item["role"])
                 if item["role"] in ROLE_NAMES else len(LAYER_ORDER))
    complete = len(layered) == len(ROLE_NAMES) and {item["role"] for item in layered} == ROLE_NAMES
    overlays = []
    controls = []
    for item in layered:
        file = item["file"]
        target = f'{variant}-{folder.replace("/", "-")}-{Path(file).stem}'
        label = f'{file} · {ROLE_LABELS.get(item["role"], "待判定")}'
        checked = " checked" if complete else ""
        hidden = "" if complete else " hidden"
        controls.append(f'<label><input type="checkbox" data-layer="{target}"{checked}> {escape(label)}</label>')
        overlays.append(f'<img id="{target}" src="../{variant}/{folder}/{file}" alt="{escape(label)}"{hidden}>')

    width, height = size
    alignment = "母版同尺寸，保留原坐标。" if size == master_size else "与母版尺寸不同，仅在本组内部原坐标叠放。"
    master = review_figure(f"../{variant}/master.png", "母版") if master_size else ""
    notes = "".join(f"<li>{escape(note)}</li>" for note in REVIEW_NOTES[variant]) if complete else ""
    return (
        f'<p>分件画布为 {width}×{height}。{alignment}用复选框切换图层。</p>'
        '<div class="compare">'
        + master
        + f'<figure><div class="stack" style="aspect-ratio:{width}/{height}">{"".join(overlays)}</div>'
        + '<figcaption>PNG 复装</figcaption></figure></div>'
        + f'<div class="layer-controls">{"".join(controls)}</div>'
        + (f'<ul>{notes}</ul>' if notes else "")
    )


def review_figure(src: str, description: str) -> str:
    return (
        f'<figure><img loading="lazy" src="{escape(src)}" alt="{escape(description)}">'
        f'<figcaption>{escape(description)}</figcaption></figure>'
    )


def svg_review(variant: str, folder: str, report: dict, directory: Path) -> str:
    figures = []
    has_svg = False
    for output in report.get("outputs", []):
        if output["status"] == "decoded":
            file = output["file"]
            figures.append(review_figure(f"../{variant}/{folder}/{file}", f"{file} · 随 SVG 请求返回的栅格"))
        if output["status"] != "valid-svg-xml":
            continue
        has_svg = True
        file = output["file"]
        extracted = []
        inspect_svg(load_file(RUN_ROOT / variant / folder / file), None, extracted)
        for index, (mime, data) in enumerate(extracted, 1):
            extension = RASTER_FORMATS[mime].lower()
            raster_name = f'{variant}-{folder.replace("/", "-")}-{Path(file).stem}-raster-{index:02}.{extension}'
            (directory / raster_name).write_bytes(data)
            figures.append(review_figure(raster_name, f"{file} · 内嵌位图 {index}"))
    if has_svg:
        summary = "已收到可解析的 SVG。页面只单显经解码的附带图和内嵌位图，结构结果见本地评估数据。"
        if not figures:
            summary += "这次响应没有可单显的位图。"
    elif report.get("http_status"):
        summary = f'未取得可核验的 SVG。接口返回 HTTP {report["http_status"]}。'
    elif report.get("request_status") == "timeout_unknown":
        summary = "未取得可核验的 SVG。客户端等待超时，服务端执行结果未知。"
    elif report.get("request_status") == "started":
        summary = "尚未取得可核验的 SVG。回执记录显示请求仍在进行。"
    elif report.get("outputs"):
        summary = "未取得可核验的 SVG。本次收到的媒体没有通过 SVG XML 检查。"
    else:
        summary = "未取得可核验的 SVG。本次没有收到可检查的媒体。"
    return f"<p>{summary}</p>" + (f'<div class="gallery">{"".join(figures)}</div>' if figures else "")


def write_png_stack_svg(variant: str, report: dict, directory: Path) -> bool:
    mapped = [item for item in report.get("outputs", [])
              if item.get("role") in ROLE_NAMES and item["status"] == "decoded"
              and item["mime_type"] == "image/png" and item["transparent_ratio"] and item["nonzero_alpha_bbox"]]
    by_role = {item["role"]: item for item in mapped}
    sizes = {item["canvas"] for item in mapped}
    if by_role.keys() != ROLE_NAMES or len(mapped) != len(ROLE_NAMES) or len(sizes) != 1:
        return False

    width, height = sizes.pop()
    xlink_ns = "http://www.w3.org/1999/xlink"
    parts = [
        f'<svg xmlns="{SVG_NS}" xmlns:xlink="{xlink_ns}" xmlns:inkscape="{INKSCAPE_NS}" '
        f'width="{width}" height="{height}" viewBox="0 0 {width} {height}">',
        '<title>Aqua Avatar local PNG layer container</title>',
        '<desc>Original transparent PNGs embedded as layers. This file was assembled locally from PNG outputs.</desc>',
    ]
    for role in LAYER_ORDER:
        data = load_file(RUN_ROOT / variant / "png" / by_role[role]["file"])
        image = base64.b64encode(data).decode("ascii")
        label = role.replace("_", " ")
        parts.extend([
            f'<g id="{role}" inkscape:groupmode="layer" inkscape:label="{label}">',
            f'<image x="0" y="0" width="{width}" height="{height}" xlink:href="data:image/png;base64,{image}"/>',
            '</g>',
        ])
    parts.append("</svg>")
    (directory / f"{variant}-png-stack.svg").write_text("\n".join(parts), encoding="utf-8")
    return True


def write_review(results: dict) -> None:
    directory = RUN_ROOT / "analysis"
    directory.mkdir(exist_ok=True, parents=True)
    sections = []
    for variant, name in (("q", "Q 版"), ("mature", "成熟版")):
        report = results[variant]
        master_size = report["master"].get("canvas")
        parts = [f'<section id="{variant}"><h2>{name}</h2>']
        if write_png_stack_svg(variant, report["png"], directory):
            parts.append(f'<p><a href="{variant}-png-stack.svg" download>下载本地 PNG 图层容器</a></p>')
        for mode, label in (("png", "透明 PNG"), ("svg", "SVG")):
            mode_report = report[mode]
            for attempt, result in [("", mode_report), *mode_report.get("additional_attempts", {}).items()]:
                folder = f"{mode}/{attempt}" if attempt else mode
                title = f"{label} · {attempt}" if attempt else label
                parts.append(f"<h3>{title}</h3>")
                if mode == "png":
                    parts.append(png_review(variant, folder, result, master_size))
                else:
                    parts.append(svg_review(variant, folder, result, directory))
        sections.append("".join(parts) + "</section>")
    (directory / "review.html").write_text('''<!doctype html>
<html lang="zh-Hans"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src 'self' file:;
    style-src 'unsafe-inline'; script-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>Aqua Avatar P1 图层核查</title>
<style>
:root {font: 16px/1.6 system-ui,sans-serif; color-scheme: light dark}
body {max-width: 1120px; padding: 24px; margin: auto}
nav a {margin-right: 1em}
section {border-top: 1px solid GrayText; margin: 2rem 0}
figure {min-width: 0; margin: 0 0 1rem}
figure > img, .stack {width:100%; height:auto; border-radius: 4px; background: repeating-conic-gradient(
    #737a85 0% 25%, #aab1bd 0% 50%) 0 0 / 24px 24px}
.master-alone figure {max-width: 23rem}
.compare, .gallery {display:grid; gap:1rem; grid-template-columns:repeat(auto-fit,minmax(min(100%,14rem),1fr))}
.stack {position:relative; overflow:hidden}
.compare figure {max-width:28rem}
.stack img {position:absolute; inset:0; width:100%; height:100%}
.layer-controls {display:grid; gap:.25rem 1rem; grid-template-columns:repeat(auto-fit,minmax(min(100%,17rem),1fr))}
label {display:block; cursor:pointer}
</style></head><body>
<h1>Aqua Avatar P1 图层核查</h1>
<nav><a href="#q">Q 版</a><a href="#mature">成熟版</a></nav>
''' + "".join(sections) + '''
<script>
document.addEventListener('change', event => {
    if (event.target.matches('input[data-layer]')) {
        document.getElementById(event.target.dataset.layer).hidden = !event.target.checked;
    }
});
</script></body></html>''', encoding="utf-8")


def main() -> int:
    parser = PreflightParser(prog="aqua-avatar-assess-layers", allow_abbrev=False)
    parser.add_argument("--review", action="store_true", help="write the local offline layer review page")
    args = parser.parse_args()
    try:
        annotations = read_annotations(RUN_ROOT / "analysis" / "roles.json")
    except ConfigError as error:
        print(json.dumps({"error": str(error)}))
        return 1
    result = {variant: assess_variant(RUN_ROOT / variant, annotations.get(variant, {})) for variant in ("q", "mature")}
    if args.review:
        write_review(result)
    print(json.dumps(result, ensure_ascii=True, indent=2))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
