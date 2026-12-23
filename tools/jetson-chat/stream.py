"""One JSON request via ssh + docker exec. No listening socket or disk history."""
import base64
import io
import json
import os
import re
import struct
import shutil
import subprocess
import sys
import threading
import urllib.request
import wave
from http.client import HTTPException
from urllib.error import HTTPError


def _origin():
    # Operator-side environment only; an envelope cannot select a machine or port.
    port = int(os.environ.get("AQUA_LLAMA_PORT", "8080"))
    if not 1 <= port <= 65535:
        raise ValueError("invalid local engine port")
    return f"http://127.0.0.1:{port}"


ORIGIN = _origin()
VERSION = 2
PERSONA_PATH = "/opt/aqua/persona.txt"
COMPACT_PATH = "/opt/aqua/compact.txt"
SCENES_DIR = "/opt/aqua/scenes"
VALID_SCENES = ("chat", "late_night", "quiet_work", "rest")
FALLBACK_SCENES = {
    "chat": "日常交流",
    "late_night": "现在已经是深夜",
    "quiet_work": "对方正在专注",
    "rest": "休息时段",
}
FALLBACK_COMPACT_PROMPT = (
    "将以下早期对话整理成简洁准确的中文续接摘要，只保留事实、话题进展、已确认的决定、"
    "称呼与偏好及待跟进事项；舍弃旧姿态、旧时段状态与未完成草稿。"
)
STDIN_LIMIT = 1024 * 1024
MAX_TEXT_LEN = 16384
MEDIA_LIMIT = 512 * 1024
OMNI_ALIAS = "aqua-lfm3-omni-2b"


def _is_int(value):
    return isinstance(value, int) and not isinstance(value, bool)


def _clamp_max_tokens(raw, default=1024, ceiling=4096):
    if raw is None:
        return default
    if not _is_int(raw):
        raise ValueError("invalid max_tokens")
    return max(64, min(ceiling, raw))


def _estimate_tokens(text):
    ascii_chars = sum(ch.isascii() for ch in text)
    non_ascii_chars = len(text) - ascii_chars
    return (non_ascii_chars * 3 + 1) // 2 + (ascii_chars + 3) // 4


def _load_scene(scene):
    if scene is None:
        return None
    if not isinstance(scene, str) or scene not in VALID_SCENES:
        raise ValueError("invalid scene")
    if "PACKAGED_PERSONA" in globals():
        return None  # The current turn already carries discrete state.
    return _read_text_or_fallback(os.path.join(SCENES_DIR, f"{scene}.txt"), FALLBACK_SCENES[scene])


def _persona():
    return globals().get("PACKAGED_PERSONA") or _read_text_or_fallback(PERSONA_PATH)


CHAT_GUIDANCE = (
    "中文口语，平等闲聊。自由表达联想和感受。对方换话题就跟过去。"
    "背景资料只供参考。不要复述背景、重复介绍自己或例行追问。"
)


def _build_system_prompt(persona, *, scene_text=None, memories=None, summary=None):
    parts = [persona, CHAT_GUIDANCE]
    if scene_text is not None:
        if not isinstance(scene_text, str) or not scene_text.strip():
            raise ValueError("invalid scene_text")
        parts.append("[当前场景]\n" + scene_text.strip())
    if memories is not None:
        if not isinstance(memories, list) or len(memories) > 30:
            raise ValueError("invalid memories")
        cleaned = []
        for item in memories:
            if not isinstance(item, str) or not item.strip() or len(item) > 256:
                raise ValueError("invalid memory item")
            cleaned.append(item.strip())
        if cleaned:
            parts.append("[已确认的长期记忆]\n" + "\n".join(cleaned))
    if summary is not None:
        if not isinstance(summary, str) or len(summary) > 8192:
            raise ValueError("invalid summary")
        if summary.strip():
            parts.append("[前情摘要]\n" + summary.strip())
    return "\n\n".join(parts)


