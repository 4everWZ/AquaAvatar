# Aqua Avatar

[English](README.md) · 简体中文 · [文档索引](docs/README.md) · [项目交接](docs/handoff.md)

Aqua有 Chibi 与 Mature 两种形态。她在同一宿主里延续自己的活动、精力和经历。独立桌宠与 [Tuber Studio](https://github.com/4everWZ/Tuber_Studio) 共用协议和引擎，各自管理身份、授权、会话与存档。

## 当前方向

让运动模型根据当前姿态、速度和目标直接驱动骨架。在[具身实验分支](docs/embodied-roadmap.md)并行推进双形态对稿、桌面移动和自主判断。保留 [Wave 5](docs/wave-5.md) 共读与就寝验收。

| 本地分支 | 用途 |
|---|---|
| `main` | 共享模块与测试。目前没有桌宠启动入口。 |
| `experiment/aqua-embodied-omni` | 双形态、Omni、神经运动与实验宿主。尚未完成桌面验收。 |
| `experiment/aqua-nano-motion` | 实时动作与共读。新宿主验收后再合入主干。 |
| `archive/aqua-fixed-motion-alpha15` | 旧版 Windows 宿主、播放器、工具和实测，保存在 `20f3123`。 |

## 共享模块

- [Agent 契约](packages/contracts/README.md)、[插件注册](packages/engine/plugins.mjs)和[运动接触校验](packages/engine/locomotion.mjs)不依赖具体角色或宿主。
- [Windows 生活与对话库](packages/companion/src/lib.rs)管理[自主生活](docs/autonomous-life.md)、按宠隔离的存档、邀请、情绪和 Jetson 文字适配。
- [文字服务](tools/jetson-chat/README.md)、[语音](tools/jetson/README.md)和[视觉试验](tools/jetson-vision/README.md)各自验证。
- Blender 建模、绑定和[逐图审查](tools/art-pipeline/figure-review.md)按[双形态规范](docs/pet-animation.md)执行。鲸尾按本机设定图重新复核。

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

`--manifest-only` 只校验公开清单。按[示例](tools/art-pipeline/references.local.example.json)在本机配置 `.local/references.json` 后，运行 `pnpm run p0` 核对四张原图。原画、模型源文件、权重、设备标识、凭据和运行原始记录留在本机。

## 大肥鱼的形象与署名

我们认为，仅凭“确立了角色的视觉基础”就要求所有相似作品沿用非商业或相同方式共享条款，缺乏依据。蓝色渐变长发、鲸鳍耳、深蓝白色女仆装等共同特征，本身不能证明使用了某一幅画。判断许可义务时，我们逐项核对实际使用的作品、来源、修改和许可，保留适用的署名与声明。

按美国版权局的说明，[角色的一般构想与具体表达有别](https://www.copyright.gov/comp3/chap900/ch900-visual-art.pdf#page=27)。具体造型的原创表达可能受保护。对于 [AI 辅助创作](https://www.copyright.gov/newsnet/2025/1060.html)，单靠提示词通常不足以确立对生成部分的人类作者身份。人类创作的表达、独创性的编排或修改可单独受到保护。
