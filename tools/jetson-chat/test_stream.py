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
    def test_bundled_chat_separates_live_context_without_rewriting_history(self):
        past = [{"role": "user", "text": "以前"}, {"role": "assistant", "text": "旧回复"}]
        directive = "<runtime_directive>\n形态: Q版\n</runtime_directive>"
        question = "你觉得呢？"
        turns = past + [{"role": "user", "text": directive + "\n\n" + question}]
        with patch.object(stream, "PACKAGED_PERSONA", "本机角色", create=True), \
             patch.object(stream, "_read_text_or_fallback", side_effect=AssertionError):
            self.assertIsNone(stream._load_scene("rest"))
            self.assertEqual(stream._persona(), "本机角色")
            body = request_body(turns, stream._persona())["messages"]
        self.assertEqual([m["content"] for m in body[1:3]], ["以前", "旧回复"])
        self.assertEqual(body[-1]["role"], "user")
        self.assertTrue(body[-1]["content"].startswith(directive))
        self.assertTrue(body[-1]["content"].endswith(question))
        self.assertNotIn(directive, body[0]["content"])
        self.assertEqual(turns[-1]["text"], directive + "\n\n" + question)

    def test_life_capability_requires_an_opt_in_and_a_complete_reply(self):
        for enabled, stop in [(False, "stop"), (True, "length"), (True, "stop")]:
            out = []
            with patch("stream._read_text_or_fallback", return_value="Aqua"), patch("stream.urllib.request.build_opener") as opener:
                client = opener.return_value
                client.open.return_value = _sse_reply([event('{"invite": "nap"}', stop), b"data: [DONE]"])
                relay({"version": 2, "op": "chat", "life_invites": int(enabled),
                       "messages": [{"role": "user", "text": "你好"}]}, out.append)
                self.assertEqual(client.open.call_count, 1)
            self.assertEqual(out[0], {"delta": '{"invite": "nap"}'})
            self.assertEqual(out[-1].get("life_invites"), 1 if enabled and stop == "stop" else None)

    def test_invitation_uses_the_latest_utterance_and_a_separate_classifier(self):
        positive = {"subject": "assistant", "intent": "invitation", "target": "nap"}
        for label, stop, expected in [
            (positive, "stop", "nap"),
            (dict(positive, subject="together", target="read"), "stop", "read"),
            (dict(positive, intent="negation"), "stop", "none"),
            (dict(positive, subject="self"), "stop", "none"),
            (dict(positive, target="stroll"), "stop", "none"),
            (dict(positive, owner=2), "stop", "none"),
            (positive, "length", "none"),
        ]:
            with patch("stream.urllib.request.build_opener") as opener:
                client = opener.return_value
                choice = {"finish_reason": stop, "message": {"content": json.dumps(label)}}
                client.open.return_value = _http_reply(json.dumps({"choices": [choice]}).encode())
                out = []
                relay({"version": 2, "op": "invite", "text": "该休息啦", "summary": "private"}, out.append)
                self.assertEqual(out, [{"invite": expected}])
                body = json.loads(client.open.call_args.args[0].data)
                self.assertIn("该休息啦", body["messages"][-1]["content"])
                self.assertNotIn("private", str(body))
                self.assertFalse(body["stream"])

    def test_local_veto_can_only_abstain(self):
        with patch("stream.urllib.request.build_opener") as opener:
            for text in ("先别睡呀", "不要看书了", "晚点再去睡吧", "他说“睡觉吧”", "明天一起读书吧"):
                out = []
                relay({"version": 2, "op": "invite", "text": text}, out.append)
                self.assertEqual(out, [{"invite": "none"}])
            opener.return_value.open.assert_not_called()


    def test_desk_invitation_uses_only_capability_and_structured_latest_utterance(self):
        invite = {"subject": "assistant", "intent": "invitation", "target": "desk"}
        stop = {"subject": "assistant", "intent": "cancellation", "target": "desk"}
        for text, state, label, finish, expected in [
            ("去小桌边歇会儿吧", "ready", invite, "stop", "desk_start"),
            ("去小桌边歇会儿吧", None, invite, "stop", "none"),
            ("去小桌边歇会儿吧", "unavailable", invite, "stop", "none"),
            ("去小桌边歇会儿吧", "mature", invite, "stop", "none"),
            ("去小桌边歇会儿吧", True, invite, "stop", "none"),
            ("去小桌边歇会儿吧", "active", invite, "stop", "none"),
            ("我先去桌边歇会儿", "ready", dict(invite, subject="self"), "stop", "none"),
            ("你在干什么呢", "ready", invite, "stop", "none"),
            ("小桌有什么用", "ready", dict(invite, intent="question"), "stop", "none"),
            ("陪我聊会儿，桌边挺舒服的", "ready", dict(invite, intent="other"), "stop", "none"),
            ("小桌旁的故事", "ready", dict(invite, intent="quote"), "stop", "none"),
            ("收起小桌吧", "active", stop, "stop", "desk_stop"),
            ("帮我收桌吧", "active", stop, "stop", "desk_stop"),
            ("收掉桌子吧", "active", stop, "stop", "desk_stop"),
            ("Come rest at your little desk.", "ready", invite, "stop", "desk_start"),
            ("Put the tablet away.", "active", stop, "stop", "none"),
            ("Clean the vegetable.", "ready", invite, "stop", "none"),
            ("Look up the timetable.", "ready", invite, "stop", "none"),
            ("Tidy up the desktop.", "ready", invite, "stop", "none"),
            ("停下靠小桌的动作", "active", stop, "stop", "desk_stop"),
            ("取消小桌动作", "active", stop, "stop", "desk_stop"),
            ("收起小桌吧", "ready", stop, "stop", "none"),
            ("收起小桌吧", "ready", invite, "stop", "none"),
            ("收起小桌吧", "active", dict(invite,target="nap"), "stop", "none"),
            ("收起小桌吧", None, stop, "stop", "none"),
            ("去小桌边歇会儿吧", "ready", invite, "length", "none"),
            ("去小桌边歇会儿吧", "ready", dict(invite, executed=True), "stop", "none"),
            ("去小桌边歇会儿吧", "ready", '{"subject":', "stop", "none"),
            ("去小桌边歇会儿吧", "ready", dict(invite, ticket=1), "stop", "none"),
            ("停下靠小桌的动作", "active", dict(invite,target="nap"), "stop", "none"),
            ("去看本书吧", "ready", dict(invite,target="read"), "stop", "read"),
            ("快去睡啦", "active", dict(invite,target="nap"), "stop", "nap"),
        ]:
            with self.subTest(text=text,state=state,label=label):
                with patch("stream.urllib.request.build_opener") as opener:
                    client=opener.return_value
                    content=label if isinstance(label,str) else json.dumps(label)
                    choice={"finish_reason":finish,"message":{"content":content}}
                    client.open.return_value=_http_reply(json.dumps({"choices":[choice]}).encode())
                    out=[]
                    relay({"version":2,"op":"invite","text":text,"desk_state":state,"ticket":"never-forward","summary":"private"},out.append)
                    self.assertEqual(out,[{"invite":expected}])
                    body=json.loads(client.open.call_args.args[0].data)
                    self.assertNotIn("never-forward",str(body))
                    self.assertNotIn("private",str(body))
                    self.assertIn(text,body["messages"][-1]["content"])
                    enums=body["response_format"]["schema"]["properties"]["target"]["enum"]
                    self.assertEqual("desk" in enums,state in ("ready","active"))

    def test_desk_abstention_never_invokes_model(self):
        with patch("stream.urllib.request.build_opener") as opener:
            for text,state in [
                ("别摆小桌", "ready"),("别收起小桌", "active"),("小桌已经收起来了", "active"),
                ("故事里她来到桌子边", "ready"),("明天去小桌边歇会儿", "ready"),
                ("他说“去小桌边歇会儿”", "ready"),("翻译收起小桌", "active"),
                ("小桌已撤回", "active"),("停下", "active"),("取消", "active"),
                ("取消小桌动作", "ready"),("先别睡", "active"),("晚点再读", "ready"),
            ]:
                out=[];relay({"version":2,"op":"invite","text":text,"desk_state":state},out.append)
                self.assertEqual(out,[{"invite":"none"}],text)
            opener.return_value.open.assert_not_called()

    def test_chat_body_memories_summary_and_cache_prompt(self):
        turn = {"role": "user", "text": "你好", "image": "ignored"}
        body = request_body(
            [turn], "Aqua", scene_text="现在是闲聊。", memories=["喜欢热白饭", "称呼对方为搭档"], summary="聊过桌面缩放。", max_tokens=99999, cache_prompt=True
        )
        self.assertEqual(body["max_tokens"], 4096)
        self.assertTrue(body["cache_prompt"])
        self.assertTrue(body["stream"])
        self.assertEqual(body["messages"][1], {"role": "user", "content": "你好"})
        sys_msg = body["messages"][0]["content"]
        idx_p = sys_msg.index("Aqua")
        idx_sc = sys_msg.index("[当前场景]\n现在是闲聊。")
        idx_mem = sys_msg.index("[已确认的长期记忆]\n喜欢热白饭\n称呼对方为搭档")
        idx_sum = sys_msg.index("[前情摘要]\n聊过桌面缩放。")
        self.assertTrue(idx_p < idx_sc < idx_mem < idx_sum)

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
            compact_body([{"user": " ", "assistant": "a"}], "", "prompt")

    def test_long_short_turn_history_is_not_rejected_by_message_count(self):
        messages = [
            {"role": role, "text": str(index)}
            for index in range(251)
            for role in ("user", "assistant")
        ] + [{"role": "user", "text": "last"}]
        body = request_body(messages, "Aqua")
        self.assertEqual(len(body["messages"]), len(messages) + 1)
        self.assertEqual(body["messages"][1]["content"], "0")
        turns = [{"user": str(index), "assistant": "a"} for index in range(251)]
        compact = compact_body(turns, "", "prompt")
        self.assertIn("用户：0\nAqua：a", compact["messages"][-1]["content"])
        self.assertIn("用户：250\nAqua：a", compact["messages"][-1]["content"])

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
                    "scene": "late_night",
                    "messages": [{"role": "user", "text": "hi"}],
                    "memories": ["喜欢白饭"], "summary": "之前聊过。", "reset_cache": True,
                }, relayed.append)
                self.assertEqual(relayed, [{"delta": "哈喽"}, {"done": True}])
                req = client.open.call_args.args[0]
                self.assertEqual(client.open.call_args.kwargs["timeout"], 120)
                sent_body = json.loads(req.data.decode("utf-8"))
                self.assertFalse(sent_body["cache_prompt"])
                self.assertIn("[当前场景]\n现在已经是深夜", sent_body["messages"][0]["content"])
                self.assertIn("[已确认的长期记忆]", sent_body["messages"][0]["content"])

                # Custom SCENES_DIR overrides fallback, while omitted scene keeps v2 compatibility
                sdir = Path(tmp) / "scenes"
                sdir.mkdir()
                (sdir / "chat.txt").write_text("自定义闲聊场景。", encoding="utf-8")
                with patch.object(stream, "SCENES_DIR", str(sdir)):
                    client.open.return_value = _sse_reply([event("在", "stop"), b"data: [DONE]"])
                    out_custom = []
                    relay({"version": 2, "op": "chat", "scene": "chat", "messages": [{"role": "user", "text": "hi"}]}, out_custom.append)
                    custom_body = json.loads(client.open.call_args.args[0].data.decode("utf-8"))
                    self.assertIn("[当前场景]\n自定义闲聊场景。", custom_body["messages"][0]["content"])

                    client.open.return_value = _sse_reply([event("在", "stop"), b"data: [DONE]"])
                    out_none = []
                    relay({"version": 2, "op": "chat", "messages": [{"role": "user", "text": "hi"}]}, out_none.append)
                    none_body = json.loads(client.open.call_args.args[0].data.decode("utf-8"))
                    self.assertNotIn("[当前场景]", none_body["messages"][0]["content"])

                for bad_scene in ("bogus", 123, "../secret"):
                    with self.assertRaises(ValueError):
                        relay({"version": 2, "op": "chat", "scene": bad_scene, "messages": [{"role": "user", "text": "hi"}]}, [].append)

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
