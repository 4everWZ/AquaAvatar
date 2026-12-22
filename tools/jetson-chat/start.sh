#!/bin/sh
# Foreground pilot or existing network-isolated Jetson service. No network pulls.
set -eu
: "${AQUA_VISION_MODEL:?use the approved absolute GGUF path}"
: "${AQUA_VISION_PROJECTOR:?use the matching projector}"
: "${AQUA_LLAMA_BIN:?use the compatible llama.cpp bin directory}"
AQUA_SERVER_MODE="${AQUA_SERVER_MODE:-container}"
case "$AQUA_SERVER_MODE" in foreground|container) ;; *) echo 'invalid server mode' >&2; exit 2;; esac
AQUA_LLAMA_PORT="${AQUA_LLAMA_PORT:-8080}"
case "$AQUA_LLAMA_PORT" in ''|*[!0-9]*) exit 2;; esac
test "$AQUA_LLAMA_PORT" -gt 0 && test "$AQUA_LLAMA_PORT" -le 65535 || exit 2
case "${AQUA_VISION_MODEL##*/}" in
  LFM3-Omni-2B-*.gguf)
    case "${AQUA_VISION_PROJECTOR##*/}" in mmproj-LFM3-Omni-2B-*.gguf) ;; *) echo 'LFM3-Omni needs its own audio+vision projector' >&2; exit 2;; esac
    AQUA_CHAT_PROFILE=lfm3-omni-2b ;;
  *) AQUA_CHAT_PROFILE=legacy ;;
esac
AQUA_CTX_SIZE="${AQUA_CTX_SIZE:-32768}"
AQUA_BATCH_SIZE="${AQUA_BATCH_SIZE:-512}"
AQUA_UBATCH_SIZE="${AQUA_UBATCH_SIZE:-128}"
AQUA_CACHE_RAM="${AQUA_CACHE_RAM:-256}"
AQUA_KV_TYPE="${AQUA_KV_TYPE:-}"
AQUA_FLASH_ATTN="${AQUA_FLASH_ATTN:-}"
test -x "$AQUA_LLAMA_BIN/llama-server" || exit 2
test -f "$AQUA_VISION_MODEL" && test -f "$AQUA_VISION_PROJECTOR" || exit 2
if [ "$AQUA_SERVER_MODE" = foreground ]; then
  model="$AQUA_VISION_MODEL"; projector="$AQUA_VISION_PROJECTOR"
else
  : "${AQUA_VISION_IMAGE:?use the existing local llama.cpp image}"
  case "${AQUA_CONTAINER:-aqua-companion}" in aqua-companion|aqua-companion-omni-pilot) ;; *) exit 2;; esac
  test -s stream.py && test -s persona.txt && test -s compact.txt && test -d scenes || exit 2
  model=/model.gguf; projector=/projector.gguf
fi
set -- -m "$model" --mmproj "$projector" -ngl 99 --host 127.0.0.1 --port "$AQUA_LLAMA_PORT" \
  --ctx-size "$AQUA_CTX_SIZE" -np 1 --threads 4 \
  --batch-size "$AQUA_BATCH_SIZE" --ubatch-size "$AQUA_UBATCH_SIZE" \
  --reasoning off --no-webui --offline --cache-ram "$AQUA_CACHE_RAM"
if [ -n "$AQUA_KV_TYPE" ]; then
  set -- "$@" --cache-type-k "$AQUA_KV_TYPE" --cache-type-v "$AQUA_KV_TYPE"
fi
if [ "$AQUA_FLASH_ATTN" = "on" ]; then
  set -- "$@" -fa on
fi
if [ "$AQUA_CHAT_PROFILE" = lfm3-omni-2b ]; then
  set -- "$@" --alias aqua-lfm3-omni-2b --temp 0
fi
if [ "$AQUA_SERVER_MODE" = foreground ]; then
  export LD_LIBRARY_PATH="$AQUA_LLAMA_BIN:${LD_LIBRARY_PATH:-}"
  exec "$AQUA_LLAMA_BIN/llama-server" "$@"
fi
docker run --detach --pull=never --name "${AQUA_CONTAINER:-aqua-companion}" --label app.aquaavatar.service=chat-v1 \
  --env "AQUA_CHAT_PROFILE=$AQUA_CHAT_PROFILE" --env "AQUA_LLAMA_PORT=$AQUA_LLAMA_PORT" \
  --network=none --runtime=nvidia --log-driver=none \
  --mount "type=bind,src=$AQUA_LLAMA_BIN,dst=/aqua-bin,readonly" \
  --mount "type=bind,src=$AQUA_VISION_MODEL,dst=/model.gguf,readonly" \
  --mount "type=bind,src=$AQUA_VISION_PROJECTOR,dst=/projector.gguf,readonly" \
  --mount "type=bind,src=$PWD/stream.py,dst=/opt/aqua/stream.py,readonly" \
  --mount "type=bind,src=$PWD/persona.txt,dst=/opt/aqua/persona.txt,readonly" \
  --mount "type=bind,src=$PWD/compact.txt,dst=/opt/aqua/compact.txt,readonly" \
  --mount "type=bind,src=$PWD/scenes,dst=/opt/aqua/scenes,readonly" \
  --entrypoint sh "$AQUA_VISION_IMAGE" -c 'export LD_LIBRARY_PATH="/aqua-bin:$LD_LIBRARY_PATH"; exec /aqua-bin/llama-server "$@"' aqua "$@"
