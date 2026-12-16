import json
import unittest
from unittest.mock import patch

from stream import consume, relay, request_body


def event(text=None, reason=None, **delta):
    if text is not None:
        delta["content"] = text
    packet = {"choices": [{"delta": delta, "finish_reason": reason}]}
    return b"data: " + json.dumps(packet).encode() + b"\n"


class ProtocolTest(unittest.TestCase):
    def test_only_text_in_order_and_no_prompt_cache(self):
        turn = {"role": "user", "text": "你好", "image": "ignored"}
        body = request_body([turn], "Aqua")
        self.assertEqual(body["messages"], [
            {"role": "system", "content": "Aqua"},
            {"role": "user", "content": "你好"},
        ])
        self.assertFalse(body["cache_prompt"])
        self.assertTrue(body["stream"])

    def test_role_injection_and_broken_turns(self):
        user = {"role": "user", "text": "Q"}
        for turns in ([], [user, user], [user] * 3, [dict(user, role="system")],
                      [dict(user, text=" ")], [dict(user, text="a"*4097)]):
            with self.assertRaises(ValueError):
                request_body(turns, "Aqua")

    def test_health_probe_never_generates(self):
        with patch("stream.urllib.request.build_opener") as opener:
            client = opener.return_value
            client.open.return_value.__enter__.return_value.read.return_value = b'{"status":"ok"}'
            out = []
            relay({"version": 1, "messages": []}, out.append)
            self.assertEqual(out, [{"ready": 1}])
            client.open.assert_called_once_with("http://127.0.0.1:8080/health", timeout=4)

    def test_only_assistant_content_is_streamed(self):
        out = []
        consume([b": heartbeat", event(reasoning_content="hidden"), event("你"),
                 event("好\n", "stop"), b"data: [DONE]"], out.append)
        self.assertEqual(out, [{"delta": "你"}, {"delta": "好\n"}, {"done": True}])

    def test_truncation_is_not_a_complete_reply(self):
        for lines, error in (([event("片段", "length")], "limit"),
                             ([event("片段")], "incomplete"), ([event("", "stop")], "incomplete")):
            out = []
            consume([*lines, b"data: [DONE]"], out.append)
            self.assertEqual(out[-1], {"error": error})
        with self.assertRaises(ValueError):
            consume([event("early EOF", "stop")], self.fail_if_complete)

    def fail_if_complete(self, packet):
        self.assertNotIn("done", packet)
