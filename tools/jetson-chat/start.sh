#!/bin/sh
# Run from the versioned directory containing stream.py and persona.txt.
set -eu
: "${AQUA_VISION_IMAGE:?use the local llama.cpp image}"
: "${AQUA_VISION_MODEL:?use the approved absolute GGUF path}"
: "${AQUA_VISION_PROJECTOR:?use the matching projector}"
: "${AQUA_LLAMA_BIN:?use the compatible llama.cpp bin directory}"
test -x "$AQUA_LLAMA_BIN/llama-server" || exit 2
test -f "$AQUA_VISION_MODEL" && test -f "$AQUA_VISION_PROJECTOR" || exit 2
test -s stream.py && test -s persona.txt || exit 2
docker run --detach --pull=never --name aqua-companion --label app.aquaavatar.service=chat-v1 \
  --network=none --runtime=nvidia --log-driver=none \
  --mount "type=bind,src=$AQUA_LLAMA_BIN,dst=/aqua-bin,readonly" \
  --mount "type=bind,src=$AQUA_VISION_MODEL,dst=/model.gguf,readonly" \
  --mount "type=bind,src=$AQUA_VISION_PROJECTOR,dst=/projector.gguf,readonly" \
  --mount "type=bind,src=$PWD/stream.py,dst=/opt/aqua/stream.py,readonly" \
  --mount "type=bind,src=$PWD/persona.txt,dst=/opt/aqua/persona.txt,readonly" \
  --entrypoint sh "$AQUA_VISION_IMAGE" -c 'export LD_LIBRARY_PATH="/aqua-bin:$LD_LIBRARY_PATH"; exec /aqua-bin/llama-server "$@"' aqua \
  -m /model.gguf --mmproj /projector.gguf -ngl 99 --host 127.0.0.1 --port 8080 \
  --ctx-size 4096 -np 1 --threads 4 --batch-size 256 --ubatch-size 64 \
  --reasoning off --no-webui --offline --cache-ram 0
