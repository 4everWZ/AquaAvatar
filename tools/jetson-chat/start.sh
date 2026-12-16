#!/bin/sh
# Run from the versioned directory containing stream.py, persona.txt, compact.txt, and scenes/.
set -eu
: "${AQUA_VISION_IMAGE:?use the local llama.cpp image}"
: "${AQUA_VISION_MODEL:?use the approved absolute GGUF path}"
: "${AQUA_VISION_PROJECTOR:?use the matching projector}"
: "${AQUA_LLAMA_BIN:?use the compatible llama.cpp bin directory}"
AQUA_CTX_SIZE="${AQUA_CTX_SIZE:-32768}"
AQUA_BATCH_SIZE="${AQUA_BATCH_SIZE:-512}"
AQUA_UBATCH_SIZE="${AQUA_UBATCH_SIZE:-128}"
AQUA_CACHE_RAM="${AQUA_CACHE_RAM:-256}"
AQUA_KV_TYPE="${AQUA_KV_TYPE:-}"
AQUA_FLASH_ATTN="${AQUA_FLASH_ATTN:-}"
test -x "$AQUA_LLAMA_BIN/llama-server" || exit 2
test -f "$AQUA_VISION_MODEL" && test -f "$AQUA_VISION_PROJECTOR" || exit 2
test -s stream.py && test -s persona.txt && test -s compact.txt && test -d scenes || exit 2
set -- -m /model.gguf --mmproj /projector.gguf -ngl 99 --host 127.0.0.1 --port 8080 \
  --ctx-size "$AQUA_CTX_SIZE" -np 1 --threads 4 \
  --batch-size "$AQUA_BATCH_SIZE" --ubatch-size "$AQUA_UBATCH_SIZE" \
  --reasoning off --no-webui --offline --cache-ram "$AQUA_CACHE_RAM"
if [ -n "$AQUA_KV_TYPE" ]; then
  set -- "$@" --cache-type-k "$AQUA_KV_TYPE" --cache-type-v "$AQUA_KV_TYPE"
fi
if [ "$AQUA_FLASH_ATTN" = "on" ]; then
  set -- "$@" -fa on
fi
docker run --detach --pull=never --name aqua-companion --label app.aquaavatar.service=chat-v1 \
  --network=none --runtime=nvidia --log-driver=none \
  --mount "type=bind,src=$AQUA_LLAMA_BIN,dst=/aqua-bin,readonly" \
  --mount "type=bind,src=$AQUA_VISION_MODEL,dst=/model.gguf,readonly" \
  --mount "type=bind,src=$AQUA_VISION_PROJECTOR,dst=/projector.gguf,readonly" \
  --mount "type=bind,src=$PWD/stream.py,dst=/opt/aqua/stream.py,readonly" \
  --mount "type=bind,src=$PWD/persona.txt,dst=/opt/aqua/persona.txt,readonly" \
  --mount "type=bind,src=$PWD/compact.txt,dst=/opt/aqua/compact.txt,readonly" \
  --mount "type=bind,src=$PWD/scenes,dst=/opt/aqua/scenes,readonly" \
  --entrypoint sh "$AQUA_VISION_IMAGE" -c 'export LD_LIBRARY_PATH="/aqua-bin:$LD_LIBRARY_PATH"; exec /aqua-bin/llama-server "$@"' aqua "$@"
