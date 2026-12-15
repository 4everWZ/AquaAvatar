import base64
import importlib.util
from pathlib import Path
import json
import sys
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import Mock, patch


TOOL = Path(__file__).resolve().parents[1]
with patch.object(sys, "path", [str(TOOL), *sys.path]):
    import nano_banana_layers as pipeline


class LayerRequestTest(unittest.TestCase):
    def setUp(self):
        tmp = pipeline.ROOT / "tmp"
        tmp.mkdir(exist_ok=True)
        temporary = tempfile.TemporaryDirectory(prefix="nano-banana-test-", dir=tmp)
        self.addCleanup(temporary.cleanup)
        self.directory = Path(temporary.name)
        self.master = pipeline.Master(b"synthetic-raw-png", (1536, 2048))
        self.record = {"status": "started", "outputs": []}

    def test_modes_share_source_dimensions_and_semantic_layer_order(self):
        svg_prompt, svg = pipeline.prepare_request("svg", self.master)
        png_prompt, png = pipeline.prepare_request("png", self.master)
        self.assertEqual(svg_prompt.rsplit("\n", 1)[0], png_prompt.rsplit("\n", 1)[0])
        self.assertEqual(svg["input"][0], png["input"][0])
        self.assertEqual(base64.b64decode(svg["input"][0]["data"]), self.master.data)
        self.assertEqual(svg["response_format"]["aspect_ratio"], "3:4")
        self.assertEqual(pipeline.select_aspect_ratio((1536, 2304)), "2:3")
        self.assertEqual(svg["generation_config"]["image_config"], {"task": "svg_layering"})
        self.assertNotIn("image_config", png["generation_config"])
        self.assertEqual(png["response_format"]["background"], "transparent")
        self.assertEqual(png["response_format"]["mime_type"], "image/png")
        for request in (svg, png):
            self.assertFalse(request["store"])
            self.assertFalse(request["automatic_continuation"])

    def test_explicit_credential_source_ignores_other_lines_and_environment(self):
        credentials = self.directory / "fixture.env"
        credentials.write_text(
            "UNRELATED='malformed\nGOOGLE_API_KEY=unused\nexport GEMINI_API_KEY='fixture-key' # comment\n",
            encoding="utf-8",
        )
        with patch.dict("os.environ", {"GEMINI_API_KEY": "another-key"}):
            self.assertEqual(pipeline.read_api_key(credentials), "fixture-key")
            self.assertEqual(pipeline.read_api_key(None), "another-key")

    def test_preserves_image_bytes_and_response_order_and_ignores_thought(self):
        def media(mime, data):
            return SimpleNamespace(type="image", mime_type=mime, data=base64.b64encode(data))

        response = SimpleNamespace(model=pipeline.MODEL, status="completed", steps=[
            SimpleNamespace(type="thought", content=[media("image/png", b"discarded")]),
            SimpleNamespace(type="model_output", content=[
                SimpleNamespace(type="text", text="private provider message"),
                media("image/svg+xml", b"<svg/>"),
            ]),
            SimpleNamespace(type="model_output", content=[media("image/png", b"unmodified original media")]),
        ])
        return_code = pipeline.save_response(self.directory, self.record, response)
        self.assertEqual(return_code, 0)
        self.assertEqual((self.directory / "01.svg").read_bytes(), b"<svg/>")
        self.assertEqual((self.directory / "02.png").read_bytes(), b"unmodified original media")
        self.assertEqual(self.record["outputs"][0]["step_index"], 1)
        self.assertEqual(self.record["outputs"][0]["part_index"], 1)
        self.assertEqual(self.record["reported_model"], pipeline.MODEL)
        self.assertIsNone(self.record["model_version"])
        self.assertNotIn("private provider message", json.dumps(self.record))

    def test_timeout_preserves_unknown_outcome_and_prevents_duplicate_send(self):
        client = Mock()
        client.interactions.create.side_effect = TimeoutError("private provider detail")
        output = self.directory / "svg"
        request = {"model": pipeline.MODEL}
        self.assertEqual(pipeline.run_request(client, output, self.record, request), 1)
        receipt = (output / "request.json").read_text(encoding="utf-8")
        self.assertEqual(json.loads(receipt)["status"], "timeout_unknown")
        self.assertNotIn("private provider detail", receipt)
        with self.assertRaisesRegex(pipeline.PipelineError, "attempt directory already exists"):
            pipeline.run_request(client, output, self.record, request)
        client.interactions.create.assert_called_once_with(**request)

    @unittest.skipUnless(importlib.util.find_spec("google.genai") if importlib.util.find_spec("google") else False,
                         "locked layers extra is not installed")
    def test_locked_sdk_serializes_both_official_request_formats(self):
        from google import genai
        import httpx2

        requests = []

        def handler(request):
            self.assertEqual(request.url.host, "generativelanguage.googleapis.com")
            self.assertEqual(request.url.path, "/v1beta/interactions")
            requests.append(json.loads(request.content))
            return httpx2.Response(200, json={
                "model": pipeline.MODEL, "status": "completed", "steps": [{
                    "type": "model_output", "content": [
                        {"type": "image", "mime_type": "image/png", "data": "YWJj"},
                    ],
                }],
            })

        for mode in ("svg", "png"):
            _, request = pipeline.prepare_request(mode, self.master)
            options = pipeline.client_options()
            options.httpx_client = httpx2.Client(transport=httpx2.MockTransport(handler))
            with genai.Client(api_key="test-key-not-real", enterprise=False, http_options=options) as client:
                response = client.interactions.create(**request)
                self.assertEqual(response.status, "completed")
                self.assertEqual(response.steps[0].content[0].data, "YWJj")
        svg, png = requests
        self.assertEqual(svg["generation_config"]["image_config"]["task"], "svg_layering")
        self.assertEqual(png["response_format"]["background"], "transparent")
        self.assertEqual(png["response_format"]["mime_type"], "image/png")
        self.assertEqual(svg["input"][0]["content"][0], png["input"][0]["content"][0])
        for body in requests:
            image = body["input"][0]["content"][0]
            self.assertEqual(base64.b64decode(image["data"]), self.master.data)
            self.assertEqual(body["model"], pipeline.MODEL)
            self.assertFalse(body["store"])

    @unittest.skipUnless(importlib.util.find_spec("google.genai") if importlib.util.find_spec("google") else False,
                         "locked layers extra is not installed")
    def test_locked_sdk_does_not_retry_provider_server_error(self):
        from google import genai
        import httpx2

        handler = Mock(side_effect=lambda _: httpx2.Response(503, json={"error": {
            "code": 503, "status": "UNAVAILABLE", "message": "private provider detail",
        }}))
        _, request = pipeline.prepare_request("png", self.master)
        options = pipeline.client_options()
        options.httpx_client = httpx2.Client(transport=httpx2.MockTransport(handler))
        output = self.directory / "png"
        with genai.Client(api_key="test-key-not-real", enterprise=False, http_options=options) as client:
            self.assertEqual(pipeline.run_request(client, output, self.record, request), 1)
        self.assertEqual(handler.call_count, 1)
        receipt = (output / "request.json").read_text(encoding="utf-8")
        self.assertEqual(json.loads(receipt)["status"], "request_outcome_unknown")
        self.assertEqual(json.loads(receipt)["http_status"], 503)
        self.assertNotIn("private provider detail", receipt)

    @unittest.skipUnless(importlib.util.find_spec("google.genai") if importlib.util.find_spec("google") else False,
                         "locked layers extra is not installed")
    def test_locked_sdk_svg_generate_content_alternative_preserves_request_and_media(self):
        from google import genai
        import httpx2

        original_prompt, _ = pipeline.prepare_request("svg", self.master)
        prompt, body = pipeline.prepare_request("svg", self.master, image_size="1K", thinking_level="medium")
        self.assertEqual(prompt, original_prompt)

        def handler(request):
            self.assertEqual(request.url.path, f"/v1beta/models/{pipeline.MODEL}:generateContent")
            wire = json.loads(request.content)
            config = wire["generationConfig"]["imageConfig"]
            self.assertEqual(config, {"aspectRatio": "3:4", "imageSize": "1K", "task": "SVG_LAYERING"})
            self.assertEqual(wire["generationConfig"]["thinkingConfig"], {"thinking_level": "MEDIUM"})
            image, instruction = wire["contents"][0]["parts"]
            self.assertEqual(base64.b64decode(image["inlineData"]["data"]), self.master.data)
            self.assertEqual(instruction["text"], body["input"][1]["text"])
            return httpx2.Response(200, json={
                "modelVersion": f"{pipeline.MODEL}-mock",
                "candidates": [{"finishReason": "STOP", "content": {"parts": [
                    {"inlineData": {"mimeType": "image/svg+xml", "data": "PHN2Zy8+"}},
                ]}}],
            })

        options = pipeline.client_options()
        options.httpx_client = httpx2.Client(transport=httpx2.MockTransport(handler))
        output = self.directory / "svg"
        output.mkdir()
        with genai.Client(api_key="test-key-not-real", enterprise=False, http_options=options) as client:
            response = pipeline.generate_svg_content(client, body)
        self.assertEqual(pipeline.save_content_response(output, self.record, response), 0)
        self.assertEqual((output / "01.svg").read_bytes(), b"<svg/>")
        self.assertEqual(self.record["model_version"], f"{pipeline.MODEL}-mock")

    @unittest.skipUnless(importlib.util.find_spec("google.genai") if importlib.util.find_spec("google") else False,
                         "locked layers extra is not installed")
    def test_locked_svg_generate_content_preserves_continuable_result_without_auto_continuation(self):
        from google import genai
        import httpx2

        _, body = pipeline.prepare_request("svg", self.master)
        handler = Mock(side_effect=lambda _: httpx2.Response(200, json={
            "modelVersion": f"{pipeline.MODEL}-mock", "candidates": [{
                "finishReason": "CONTINUATION", "continuationToken": "YWJj", "content": {"parts": [
                    {"inlineData": {"mimeType": "image/png", "data": "YWJj"}},
                ]},
            }],
        }))
        options = pipeline.client_options()
        options.httpx_client = httpx2.Client(transport=httpx2.MockTransport(handler))
        output = self.directory / "svg"
        with genai.Client(api_key="test-key-not-real", enterprise=False, http_options=options) as client:
            self.assertEqual(pipeline.run_request(client, output, self.record, body, generate_content=True), 1)
        self.assertEqual(handler.call_count, 1)
        self.assertEqual((output / "01.png").read_bytes(), b"abc")
        self.assertEqual(self.record["status"], "incomplete_response")
