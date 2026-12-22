import base64
import io
import os
import unittest
from unittest.mock import patch
import wave

import check_omni
import stream
from test_stream import _http_reply, _sse_reply, event


class OmniRelayTest(unittest.TestCase):
    def media(self, mime, data):
        return {"version": 2, "op": "media", "attachment": {"mime": mime, "data": data},
                "messages": [{"role": "user", "text": "旧问题"}, {"role": "assistant", "text": "旧回答"},
                             {"role": "user", "text": "这次呢"}]}

    def test_current_turn_only_no_implicit_cache_or_invitation(self):
        import json
        data = base64.b64encode(check_omni.color_png((255, 0, 0))).decode()
        msg = self.media("image/png", data)
        msg["life_invites"] = 1
        out = []
        with (patch.object(stream, "PACKAGED_PERSONA", "Aqua", create=True),
              patch("stream.urllib.request.build_opener") as op):
            op.return_value.open.side_effect = [_http_reply(b'{"modalities":{"vision":true}}'),
                _sse_reply([event("red", "stop"), b"data: [DONE]"])]
            stream.relay(msg, out.append)
            request = op.return_value.open.call_args.args[0]
        body = json.loads(request.data)
        self.assertFalse(body["cache_prompt"])
        self.assertNotIn("life_invites", out[-1])
        self.assertEqual([m["content"] for m in body["messages"][1:3]], ["旧问题", "旧回答"])
        self.assertEqual(body["messages"][-1]["content"][0]["image_url"]["url"], "data:image/png;base64," + data)
        self.assertNotIn(data, str(out))

    def test_unsupported_legacy_server_does_not_generate_or_degrade_to_text(self):
        wav = io.BytesIO()
        with wave.open(wav, "wb") as f:
            f.setparams((1, 2, 16000, 0, "NONE", ""))
            f.writeframes(b"\0\0" * 1600)
        msg = self.media("audio/wav", base64.b64encode(wav.getvalue()).decode())
        out = []
        with (patch.object(stream, "PACKAGED_PERSONA", "Aqua", create=True),
              patch("stream.urllib.request.build_opener") as op):
            op.return_value.open.return_value = _http_reply(b'{"modalities":{"vision":true,"audio":false}}')
            stream.relay(msg, out.append)
            self.assertEqual(op.return_value.open.call_count, 1)
        self.assertEqual(out, [{"error": "unsupported_modality"}])

    def test_inline_only_bounded_and_explicit(self):
        png = base64.b64encode(check_omni.color_png((0, 0, 255))).decode()
        fixtures = [
            {"mime": "image/png", "data": "file:///some/file"},
            {"mime": "image/png", "data": "https://invalid.example/f"},
            {"mime": "image/png", "data": png, "url": "https://invalid.example/f"},
            {"mime": "audio/wav", "data": png},
            {"mime": "video/mp4", "data": png},
            {"mime": "image/png", "data": "A" * (4 * ((stream.MEDIA_LIMIT + 2)//3) + 4)}]
        for attachment in fixtures:
            msg = self.media("image/png", png)
            msg["attachment"] = attachment
            out = []
            with (patch.object(stream, "PACKAGED_PERSONA", "Aqua", create=True),
                  patch("stream.urllib.request.build_opener") as op):
                stream.relay(msg, out.append)
                self.assertEqual(out, [{"error": "invalid_attachment"}])
                op.return_value.open.assert_not_called()
        msg = self.media("image/png", png)
        msg["op"] = "chat"
        out = []
        stream.relay(msg, out.append)
        self.assertEqual(out, [{"error": "invalid_attachment"}])

    def test_model_profile_decoding_is_scoped(self):
        msg = [{"role": "user", "text": "好"}]
        with patch.dict(os.environ, AQUA_CHAT_PROFILE="legacy"):
            self.assertEqual(stream.request_body(msg, "Aqua")["temperature"], .45)
        with patch.dict(os.environ, AQUA_CHAT_PROFILE="lfm3-omni-2b"):
            self.assertEqual(stream.request_body(msg, "Aqua")["temperature"], 0)
