# Aqua Avatar

[English](README.md) · 简体中文 · [文档索引](docs/README.md) · [项目交接](docs/handoff.md)

Aqua 有 Chibi 与 Mature 两种形态。她在同一宿主里延续自己的活动、精力和经历。独立桌宠与 [Tuber Studio](https://github.com/4everWZ/Tuber_Studio) 共用协议和引擎，各自管理身份、授权、会话与存档。

## 从这里开始

- [运行或打包 Windows 桌宠](apps/desktop-3d/README.md)。双形态模型保存在本机，使用 Jetson 推理还需要设备配置。
- [当前版本与待复验问题](docs/handoff.md) · [产品要求](docs/requirements.md) · [交付计划](docs/embodied-roadmap.md)

## 共享模块

- [Agent 契约](packages/contracts/README.md)、[插件注册](packages/engine/plugins.mjs)和[运动接触校验](packages/engine/locomotion.mjs)不依赖具体角色或宿主。
- [Windows 生活与对话库](packages/companion/src/lib.rs)管理[自主生活](docs/autonomous-life.md)、按宠隔离的存档、邀请、情绪和 Jetson 文字适配。
- [文字服务](tools/jetson-chat/README.md)、[语音](tools/jetson/README.md)和[视觉试验](tools/jetson-vision/README.md)各自验证。
- Blender 建模、绑定和[逐图审查](tools/art-pipeline/figure-review.md)按[双形态规范](docs/pet-animation.md)执行。

## 本地验证

使用 [Node 24](.node-version)、[pnpm 10.28.1](package.json)、uv 和 Windows Rust MSVC 工具链。首次构建需要填充项目本地缓存。已有缓存可用 `--offline`。

```powershell
pnpm install --frozen-lockfile --ignore-scripts
pnpm run p0 --manifest-only
pnpm test
node --test "packages/**/*.test.mjs" "plugins/**/*.test.mjs" "tools/jetson/*.test.mjs"
uv run --project tools/art-pipeline --locked python -B -m unittest discover -s tools/jetson-chat
$env:CARGO_HOME = Join-Path (Get-Location).Path 'packages/companion/.cargo-home'
cargo test --locked --manifest-path packages/companion/Cargo.toml
```

`--manifest-only` 只校验公开清单。用 `AQUA_ART_REFERENCE_DIR` 指定当前六图目录，或沿用已有私有定位，然后运行 `pnpm run p0` 核对六张原画。[原四图绑定](tools/art-pipeline/references.local.example.json)只用于显式旧版重放。原画、模型源文件、权重、设备标识、凭据和运行原始记录留在本机。
