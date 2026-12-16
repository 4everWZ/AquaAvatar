import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import MagicMock, patch

import stream
from stream import compact_body, consume, relay, request_body


def event(text=None, reason=None, usage=None, timings=None, **delta):
    if text is not None:
        delta["content"] = text
    packet = {"choices": [{"delta": delta, "finish_reason": reason}]}
    if usage is not None:
        packet["usage"] = usage
    if timings is not None:
        packet["timings"] = timings
    return b"data: " + json.dumps(packet).encode() + b"\n"


def _http_reply(payload: bytes):
    ctx = MagicMock()
    ctx.__enter__.return_value.read.return_value = payload
    return ctx


def _sse_reply(lines):
    ctx = MagicMock()
    ctx.__enter__.return_value = iter(lines)
    return ctx


class ProtocolV2Test(unittest.TestCase):
    def test_chat_body_memories_summary_and_cache_prompt(self):
        turn = {"role": "user", "text": "你好", "image": "ignored"}
        body = request_body(
            [turn], "Aqua", memories=["喜欢热白饭", "称呼对方为搭档"], summary="聊过桌面缩放。", max_tokens=99999, cache_prompt=True
        )
        self.assertEqual(body["max_tokens"], 4096)
        self.assertTrue(body["cache_prompt"])
        self.assertTrue(body["stream"])
        self.assertEqual(body["messages"][1], {"role": "user", "content": "你好"})
        sys_msg = body["messages"][0]["content"]
        self.assertIn("Aqua", sys_msg)
        self.assertIn("[已确认的长期记忆]\n喜欢热白饭\n称呼对方为搭档", sys_msg)
        self.assertIn("[前情摘要]\n聊过桌面缩放。", sys_msg)

        reset_body = request_body([turn], "Aqua", max_tokens=10, cache_prompt=False)
        self.assertEqual(reset_body["max_tokens"], 64)
        self.assertFalse(reset_body["cache_prompt"])

    def test_bounds_and_role_validation(self):
        user = {"role": "user", "text": "Q"}
        asst = {"role": "assistant", "text": "A"}
        for bad_turns in (
            [], [user, user], [user] * 202, [dict(user, role="system")],
            [dict(user, text=" ")], [dict(user, text="a" * 16385)],
        ):
            with self.assertRaises(ValueError):
                request_body(bad_turns, "Aqua")
        with self.assertRaises(ValueError):
            request_body([user, asst, user], "Aqua", memories=["m"] * 31)
        with self.assertRaises(ValueError):
            request_body([user], "Aqua", memories=["  "])
        with self.assertRaises(ValueError):
            request_body([user], "Aqua", memories=["x" * 257])
        with self.assertRaises(ValueError):
            request_body([user], "Aqua", summary="s" * 8193)
        with self.assertRaises(ValueError):
            request_body([user], "Aqua", max_tokens=True)
        with self.assertRaises(ValueError):
            compact_body([], "", "prompt")
        with self.assertRaises(ValueError):
            compact_body([{"user": "u", "assistant": "a"}] * 201, "", "prompt")
        with self.assertRaises(ValueError):
            compact_body([{"user": " ", "assistant": "a"}], "", "prompt")

    def test_v1_emits_upgrade_error(self):
        out = []
        relay({"version": 1, "messages": []}, out.append)
        self.assertEqual(out, [{"error": "upgrade"}])

    def test_probe_with_and_without_props(self):
        with tempfile.TemporaryDirectory() as tmp:
            pfile = Path(tmp) / "persona.txt"
            pfile.write_text("你是 Aqua。", encoding="utf-8")
            with patch.object(stream, "PERSONA_PATH", str(pfile)), patch("stream.urllib.request.build_opener") as opener:
                client = opener.return_value
                client.open.side_effect = [
                    _http_reply(b'{"status":"ok"}'),
                    _http_reply(b'{"default_generation_settings":{"n_ctx":16384}}'),
                ]
                out = []
                relay({"version": 2, "op": "probe"}, out.append)
                self.assertEqual(len(out), 1)
                self.assertEqual(out[0]["ready"], 2)
                self.assertEqual(out[0]["ctx_size"], 16384)
                self.assertGreater(out[0]["persona_tokens"], 0)

                client.open.side_effect = [_http_reply(b'{"status":"ok"}'), OSError("no props")]
                out2 = []
                relay({"version": 2, "messages": []}, out2.append)
                self.assertEqual(out2[0]["ready"], 2)
                self.assertNotIn("ctx_size", out2[0])

    def test_chat_relay_streams_and_extracts_usage_and_timings(self):
        out = []
        consume([
            b": heartbeat",
            event(reasoning_content="hidden"),
            event("你"),
            event("好\n", "stop", usage={"prompt_tokens": 312, "prompt_tokens_details": {"cached_tokens": 250}}),
            b"data: [DONE]",
        ], out.append)
        self.assertEqual(out, [{"delta": "你"}, {"delta": "好\n"}, {"done": True, "prompt_tokens": 312, "cached_tokens": 250}])

        out_t = []
        consume([
            event("ok", "stop"),
            b"data: " + json.dumps({"choices": [], "timings": {"prompt_n": 180, "cache_n": 120}}).encode() + b"\n",
            b"data: [DONE]",
        ], out_t.append)
        self.assertEqual(out_t[-1], {"done": True, "prompt_tokens": 300, "cached_tokens": 120})

        with tempfile.TemporaryDirectory() as tmp:
            pfile = Path(tmp) / "persona.txt"
            pfile.write_text("你是 Aqua", encoding="utf-8")
            with patch.object(stream, "PERSONA_PATH", str(pfile)), patch("stream.urllib.request.build_opener") as opener:
                client = opener.return_value
                client.open.return_value = _sse_reply([event("哈喽", "stop"), b"data: [DONE]"])
                relayed = []
                relay({
                    "version": 2, "op": "chat",
                    "messages": [{"role": "user", "text": "hi"}],
                    "memories": ["喜欢白饭"], "summary": "之前聊过。", "reset_cache": True,
                }, relayed.append)
                self.assertEqual(relayed, [{"delta": "哈喽"}, {"done": True}])
                req = client.open.call_args.args[0]
                self.assertEqual(client.open.call_args.kwargs["timeout"], 120)
                sent_body = json.loads(req.data.decode("utf-8"))
                self.assertFalse(sent_body["cache_prompt"])
                self.assertIn("[已确认的长期记忆]", sent_body["messages"][0]["content"])

    def test_compact_success_and_failure_modes(self):
        with tempfile.TemporaryDirectory() as tmp:
            missing_compact = str(Path(tmp) / "missing_compact.txt")
            with patch.object(stream, "COMPACT_PATH", missing_compact), patch("stream.urllib.request.build_opener") as opener:
                client = opener.return_value
                client.open.return_value = _sse_reply([event("话题：桌面宠物。"), event("决定：保留Q版。", "stop"), b"data: [DONE]"])
                out = []
                relay({
                    "version": 2, "op": "compact",
                    "prior_summary": "旧摘要",
                    "turns": [{"user": "你好", "assistant": "在的"}],
                }, out.append)
                self.assertEqual(out, [{"summary": "话题：桌面宠物。决定：保留Q版。"}])
                sent_body = json.loads(client.open.call_args.args[0].data.decode("utf-8"))
                self.assertEqual(sent_body["temperature"], 0.2)
                self.assertFalse(sent_body["cache_prompt"])

                client.open.return_value = _sse_reply([event("半截", "length"), b"data: [DONE]"])
                out_lim = []
                relay({"version": 2, "op": "compact", "turns": [{"user": "u", "assistant": "a"}]}, out_lim.append)
                self.assertEqual(out_lim, [{"error": "limit"}])

                client.open.return_value = _sse_reply([event("   ", "stop"), b"data: [DONE]"])
                out_empty = []
                relay({"version": 2, "op": "compact", "turns": [{"user": "u", "assistant": "a"}]}, out_empty.append)
                self.assertEqual(out_empty, [{"error": "incomplete"}])

    def test_truncation_is_not_a_complete_reply(self):
        for lines, error in (([event("片段", "length")], "limit"), ([event("片段")], "incomplete"), ([event("", "stop")], "incomplete")):
            out = []
            consume([*lines, b"data: [DONE]"], out.append)
            self.assertEqual(out[-1], {"error": error})
        with self.assertRaises(ValueError):
            consume([event("early EOF", "stop")], lambda pkt: self.assertNotIn("done", pkt))


if __name__ == "__main__":
    unittest.main()