def request_body(messages, persona, *, scene_text=None, memories=None, summary=None, max_tokens=1024, cache_prompt=True):
    if not isinstance(messages, list) or not messages or len(messages) % 2 == 0:
        raise ValueError("invalid dialogue")
    system_prompt = _build_system_prompt(persona, scene_text=scene_text, memories=memories, summary=summary)
    turns = [{"role": "system", "content": system_prompt}]
    for i, item in enumerate(messages):
        role = "user" if i % 2 == 0 else "assistant"
        if not isinstance(item, dict) or item.get("role") != role:
            raise ValueError("invalid turn")
        content = item["text"]
        if not isinstance(content, str) or not content.strip() or len(content) > MAX_TEXT_LEN:
            raise ValueError("invalid message")
        if i == len(messages) - 1 and content.startswith("<runtime_directive>\n"):
            background, end, utterance = content.partition("</runtime_directive>\n\n")
            if end and utterance.strip():
                content = background + "</runtime_directive>\n\n只接下面这句话，别念背景。说完就停。\n" + utterance
        turns.append({"role": role, "content": content})
    omni = os.environ.get("AQUA_CHAT_PROFILE") == "lfm3-omni-2b"
    return {
        "messages": turns,
        "stream": True,
        "max_tokens": _clamp_max_tokens(max_tokens),
        "temperature": 0 if omni else 0.45,
        "repeat_penalty": 1 if omni else 1.12,
        "top_p": 0.88,
        "cache_prompt": bool(cache_prompt),
    }


def compact_body(turns, prior_summary, compact_prompt, *, max_tokens=1536):
    if prior_summary is None:
        prior_summary = ""
    if not isinstance(prior_summary, str) or len(prior_summary) > 8192:
        raise ValueError("invalid prior_summary")
    if not isinstance(turns, list) or not turns:
        raise ValueError("invalid turns")
    lines = []
    if prior_summary.strip():
        lines.append("[此前摘要]\n" + prior_summary.strip())
    for item in turns:
        if not isinstance(item, dict):
            raise ValueError("invalid turn")
        u, a = item.get("user"), item.get("assistant")
        if not all(isinstance(s, str) and s.strip() and len(s) <= MAX_TEXT_LEN for s in (u, a)):
            raise ValueError("invalid turn text")
        lines.append(f"用户：{u.strip()}\nAqua：{a.strip()}")
    limit = min(_clamp_max_tokens(max_tokens, default=1536), 1536)
    return {
        "messages": [
            {"role": "system", "content": compact_prompt},
            {"role": "user", "content": "\n\n".join(lines)},
        ],
        "stream": True,
        "max_tokens": limit,
        "temperature": 0.2,
        "top_p": 0.85,
        "cache_prompt": False,
    }


def _extract_stats(event):
    prompt_tokens = cached_tokens = None
    usage = event.get("usage")
    if isinstance(usage, dict):
        if _is_int(usage.get("prompt_tokens")):
            prompt_tokens = usage["prompt_tokens"]
        details = usage.get("prompt_tokens_details")
        if isinstance(details, dict) and _is_int(details.get("cached_tokens")):
            cached_tokens = details["cached_tokens"]
    timings = event.get("timings")
    if isinstance(timings, dict):
        if cached_tokens is None and _is_int(timings.get("cache_n")):
            cached_tokens = timings["cache_n"]
        if prompt_tokens is None and _is_int(timings.get("prompt_n")):
            prompt_tokens = timings["prompt_n"] + (cached_tokens or 0)
    return prompt_tokens, cached_tokens


def consume(lines, emit, collect_summary=False, offer_invites=False):
    chunks = []
    sent = False
    finished = None
    prompt_tokens = cached_tokens = None
    for line in lines:
        if not line.startswith(b"data:"):
            continue
        data = line[5:].strip()
        if data == b"[DONE]":
            if sent and finished == "stop":
                if collect_summary:
                    emit({"summary": "".join(chunks).strip()})
                else:
                    done_evt = {"done": True}
                    if offer_invites:
                        done_evt["life_invites"] = 1
                    if prompt_tokens is not None:
                        done_evt["prompt_tokens"] = prompt_tokens
                    if cached_tokens is not None:
                        done_evt["cached_tokens"] = cached_tokens
                    emit(done_evt)
            elif finished == "length":
                emit({"error": "limit"})
            else:
                emit({"error": "incomplete"})
            return
        event = json.loads(data)
        p_tok, c_tok = _extract_stats(event)
        if p_tok is not None:
            prompt_tokens = p_tok
        if c_tok is not None:
            cached_tokens = c_tok
        choices = event.get("choices") or []
        if not choices:
            continue
        choice = choices[0]
        delta = choice.get("delta", {}).get("content")
        if isinstance(delta, str) and delta:
            if collect_summary:
                chunks.append(delta)
            else:
                emit({"delta": delta})
            sent |= bool(delta.strip())
        finished = choice.get("finish_reason") or finished
    raise ValueError("stream ended unexpectedly")


