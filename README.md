<div align="center">

# Aqua Avatar

**Lightweight Tauri 2 + WebGL2 desktop companion & embeddable 2.5D avatar engine — dual-form, plugin-first, BYOA, with 32K Jetson edge chat.**

English · [简体中文](README.zh-CN.md)

[![Tauri 2](https://img.shields.io/badge/Tauri-2-FFC131?style=flat-square&logo=tauri&logoColor=000)](apps/desktop-v2/README.md)
[![Rust](https://img.shields.io/badge/Rust-Native_Host-000000?style=flat-square&logo=rust&logoColor=fff)](apps/desktop-v2/src-tauri/Cargo.toml)
[![React + TypeScript](https://img.shields.io/badge/React_%2B_TS-WebGL2-149ECA?style=flat-square&logo=react&logoColor=fff)](apps/desktop-v2/README.md)
[![Node 24](https://img.shields.io/badge/Node-24-339933?style=flat-square&logo=nodedotjs&logoColor=fff)](.node-version)
[![Jetson Orin Nano 32K](https://img.shields.io/badge/Jetson_Orin_Nano-32K_Context-76B900?style=flat-square&logo=nvidia&logoColor=fff)](tools/jetson-chat/README.md)

[Docs Index](docs/README.md) · [Current Handoff](docs/handoff.md) · [2.0 Roadmap](docs/aqua-avatar-2.0.md) · [Wave 3/4 Benchmarks](evaluations/results/aqua-v2-wave4-jetson-ctx.md)

</div>

---

**Aqua** (大肥鱼, pack ID `dafeiyu`) is a Windows desktop companion built on a portable ESM engine. The desktop app and [Tuber Studio](https://github.com/4everWZ/Tuber_Studio) keep independent identities, credentials, memory and conversation history.

## Windows 2.0.0-alpha.15

Both forms of Aqua share their routine and can walk near the user’s chosen spot. Open chat stays in place during a walk. The [Chibi gait](tools/art-pipeline/walk-03.md) has 30 baked poses per second. The selected Chibi 03 bake supports looking up during a conversation, returning to the page and placing the book on a small click-through stand before walking to bed. Mature uses a hands-folded portrait, subtle eye tracking, seven walking poses and a sleeping pose.

Run `AquaAvatar.exe --character drop-demo` to try the [standalone sprite pack](tools/art-pipeline/drop-demo.md). New animation studies use Blender for both forms. The [visual review](tools/art-pipeline/figure-review.md) tracks outstanding issues in studies 07 and 08. The [07 Blender study](tools/art-pipeline/tail-06.md) compares tail volume, ground contact and follow-through in the [Mature turn](tools/art-pipeline/mature-06-review.md) and [Chibi gait](tools/art-pipeline/chibi-06-review.md). A separate offline study lets you push the Mature flukes and vary floor friction. Both characters remain offline previews. The [illustration workflow](docs/archive/mature-illustration.md) is archived. Start a temporary [voice call](apps/desktop-v2/README.md) from the chat bubble. Windows speech drives Chibi’s mouth during playback. Jetson supplies text responses.

[Handoff](docs/handoff.md) · [Requirements](docs/requirements.md) · [Wave 5 plan](docs/wave-5.md) · [Pet animation](docs/pet-animation.md) · [Windows verification](evaluations/results/mainline.md)

## Current features

- **Significantly Lighter Than Electron**: Moving from the r5 Electron host (`571 / 851 / 1,314 MiB` for `1 / 2 / 4` visible pets; r5 source now archived in Git history `481d0b1`) to the Wave 3/4 Tauri 2 + WebView2 host (`230.3–238.0 / 354.9–359.7 / 643.8–656.8 MiB`) cuts single- and dual-pet private memory by more than half while preserving crisp transparent windows.
- **Dual-form ESM runtime (`0.4.0`)** supports optional, independently validated sprite packs for both forms with a layered fallback. The portable export contains 22 modules. Tuber Studio remains on its previously deployed version.
- **Layered Desktop UX (Non-Intrusive by Default)**: Pixel-alpha click-through (`silhouette > 72` ignores ground contact shadow), `500 DIP` + 2s-idle recenter gaze, non-focus-stealing tap/stroke toasts, a debounced in-pet hover toolbar (`250 ms` show / `380 ms` hide), unlocked zone-aware left-drag, `Win+Alt+A` hotkey, and a lazy dual-mode `bubble-{id}` window (`compact` `310×154` ↔ `expanded` `380×480` with Chat / Memory / Scene tabs).
- **KV-Cache-Friendly 32K Jetson Edge Chat**: Talks over OS OpenSSH stdio (`op: "probe" | "chat" | "compact"`) to a loopback-only `LFM3-VL-2B` server on Jetson Orin Nano 8GB (`32768` context, `--cache-ram 256`). Replaces bulky roleplay walls and blacklists with a 3-layer prompt architecture: an immutable `96`-token Layer 0 core prefix (`tools/jetson-chat/persona.txt`), a session-cached Layer 1 scene skill (`tools/jetson-chat/scenes/*.txt`), and an ephemeral Layer 2 `<runtime_directive>` computed by a deterministic orthogonal `WorldState` / `AffectBuffer` (step caps, `2s` cooldown, `0.05/min` decay, hysteresis; never exposing raw floats) and stripped from stored history, plus `85% -> 40%` two-pass epoch compaction and per-pet isolated `archive.jsonl` recall.
- **Everything-Plugin + Strict Isolation**: Core depends only on contracts, registries, and adapters (`packages/contracts/`, `plugins/behavior/`, `plugins/body/`, `plugins/head/`, `plugins/sprite-pet/`). Single-plugin failures degrade cleanly, and private assets stay cleanly outside Git.

## Architecture

```mermaid
flowchart LR
    subgraph Win["Windows Desktop Host (apps/desktop-v2 · Tauri 2)"]
        Pet["Pet Window (WebGL2 Engine 0.4.0)<br/>Hover Toolbar · Pixel Click-Through"]
        Bubble["Lazy Dual-Mode Bubble<br/>Compact 310×154 ↔ Expanded 380×480"]
        Rust["Rust Core<br/>WorldState · chat_store · tray · follow"]
        Pet --> Rust
        Bubble --> Rust
    end

    Rust -- "OpenSSH stdio (v2)<br/>no HTTP ports · local config" --> Jetson["Jetson Orin Nano 8GB<br/>llama-server LFM3-VL-2B (32K · cache-ram 256)"]

    subgraph Peer["Independent Peer Host (Tuber_Studio)"]
        Studio["React 19 Workbench · Pets Slot<br/>0.3.0 ESM Runtime (reactive mode)"]
    end

    Engine["Shared ESM Engine (0.4.0)<br/>22 modules · Everything-Plugin"] -. "export-runtime.mjs" .-> Win
    Engine -. "no cross-end sync" .-> Peer
```

## Measured Benchmarks

All desktop memory measurements use `apps/desktop-v2` Release sequential runs (`--verify --pets 1/2/4`, private commit MiB). See [Wave 3/4 Benchmarks](evaluations/results/aqua-v2-wave4-jetson-ctx.md) and [Q Sprite Pack P1](evaluations/results/aqua-q-sprite-p1.md).

| Host / Metric | 1 Pet | 2 Pets | 4 Pets | Source |
|---|---:|---:|---:|---|
| Legacy r5 (Electron) visible private RAM | 571 MiB | 851 MiB | 1,314 MiB | [desktop-r5.md](evaluations/results/desktop-r5.md) |
| v2.0 Wave 2 visible private RAM | 247.4–253.8 MiB | 379.6–380.8 MiB | 645.8–659.8 MiB | [aqua-q-sprite-p1.md](evaluations/results/aqua-q-sprite-p1.md) |
| **v2.0 Wave 3/4 visible private RAM** | **230.3–238.0 MiB** | **354.9–359.7 MiB** | **643.8–656.8 MiB** | [aqua-v2-wave4-jetson-ctx.md](evaluations/results/aqua-v2-wave4-jetson-ctx.md) |
| v2.0 Wave 3/4 with bubble open / hidden | 410.7 / 350.3 MiB | 529.6 / 479.9 MiB | 788.1 / 748.1 MiB | [aqua-v2-wave4-jetson-ctx.md](evaluations/results/aqua-v2-wave4-jetson-ctx.md) |

- **Q-Version Local Sprite Pack**: `full` (`512×512`, 24 clips / 218 frames / 25 WebP atlases, max `2041×833`) = **`6.55 MiB`**; `lite` (`256×256`, 6 core clips / 76 frames / 7 WebP atlases, max `2024×202`) = **`0.89 MiB`**; face overlay composite MAE = `0.4428/255`.
- **Jetson Orin Nano 8GB (`32768` ctx, `--cache-ram 256`)**: Post-cleanup live metrics `available = 3438 MiB` (`MemUsage = 1.784 GiB`, `Swap: 392 MiB`), `persona_tokens = 96` (`L0` + 4 read-only `scenes/`), Wave 4 long-prompt `cached_tokens = 303` (`742` needle passed, `compact` `1.147s`, `32–34 tok/s`), post-cleanup `--verify --pets 1` (`ok: true`, visible `232.3–240.3 MiB`, bubble `437.2 MiB`, hidden `373.8 MiB`) and `--verify-jetson --pets 2` (`ok: true`).

## The Aqua Ecosystem

| Repository | Role | Target Hardware |
|---|---|---|
| [**AquaAvatar**](https://github.com/4everWZ/AquaAvatar) | Embeddable WebGL 2.5D avatar engine, Blender/WebP art pipeline, Tauri 2 Windows multi-pet host, and Jetson 32K edge chat | Windows 11 + Jetson Orin Nano 8GB |
| [**Tuber_Studio**](https://github.com/4everWZ/Tuber_Studio) | Self-hosted AI creative partner & VTuber workbench (metacognitive agent, community ops, OBS live stage, Remotion video, embedded Aqua Pets) | Linux / Windows workstation & browser |
| [**omni-avatar-api**](https://github.com/4everWZ/omni-avatar-api) | Self-hosted multimodal inference gateway (`TP=2` Qwen4-35B-A3B 262K, CPU full-duplex voice/vision, Qwen3-TTS, faster-whisper, FLUX.2-klein + LoRA) | Dual RTX 3090 Linux workstation |

## Quick Start & Verification

Requirements: Node.js 24 ([`.node-version`](.node-version)), `pnpm@10.28.1`, [uv](https://docs.astral.sh/uv/), and (for the native desktop host) Rust + MSVC + WebView2. Clone with full history if exporting the pinned `0.4.0` runtime.

```powershell
# Install JS deps & run art-pipeline tests + manifest-only P0 preflight
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm p0 --manifest-only

# Run the full asset-free Node test suite (engine, plugins, contracts, desktop-v2, jetson)
node --test packages/engine/*.test.mjs plugins/body/*.test.mjs plugins/head/*.test.mjs plugins/behavior/*.test.mjs plugins/sprite-pet/*.test.mjs plugins/reading-portrait/*.test.mjs tools/distribution/*.test.mjs packages/contracts/*.test.mjs tools/jetson/*.test.mjs tools/jetson-vision/*.test.mjs apps/desktop-v2/tests/*.test.mjs apps/viewer/*.test.mjs

# Run Jetson chat protocol v2 tests
uv run --project tools/art-pipeline --locked python -B -m unittest discover -s tools/jetson-chat -v

# Start the local motion viewer (provide authorized rig assets via AQUA_ASSET_DIR)
node apps/viewer/serve.mjs
```

See [Desktop 2.0 Guide](apps/desktop-v2/README.md) for building the Tauri 2 host (`--verify` / `--verify-jetson`) and [Jetson Chat Guide](tools/jetson-chat/README.md) for edge deployment.

## Bring Your Own Artwork (BYOA) & Privacy

All original character sheets, layered `.png` exports, `.blend` project files, `.local/` sprite atlases, GGUF model weights, SSH host aliases (`aqua-jetson.json`), and unsanitized runtime logs stay strictly on your local machine — the public repository contains source code, lockfiles, tests, and sanitized evaluation reports only. Cloning runs all asset-free automated suites out of the box; rendering characters requires supplying your own authorized, rig-compatible assets.

## Aqua artwork and attribution

We consider it unjustified to impose noncommercial or share-alike terms on every similar work solely because someone claims to have established a character’s visual identity. Shared features such as blue ombré hair, fin-shaped ears and a navy-and-white maid dress do not establish use of a specific work. We check each asset and dependency against its source, modifications and terms, and retain the applicable credits and notices.

The U.S. Copyright Office [distinguishes a character concept from its original visual expression](https://www.copyright.gov/comp3/chap900/ch900-visual-art.pdf#page=27). For [AI-assisted work](https://www.copyright.gov/newsnet/2025/1060.html), prompting alone generally does not establish human authorship of generated material. Human-authored expression, creative arrangements and modifications can qualify for protection.

## Documentation

- [Documentation Index](docs/README.md) — Complete Chinese navigation across guides, specs, evaluations, and legacy r5 notes
- [Current Handoff](docs/handoff.md) — Wave 3/4 baseline, next steps for Wave 5 and earlier experiments
- [AquaAvatar 2.0 Plan & Roadmap](docs/aqua-avatar-2.0.md) — Product goals, `P0`–`P9` milestones, and resource targets
- [Evaluations (`evaluations/results/`)](evaluations/results/aqua-v2-wave4-jetson-ctx.md) — Wave 3/4, Q-sprite P1, `alpha.4`, and P0–P2 measurements
