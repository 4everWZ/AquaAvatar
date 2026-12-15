import base64
from io import BytesIO
import json
from pathlib import Path
import sys
import tempfile
import unittest
from unittest.mock import patch
import xml.etree.ElementTree as ET

from PIL import Image


TOOL = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(TOOL))
from assess_layers import (  # noqa: E402
    INKSCAPE_NS, LAYER_ORDER, SVG_NS, assess_artifact, assess_response, assess_variant, compare_layer_stack,
    compare_pixels, compare_support, inspect_svg, write_png_stack_svg, write_review,
)


def png_bytes(image):
    source = BytesIO()
    image.save(source, format="PNG")
    return source.getvalue()


class LayerAssessmentTest(unittest.TestCase):
    def setUp(self):
        tmp = TOOL.parents[1] / "tmp"
        tmp.mkdir(exist_ok=True)
        temp = tempfile.TemporaryDirectory(prefix="aqua-layer-test-", dir=tmp)
        self.addCleanup(temp.cleanup)
        self.cwd = Path(temp.name)

    def test_png_reports_actual_alpha_and_native_coordinates(self):
        master = Image.new("RGBA", (4, 1), (90, 80, 70, 255))
        layer = Image.new("RGBA", (4, 1))
        layer.putdata([(90, 80, 70, 255), (101, 80, 70, 255), (90, 80, 70, 249), (1, 2, 3, 0)])
        path = self.cwd / "01.png"
        path.write_bytes(png_bytes(layer))
        report, _ = assess_artifact(path, "image/png", master)
        self.assertEqual(report["canvas"], (4, 1))
        self.assertEqual(report["transparent_ratio"], 0.25)
        self.assertEqual(report["semitransparent_ratio"], 0.25)
        self.assertEqual(report["opaque_ratio"], 0.5)
        self.assertEqual(report["nonzero_alpha_bbox"], (0, 0, 3, 1))
        self.assertEqual(report["opaque_250_bbox"], (0, 0, 2, 1))
        self.assertEqual(report["to_master"]["compared_pixels"], 2)
        self.assertEqual(report["to_master"]["rgb_max_channel_diff_at_most_10_ratio"], 0.5)
        self.assertEqual(report["to_master"]["rgb_mean_absolute_channel_difference"], 1.833333)

    def test_png_distinguishes_wrong_format_and_simulated_transparency(self):
        path = self.cwd / "01.png"
        Image.new("RGB", (4, 4), "white").save(path, format="JPEG")
        wrong_format, _ = assess_artifact(path, "image/png", None)
        self.assertEqual(wrong_format["status"], "file-unavailable-or-format-verification-failed")
        for mode, color, declares_transparency in (("RGB", "white", False), ("RGBA", "white", True)):
            with self.subTest(mode=mode):
                path.write_bytes(png_bytes(Image.new(mode, (4, 4), color)))
                report, _ = assess_artifact(path, "image/png", None)
                self.assertIs(report["declares_transparency"], declares_transparency)
                self.assertEqual(report["transparent_ratio"], 0)

    def test_overlap_does_not_guess_alignment_or_claim_every_difference_is_a_defect(self):
        left = Image.new("RGBA", (4, 1))
        right = Image.new("RGBA", (4, 1))
        left.putpixel((0, 0), (0, 0, 0, 255))
        left.putpixel((1, 0), (0, 0, 0, 255))
        right.putpixel((1, 0), (0, 0, 0, 255))
        right.putpixel((2, 0), (0, 0, 0, 255))
        self.assertEqual(compare_support(left, right)["iou"], 0.333333)
        self.assertEqual(compare_support(left, right)["right_opaque_on_left_transparent_pixels"], 1)
        self.assertEqual(compare_support(left, left)["iou"], 1)
        self.assertEqual(compare_pixels(left, right)["fraction_of_image_opaque_pixels_compared"], 0.5)
        self.assertEqual(compare_pixels(left, Image.new("RGBA", (2, 1)))["status"],
                         "canvas-mismatch-no-registration")
        self.assertEqual(compare_pixels(left, Image.new("RGBA", (4, 1)))["status"],
                         "no-common-opaque-pixels")

    def test_stack_requires_matching_aspect_ratio_and_uses_an_explicit_paint_order(self):
        tail = Image.new("RGBA", (4, 4), "red")
        front_hair = Image.new("RGBA", (4, 4), "blue")
        layers = {"01.png": front_hair, "02.png": tail}
        outputs = [
            {"file": "01.png", "role": "front_hair", "mime_type": "image/png"},
            {"file": "02.png", "role": "tail", "mime_type": "image/png"},
        ]
        report = compare_layer_stack(layers, outputs, Image.new("RGBA", (2, 2), "blue"))
        self.assertEqual(report["status"], "uniform-whole-canvas-lanczos")
        self.assertEqual(report["included_roles"], ["tail", "front_hair"])
        self.assertEqual(report["rgb_vs_master"]["rgb_mean_absolute_channel_difference"], 0)
        self.assertEqual(report["alpha_support_vs_master"]["iou"], 1)
        unequal_aspect = compare_layer_stack(layers, outputs, Image.new("RGBA", (4, 3)))
        self.assertEqual(unequal_aspect["status"], "aspect-ratio-mismatch-no-resize")

    def test_svg_identifies_raster_wrapping_and_ignores_defs_in_paint_counts(self):
        png = base64.b64encode(png_bytes(Image.new("RGBA", (4, 4)))).decode()
        data = f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4">
            <defs><clipPath id="bounds"><rect width="4" height="4"/></clipPath></defs>
            <g id="tail" clip-path="url(#bounds)"><image href="data:image/png;base64,{png}" /></g>
            <g id="eye"><path d="M 0,0"/></g>
        </svg>'''.encode()
        report = inspect_svg(data, None)
        self.assertTrue(report["standalone_static_candidate"])
        self.assertFalse(report["rendered"])
        self.assertEqual(report["viewbox"], (0, 0, 4, 4))
        self.assertEqual(report["vector_nodes"], 1)
        self.assertEqual(report["image_nodes"], 1)
        tail, eye = report["top_level_artwork_in_paint_order"]
        self.assertEqual(tail["svg_id"], "tail")
        self.assertEqual(tail["raster_payloads"][0]["status"], "decoded")
        self.assertEqual(tail["raster_payloads"][0]["transparent_ratio"], 1)
        self.assertEqual(eye["vector_nodes"], 1)

    def test_svg_static_screen_finds_external_invalid_and_active_content(self):
        report = inspect_svg(b'''<?xml-stylesheet href="fake-private-marker.css"?>
            <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4">
              <image href="https://example.invalid/reference.png"/><style>@import 'file.css';</style>
              <use href="#missing" onload="ignored()"/><script>ignored()</script>
              <image href="data:image/png;base64,ZXJyb3I="/>
            </svg>''', None)
        self.assertFalse(report["standalone_static_candidate"])
        self.assertNotIn("fake-private-marker", json.dumps(report))
        self.assertEqual(report["review_findings"]["non-fragment-reference"], 2)
        self.assertEqual(report["review_findings"]["active-or-foreign-element"], 1)
        self.assertEqual(report["review_findings"]["processing-instruction"], 1)
        self.assertEqual(report["review_findings"]["invalid-embedded-raster"], 1)
        self.assertEqual(report["review_findings"]["unresolved-or-ambiguous-fragment"], 1)
        self.assertEqual(inspect_svg(b'<!DOCTYPE svg SYSTEM "file.xml"><svg/>', None)["status"],
                         "xml-dtd-rejected")

    def test_response_retains_order_previews_unmapped_and_missing_outputs(self):
        (self.cwd / "request.json").write_text(json.dumps({"outputs": [
            {"filename": "03.png", "mime_type": "image/png"},
            {"filename": "01.png", "mime_type": "image/png"},
            {"filename": "02.png", "mime_type": "image/png"},
            {"filename": "04.png", "mime_type": "image/png"},
            {"filename": "../fake-private-marker.png", "mime_type": "image/png"},
        ]}), encoding="utf-8")
        for name in ("01.png", "02.png", "03.png"):
            Image.new("RGBA", (4, 4), "white").save(self.cwd / name)
        report = assess_response(self.cwd, None, {"01.png": "preview", "02.png": "tail", "04.png": "front_hair"})
        self.assertEqual(report["inventory_count"], 5)
        self.assertEqual(report["mapped_decoded_png_roles"], ["tail"])
        self.assertEqual(report["mapped_nonempty_transparent_same_size_png_roles"], [])
        self.assertEqual([output.get("file") for output in report["outputs"]],
                         ["03.png", "01.png", "02.png", "04.png", None])
        self.assertEqual(report["outputs"][3]["status"], "file-unavailable-or-format-verification-failed")
        self.assertEqual(len(report["non_preview_raster_pairs"]), 1)
        self.assertEqual(report["non_preview_raster_pairs"][0]["iou"], 1)
        self.assertNotIn("fake-private-marker", json.dumps(report))

    def test_review_uses_only_verified_rasters_and_keeps_source_svg_inert(self):
        variant = self.cwd / "q"
        svg_dir = variant / "svg"
        png_dir = variant / "png"
        svg_dir.mkdir(parents=True)
        png_dir.mkdir()
        raster = Image.new("RGBA", (4, 4))
        raster.putpixel((1, 1), (0, 0, 0, 255))
        data = png_bytes(raster)
        (variant / "master.png").write_bytes(data)
        (png_dir / "02.png").write_bytes(data)
        (png_dir / "request.json").write_text(
            '{"outputs": [{"filename":"02.png", "mime_type":"image/png"}]}', encoding="utf-8",
        )
        png = base64.b64encode(data).decode()
        (svg_dir / "01.svg").write_text(f'''<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4">
            <image href="data:image/png;base64,{png}"/><script>fake_uplink()</script></svg>''', encoding="utf-8")
        (svg_dir / "request.json").write_text(
            '{"outputs": [{"filename":"01.svg", "mime_type":"image/svg+xml"}]}', encoding="utf-8",
        )
        with patch("assess_layers.RUN_ROOT", self.cwd):
            write_review({"q": assess_variant(variant, {}), "mature": assess_variant(self.cwd / "mature", {})})
        review = (self.cwd / "analysis" / "review.html").read_text(encoding="utf-8")
        self.assertIn('src="../q/png/02.png"', review)
        self.assertIn('data-layer="q-png-02"', review)
        self.assertIn('src="q-svg-01-raster-01.png"', review)
        self.assertNotIn('../q/svg/01.svg', review)
        self.assertNotIn('fake_uplink()', review)
        self.assertEqual((self.cwd / "analysis" / "q-svg-01-raster-01.png").read_bytes(), data)

    def test_retried_response_preserves_initial_http_outcome(self):
        variant = self.cwd / "q"
        base = variant / "svg"
        retry = base / "attempt-02"
        retry.mkdir(parents=True)
        (base / "request.json").write_text(
            '{"status":"request_outcome_unknown","http_status":503,"outputs":[]}', encoding="utf-8",
        )
        (retry / "request.json").write_text(
            '{"status":"received","outputs":[{"filename":"01.svg","mime_type":"image/svg+xml"}]}',
            encoding="utf-8",
        )
        (retry / "01.svg").write_text(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 4 4"><rect width="4" height="4"/></svg>',
            encoding="utf-8",
        )
        svg = assess_variant(variant, {})["svg"]
        self.assertEqual(svg["request_status"], "request_outcome_unknown")
        self.assertEqual(svg["http_status"], 503)
        self.assertEqual(svg["outputs"], [])
        second = svg["additional_attempts"]["attempt-02"]
        self.assertEqual(second["request_status"], "received")
        self.assertEqual(second["outputs"][0]["vector_nodes"], 1)
        with patch("assess_layers.RUN_ROOT", self.cwd):
            write_review({"q": assess_variant(variant, {}), "mature": assess_variant(self.cwd / "mature", {})})
        review = (self.cwd / "analysis" / "review.html").read_text(encoding="utf-8")
        self.assertIn("未取得可核验的 SVG。接口返回 HTTP 503。", review)
        self.assertIn("已收到可解析的 SVG。", review)

    def test_local_svg_contains_six_original_png_byte_streams_in_paint_order(self):
        variant = self.cwd / "q"
        png_dir = variant / "png"
        png_dir.mkdir(parents=True)
        Image.new("RGBA", (8, 8)).save(variant / "master.png")
        annotations = {}
        outputs = []
        source_bytes = {}
        for number, role in enumerate(reversed(LAYER_ORDER), 1):
            filename = f"{number:02}.png"
            raster = Image.new("RGBA", (4, 4))
            raster.putpixel((1, 1), (number, 0, 0, 255))
            data = png_bytes(raster)
            source_bytes[role] = data
            (png_dir / filename).write_bytes(data)
            annotations[filename] = role
            outputs.append({"filename": filename, "mime_type": "image/png"})
        (png_dir / "request.json").write_text(json.dumps({"outputs": outputs}), encoding="utf-8")
        report = assess_response(png_dir, None, annotations)
        with patch("assess_layers.RUN_ROOT", self.cwd):
            self.assertTrue(write_png_stack_svg("q", report, self.cwd))
            write_review({"q": assess_variant(variant, {"png": annotations}),
                          "mature": assess_variant(self.cwd / "mature", {})})
        review = (self.cwd / "analysis" / "review.html").read_text(encoding="utf-8")
        self.assertIn('<div class="compare"><figure><img loading="lazy" src="../q/master.png"', review)
        self.assertIn('data-layer="q-png-01" checked', review)
        self.assertIn('data-layer="q-png-06" checked', review)
        self.assertNotIn('alt="01.png · 前发、呆毛与发饰" hidden', review)
        self.assertIn('关闭 05，检查两眼中央露出的透明孔。', review)
        data = (self.cwd / "q-png-stack.svg").read_bytes()
        result = inspect_svg(data, None)
        self.assertTrue(result["standalone_static_candidate"])
        self.assertEqual(result["viewbox"], (0, 0, 4, 4))
        self.assertEqual(result["vector_nodes"], 0)
        groups = ET.fromstring(data).findall(f"{{{SVG_NS}}}g")
        self.assertEqual([group.get("id") for group in groups], list(LAYER_ORDER))
        for group in groups:
            self.assertEqual(group.get(f"{{{INKSCAPE_NS}}}groupmode"), "layer")
            self.assertTrue(group.get(f"{{{INKSCAPE_NS}}}label"))
            image = group.find(f"{{{SVG_NS}}}image")
            self.assertEqual((image.get("x"), image.get("y")), ("0", "0"))
            tag, encoded = image.get("{http://www.w3.org/1999/xlink}href").split(",", 1)
            self.assertEqual(tag, "data:image/png;base64")
            self.assertEqual(base64.b64decode(encoded, validate=True), source_bytes[group.get("id")])


if __name__ == "__main__":
    unittest.main()