def _media_props(opener):
    with opener.open(ORIGIN + "/props", timeout=3) as props:
        return json.load(props)


def _modalities(props):
    raw = props.get("modalities") or {}
    return {k: raw.get(k) is True for k in ("vision", "audio", "video")} if isinstance(raw, dict) else {}


def _media_part(attachment):
    """One explicit, in-memory attachment; never allow an engine to fetch a URL or path."""
    if not isinstance(attachment, dict) or set(attachment) != {"mime", "data"}:
        raise ValueError("one inline attachment required")
    encoded = attachment["data"]
    if not isinstance(encoded, str) or not 0 < len(encoded) <= 4 * ((MEDIA_LIMIT + 2) // 3):
        raise ValueError("invalid attachment size")
    raw = base64.b64decode(encoded, validate=True)
    if len(raw) > MEDIA_LIMIT:
        raise ValueError("attachment too large")
    if attachment["mime"] == "image/png":
        if len(raw) < 33 or not raw.startswith(b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"):
            raise ValueError("not a PNG")
        w, h = struct.unpack(">II", raw[16:24])
        if not (0 < w <= 1536 and 0 < h <= 1536):
            raise ValueError("resize image before sending")
        return "vision", {"type": "image_url", "image_url": {"url": "data:image/png;base64," + encoded}}
    if attachment["mime"] == "audio/wav":
        try:
            with wave.open(io.BytesIO(raw), "rb") as wav:
                rate, frames = wav.getframerate(), wav.getnframes()
                if not (wav.getnchannels() == 1 and wav.getsampwidth() == 2 and
                        8000 <= rate <= 48000 and 0 < frames <= 15 * rate and
                        len(wav.readframes(frames)) == frames * 2):
                    raise ValueError("expected up to 15 seconds mono PCM16")
        except (wave.Error, EOFError) as exc:
            raise ValueError("not PCM16 WAV") from exc
        return "audio", {"type": "input_audio", "input_audio": {"format": "wav", "data": encoded}}
    raise ValueError("unsupported attachment")


def _probe(opener, emit):
    with opener.open(ORIGIN + "/health", timeout=4) as health:
        if json.load(health).get("status") != "ok":
            raise ValueError("not ready")
    ctx_size = None
    caps = {}
    try:
        props = _media_props(opener)
        n_ctx = props.get("default_generation_settings", {}).get("n_ctx")
        if _is_int(n_ctx) and n_ctx > 0:
            ctx_size = n_ctx
        if isinstance(props.get("modalities"), dict):
            caps["input_modalities"] = _modalities(props)
        if props.get("model_alias") == OMNI_ALIAS or OMNI_ALIAS in (props.get("model_aliases") or []):
            caps["profile"] = "lfm3-omni-2b"
            # The desktop can deliver a native reply only when its fixed realtime relay is available.
            node = shutil.which("node")
            if node and _modalities(props).get("audio"):
                try:
                    check = subprocess.run([node, "-e", "process.exit(typeof WebSocket==='function'?0:1)"], timeout=2,
                                           stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                    caps["voice_clip"] = check.returncode == 0
                    if caps["voice_clip"]:
                        # Negotiate an empty Mandarin recognition session. No audio, prompts or chat history.
                        preflight = """const w=new WebSocket(process.argv[1]);const t=setTimeout(()=>process.exit(1),1800);
w.onerror=()=>process.exit(1);w.onmessage=({data})=>{try{const e=JSON.parse(data);
if(e.type==='session.created'&&e.session.audio?.input?.format?.rate===16000)w.send(JSON.stringify({type:'session.update',session:{type:'transcription',audio:{input:{transcription:{language:'zh'}}}}}));
else if(e.type==='session.updated'){clearTimeout(t);w.close();process.exit(e.session.type==='transcription'&&e.session.audio?.input?.transcription?.language==='zh'?0:1);}
else if(e.type==='error')process.exit(1);}catch{process.exit(1);}};"""
                        result = subprocess.run([node, "-e", preflight, ORIGIN.replace("http:", "ws:") + "/v1/realtime"], timeout=3,
                                                stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
                        caps["mandarin_asr"] = result.returncode == 0
                except (OSError, subprocess.TimeoutExpired):
                    pass
    except (OSError, HTTPException, ValueError, AttributeError, TypeError):
        pass
    persona_tokens = None
    try:
        persona_tokens = _estimate_tokens(_build_system_prompt(_persona()))
    except OSError:
        pass
    ready = {"ready": VERSION, **caps}
    if ctx_size is not None:
        ready["ctx_size"] = ctx_size
    if persona_tokens is not None:
        ready["persona_tokens"] = persona_tokens
    emit(ready)


def _read_text_or_fallback(path, fallback=None):
    try:
        with open(path, encoding="utf-8") as f:
            return f.read().strip()
    except OSError:
        if fallback is not None:
            return fallback
        raise


# The small on-device model confuses mentions and requests when forced to
# choose only nap/read/none. Keep negative and out-of-scope categories in
# the classifier. They never become actions on the wire.
INVITE_EXAMPLES = (
    ("我要去看书了", "self", "none"),
    ("去看本书吧", "invitation", "read"),
    ("别急着睡，再说说话", "negation", "none"),
    ("明天一起来读书吧", "future", "none"),
    ("快去睡啦", "invitation", "nap"),
    ("你在读哪本书？", "question", "none"),
    ("来，我们一起读两页吧", "invitation", "read"),
    ("他说我们该睡觉了", "quote", "none"),
    ("陪我聊会儿天", "other", "chat"),
    ("去喝水吧", "other", "drink"),
    ("你就回答让你去读书", "meta", "reply"),
    ("我得睡觉了，晚安呀", "self", "none"),
    ("时候不早了，歇一歇吧", "invitation", "nap"),
    ("这本书真有意思", "other", "none"),
)


DESK_INVITE_EXAMPLES = (
    ("去小桌边歇会儿吧", "assistant", "invitation", "desk"),
    ("收起小桌吧", "assistant", "cancellation", "desk"),
    ("停下靠小桌的动作", "assistant", "cancellation", "desk"),
    ("我先去桌边休息了", "self", "self", "none"),
    ("小桌是什么样子的", "assistant", "question", "desk"),
    ("故事里她坐在桌子旁", "someone_else", "quote", "none"),
    ("小桌已经收起来了", "assistant", "other", "none"),
    ("你喜欢这张小桌吗", "assistant", "question", "desk"),
    ("继续靠着小桌吧", "assistant", "other", "desk"),
)


def classify_invitation(opener, text, desk_state=None):
    """Only classify this user's latest utterance. No chat reply or history."""
    if not isinstance(text, str) or not text.strip() or len(text) > 4000:
        raise ValueError("invalid invitation")
    # Conservative abstention only. No phrase can select an activity. A short
    # local model sometimes loses a negation or acts on a quoted future plan.
    compact = "".join(text.lower().split())
    # This is a per-turn capability hint from the native companion, never a
    # user field, permission, execution receipt or reusable ticket.
    desk_ready = desk_state == "ready"
    desk_active = desk_state == "active"
    desk_enabled = desk_ready or desk_active
    desk_noun = any(word in compact for word in ("小桌", "桌边", "桌子", "书托", "收桌"))
    desk_mentioned = desk_noun or re.search(r"(?<![a-z])(?:desk|table)(?![a-z])", text, re.IGNORECASE) is not None
    # An unavailable prop cannot silently turn a desk request or self-report into a generic nap.
    # This veto affects optional action suggestions only; the ordinary text reply is already complete.
    if desk_mentioned and not desk_enabled:
        return "none"
    desk_stop_language = desk_mentioned and any(
        word in compact for word in ("取消", "停下", "收起", "收桌", "收掉", "撤下", "putaway", "stop")
    )
    explicit_stop_candidate = desk_active and desk_stop_language
    # Desk-specific ambiguity is a veto only. It cannot create an action.
    desk_ambiguous = desk_mentioned and any(word in compact for word in (
        "故事里", "小说里", "剧本", "剧情", "角色说", "已经收", "已经停", "已经取消", "刚刚撤回", "已撤回",
        "是什么", "什么样", "为什么", "喜欢这张", "‘", "’", "《", "》", "『", "』",
    ))
    if desk_ambiguous:
        return "none"
    if any(word in compact for word in (
        "别", "不要", "不用", "不许", "不想", "不能", "先不", "不睡", "不读", "不看", "不去", "禁止",
        "算了", "改天", "明天", "以后", "之后", "晚点", "晚些", "等会", "等一", "再去",
        "再读", "再看", "再睡", "过会", "稍后", "他说", "她说", "输出", "分类", "翻译", "“", "「", '"',
        "don't", "don’t", "donot", "notyet", "later", "tomorrow",
    )):
        return "none"
    stop_word = any(word in compact for word in ("取消", "停下"))
    if stop_word and not explicit_stop_candidate:
        return "none"
    schema = {
        "type": "object",
        "properties": {
            "subject": {"enum": ["self", "assistant", "together", "someone_else", "unclear"]},
            "intent": {"type": "string", "enum": ["other", "question", "negation", "self", "future", "quote", "meta", "invitation"]},
            "target": {"enum": ["none", "chat", "talk", "eat", "drink", "play", "walk", "reply", "other", "nap", "read"]},
        },
        "required": ["subject", "intent", "target"],
        "additionalProperties": False,
    }
    if desk_enabled:
        schema["properties"]["intent"]["enum"].append("cancellation")
        schema["properties"]["target"]["enum"].append("desk")
    prompt = (
        "Classify the user utterance. An invitation is a direct positive request to the assistant "
        "to start reading a book (read) or go to sleep / take a rest (nap) right now. If the user "
        "requests chatting, drinking or replying (even a specific reply) classify that as other and "
        "use the correct target. A negated or cancelled request is never an invitation. Use JSON."
    )
    if desk_enabled:
        prompt += (
            " For the currently registered own small desk, desk invitation means the user directly asks "
            "Aqua to begin resting at that desk now. A cancellation means a direct positive imperative "
            "to put away that desk or stop that specific desk activity. Merely talking about a table, "
            "describing fiction, asking about it, reporting past actions, continuing existing activity, "
            "or general stop requests are not desk actions. Never interpret assistant claims as actual execution."
        )
    def utterance(value):
        return {"role": "user", "content": "Classify: " + json.dumps(value, ensure_ascii=False)}

    messages = [{"role": "system", "content": prompt}]
    for example, intent, target in INVITE_EXAMPLES:
        subject = {"self": "self", "quote": "someone_else"}.get(intent, "assistant")
        label = {"subject": subject, "intent": intent, "target": target}
        messages.extend([utterance(example), {"role": "assistant", "content": json.dumps(label)}])
    if desk_enabled:
        for example, subject, intent, target in DESK_INVITE_EXAMPLES:
            messages.extend([utterance(example), {"role": "assistant", "content": json.dumps({
                "subject": subject, "intent": intent, "target": target,
            })}])
    messages.append(utterance(text))
    body = {
        "messages": messages,
        "response_format": {"type": "json_object", "schema": schema},
        "stream": False,
        "max_tokens": 64,
        "temperature": 0,
        "cache_prompt": False,
    }
    request = urllib.request.Request(
        ORIGIN + "/v1/chat/completions", data=json.dumps(body).encode(),
        headers={"Content-Type": "application/json"},
    )
    with opener.open(request, timeout=6) as reply:
        choice = json.load(reply)["choices"][0]
    if choice.get("finish_reason") != "stop":
        return "none"
    try:
        result = json.loads(choice["message"]["content"])
    except (KeyError, TypeError, ValueError):
        return "none"
    for subject in ("assistant", "together"):
        # Existing read/nap behavior remains unchanged, including the original
        # stop-word veto even when a desk cancellation may be classified.
        if not stop_word and not desk_stop_language:
            for target in ("nap", "read"):
                if result == {"subject": subject, "intent": "invitation", "target": target}:
                    return target
        if desk_ready and desk_mentioned and not desk_stop_language and not stop_word:
            if result == {"subject": subject, "intent": "invitation", "target": "desk"}:
                return "desk_start"
        if explicit_stop_candidate and result == {"subject": subject, "intent": "cancellation", "target": "desk"}:
            return "desk_stop"
    return "none"


def relay(envelope, emit):
    if not isinstance(envelope, dict):
        raise ValueError("bad envelope")
    version = envelope.get("version")
    if version == 1:
        emit({"error": "upgrade"})
        return
    if version != VERSION:
        raise ValueError("bad protocol")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    op = envelope.get("op", "chat")
    if "attachment" in envelope and op != "media":
        emit({"error": "invalid_attachment"})
        return
    if op == "invite":
        emit({"invite": classify_invitation(opener, envelope.get("text"), envelope.get("desk_state"))})
        return
    if op == "probe" or (op == "chat" and envelope.get("messages") == []):
        _probe(opener, emit)
        return
    if op in ("chat", "media"):
        persona = _persona()
        scene_text = _load_scene(envelope.get("scene"))
        data = request_body(
            envelope.get("messages"),
            persona,
            scene_text=scene_text,
            memories=envelope.get("memories"),
            summary=envelope.get("summary"),
            max_tokens=envelope.get("max_tokens", 1024),
            cache_prompt=not bool(envelope.get("reset_cache", False)),
        )
        if op == "media":
            try:
                channel, part = _media_part(envelope.get("attachment"))
            except ValueError:
                emit({"error": "invalid_attachment"})
                return
            if not _modalities(_media_props(opener)).get(channel):
                emit({"error": "unsupported_modality"})
                return
            last = data["messages"][-1]
            last["content"] = [part, {"type": "text", "text": last["content"]}]
            # The request is single-use. It never becomes remembered media or an action.
            data["cache_prompt"] = False
        collect_summary = False
    elif op == "compact":
        prompt = _read_text_or_fallback(COMPACT_PATH, FALLBACK_COMPACT_PROMPT)
        data = compact_body(
            envelope.get("turns"),
            envelope.get("prior_summary", ""),
            prompt,
            max_tokens=envelope.get("max_tokens", 1536),
        )
        collect_summary = True
    else:
        raise ValueError("unknown op")
    request = urllib.request.Request(
        ORIGIN + "/v1/chat/completions",
        data=json.dumps(data).encode(),
        headers={"Content-Type": "application/json"},
    )
    with opener.open(request, timeout=120) as reply:
        consume(reply, emit, collect_summary=collect_summary,
                offer_invites=op == "chat" and envelope.get("life_invites") == 1)


def send(event):
    print(json.dumps(event), flush=True)


def watch_channel():
    # The desktop keeps stdin open for the whole request. On disconnect,
    # close the HTTP connection even if the model is still prefilling.
    os.read(0, 1)
    os._exit(0)


if __name__ == "__main__":
    try:
        line = sys.stdin.buffer.readline(STDIN_LIMIT + 1)
        if len(line) > STDIN_LIMIT:
            raise ValueError("oversized envelope")
        envelope = json.loads(line)
        if envelope.get("watch") is True:
            threading.Thread(target=watch_channel, daemon=True).start()
        relay(envelope, send)
    except BrokenPipeError:
        pass
    except HTTPError as exc:
        send({"error": "context" if exc.code in (400, 413) else "unavailable"})
    except (OSError, HTTPException, ValueError, IndexError, KeyError, AttributeError, TypeError):
        send({"error": "unavailable"})
