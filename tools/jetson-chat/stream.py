"""One JSON request via ssh + docker exec. No listening socket or disk history."""
import json
import os
import sys
import threading
import urllib.request
from http.client import HTTPException
from urllib.error import HTTPError


ORIGIN = "http://127.0.0.1:8080"
VERSION = 1


def request_body(messages, persona):
    if not isinstance(messages, list) or not messages or len(messages) > 61 or len(messages) % 2 == 0:
        raise ValueError("invalid dialogue")
    turns = [{"role": "system", "content": persona}]
    for i, item in enumerate(messages):
        role = "user" if i % 2 == 0 else "assistant"
        if not isinstance(item, dict) or item.get("role") != role:
            raise ValueError("invalid turn")
        content = item["text"]
        if not isinstance(content, str) or not content.strip() or len(content) > 4096:
            raise ValueError("invalid message")
        turns.append({"role": role, "content": content})
    return {"messages": turns, "stream": True, "max_tokens": 256,
            "temperature": 0.55, "top_p": 0.88, "cache_prompt": False}


def consume(lines, emit):
    sent = False
    finished = None
    for line in lines:
        if not line.startswith(b"data:"):
            continue
        data = line[5:].strip()
        if data == b"[DONE]":
            if sent and finished == "stop":
                emit({"done": True})
            elif finished == "length":
                emit({"error": "limit"})
            else:
                emit({"error": "incomplete"})
            return
        event = json.loads(data)
        choice = event["choices"][0]
        delta = choice.get("delta", {}).get("content")
        if isinstance(delta, str) and delta:
            emit({"delta": delta})
            sent |= bool(delta.strip())
        finished = choice.get("finish_reason") or finished
    raise ValueError("stream ended unexpectedly")


def relay(envelope, emit):
    if envelope.get("version") != VERSION:
        raise ValueError("bad protocol")
    opener = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    messages = envelope["messages"]
    if messages == []:
        with opener.open(ORIGIN + "/health", timeout=4) as health:
            if json.load(health).get("status") != "ok":
                raise ValueError("not ready")
        emit({"ready": VERSION})
        return
    with open("/opt/aqua/persona.txt", encoding="utf-8") as f:
        data = request_body(messages, f.read().strip())
    request = urllib.request.Request(ORIGIN + "/v1/chat/completions",
                                     data=json.dumps(data).encode(),
                                     headers={"Content-Type": "application/json"})
    with opener.open(request, timeout=45) as reply:
        consume(reply, emit)


def send(event):
    print(json.dumps(event), flush=True)


def watch_channel():
    # The desktop keeps stdin open for the whole request. On disconnect,
    # close the HTTP connection even if the model is still prefilling.
    os.read(0, 1)
    os._exit(0)


if __name__ == "__main__":
    try:
        envelope = json.loads(sys.stdin.buffer.readline(65536))
        if envelope.get("watch") is True:
            threading.Thread(target=watch_channel, daemon=True).start()
        relay(envelope, send)
    except BrokenPipeError:
        pass
    except HTTPError as exc:
        send({"error": "context" if exc.code in (400, 413) else "unavailable"})
    except (OSError, HTTPException, ValueError, IndexError, KeyError, AttributeError, TypeError):
        send({"error": "unavailable"})
