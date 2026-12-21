# Aqua Avatar

English · [简体中文](README.zh-CN.md) · [Documentation](docs/README.md) · [Handoff](docs/handoff.md)

Aqua has two forms, Chibi and Mature. Both share the same daily life within one host. The desktop companion and [Tuber Studio](https://github.com/4everWZ/Tuber_Studio) share contracts and engine components while keeping identities, permissions, conversations and saved state separate.

## Current direction

A motion model will drive the skeleton directly from the current pose, velocity and target. The [embodied branch](docs/embodied-roadmap.md) integrates autonomous decisions, desktop movement and both rigs alongside [Wave 5](docs/wave-5.md) reading tests.

| Local branch | Scope |
|---|---|
| `main` | Shared modules and tests. There is currently no desktop launch target here. |
| `experiment/aqua-embodied-omni` | Dual forms, Omni, neural motion and experimental host. Desktop acceptance pending. |
| `experiment/aqua-nano-motion` | Real-time skeletal motion and shared reading. The new host must pass acceptance before merging. |
| `archive/aqua-fixed-motion-alpha15` | Windows alpha.15, fixed animation playback, tools and measurements at `20f3123`. |

## Shared modules

- [Agent contracts](packages/contracts/README.md), [plugin registry](packages/engine/plugins.mjs) and [contact checks](packages/engine/locomotion.mjs)
- [Windows companion library](packages/companion/src/lib.rs) for activities, per-pet storage, invitations, affect and chat
- [Jetson text](tools/jetson-chat/README.md), [voice](tools/jetson/README.md) and [vision trials](tools/jetson-vision/README.md)
- Blender modeling, rigging and [visual review](tools/art-pipeline/figure-review.md). Both tails need a fresh visual comparison with the local reference sheets.

## Local checks

Use [Node 24](.node-version), [pnpm 10.28.1](package.json), uv and the Windows Rust MSVC toolchain. Once the project caches are populated, Cargo and uv can run offline.

```powershell
pnpm install --frozen-lockfile --ignore-scripts
pnpm run p0 --manifest-only
pnpm test
node --test "packages/**/*.test.mjs" "plugins/**/*.test.mjs" "tools/jetson/*.test.mjs"
uv run --project tools/art-pipeline --locked python -B -m unittest discover -s tools/jetson-chat
$env:CARGO_HOME = Join-Path (Get-Location).Path 'packages/companion/.cargo-home'
cargo test --locked --manifest-path packages/companion/Cargo.toml
```

The manifest check only validates public metadata. Configure `.local/references.json` from the [example](tools/art-pipeline/references.local.example.json) and run `pnpm run p0` to verify the four source images. Keep artwork, source models, weights, device identifiers, credentials and raw logs local.

## Aqua artwork and attribution

We consider it unjustified to impose noncommercial or share-alike terms on every similar work solely because someone claims to have established a character’s visual identity. Shared features such as blue ombré hair, fin-shaped ears and a navy-and-white maid dress do not establish use of a specific work. We check each asset and dependency against its source, modifications and terms, and retain the applicable credits and notices.

The U.S. Copyright Office [distinguishes a character concept from its original visual expression](https://www.copyright.gov/comp3/chap900/ch900-visual-art.pdf#page=27). For [AI-assisted work](https://www.copyright.gov/newsnet/2025/1060.html), prompting alone generally does not establish human authorship of generated material. Human-authored expression, creative arrangements and modifications can qualify for protection.
