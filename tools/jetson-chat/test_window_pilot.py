"""CPU-only protocol and SSE tests. No GPU, HTTP service or remote shell is launched."""
import io
import json
import unittest
from unittest.mock import patch
import window_pilot as relay


def payload():
    return {"max_tokens": 16, "stream": True,
            "response_format": {"json_schema": {"schema": {"properties": {"action": {"enum": ["ignore", "glance"]}}}}}}


def pkt(i):
    return json.dumps({"id": i, "payload": payload()}).encode() + b"\n"


class WindowPilot(unittest.TestCase):
    def test_hello_without_inference_and_no_crossed_duplicate(self):
        out, calls = [], []
        def decide(p):
            self.assertEqual(out[0], {"event": "ready", "protocol": 1})
            calls.append(p)
            return '{"action":"ignore"}'
        relay.serve(io.BytesIO(b""), out.append, decide)
        self.assertEqual((len(out), len(calls)), (1, 0))
        out.clear()
        relay.serve(io.BytesIO(pkt(1) + pkt(2) + pkt(2) + pkt(3)), out.append, decide)
        self.assertEqual([v["id"] for v in out[1:]], [1, 2])
        self.assertEqual(len(calls), 2)

    def test_no_shortcuts_for_partial_sse(self):
        start = b'data: {"choices":[{"delta":{"content":"{\\\"action\\\":\\\"glance\\\"}"}}]}\n\n'
        stop = b'data: {"choices":[{"delta":{},"finish_reason":"stop"}]}\n\n'
        end = b'data: [DONE]\n\n'
        for data in [start, start+stop, start+end, start+stop+start+end]:
            with self.subTest(data=data), patch.object(relay.urllib.request, "urlopen", return_value=io.BytesIO(data)):
                with self.assertRaises(ValueError): relay.infer(payload())
        with patch.object(relay.urllib.request, "urlopen", return_value=io.BytesIO(start+stop+end)) as call:
            self.assertEqual(json.loads(relay.infer(payload())), {"action": "glance"})
            self.assertEqual(call.call_args.args[0].full_url, "http://127.0.0.1:18082/v1/chat/completions")

    def test_invalid_scope_has_no_model_call(self):
        for raw in [pkt(2), b"x"*8200, pkt(1).replace(b'"glance"', b'"move"')]:
            with self.subTest(data=raw[:48]):
                out=[]
                relay.serve(io.BytesIO(raw), out.append, lambda _: self.fail("invalid packet triggered a call"))
                self.assertEqual(out, [{"event":"ready","protocol":1}])
