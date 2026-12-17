<div align="center">

# Aqua Avatar

**轻量级 Tauri 2 + WebGL2 智能桌宠宿主与可嵌入 2.5D 角色引擎——双形态、插件优先、BYOA，搭配 Jetson 32K 边缘文字陪伴。**

[English](README.md) · 简体中文

[![Tauri 2](https://img.shields.io/badge/Tauri-2-FFC131?style=flat-square&logo=tauri&logoColor=000)](apps/desktop-v2/README.md)
[![Rust](https://img.shields.io/badge/Rust-Native_Host-000000?style=flat-square&logo=rust&logoColor=fff)](apps/desktop-v2/src-tauri/Cargo.toml)
[![React + TypeScript](https://img.shields.io/badge/React_%2B_TS-WebGL2-149ECA?style=flat-square&logo=react&logoColor=fff)](apps/desktop-v2/README.md)
[![Node 24](https://img.shields.io/badge/Node-24-339933?style=flat-square&logo=nodedotjs&logoColor=fff)](.node-version)
[![Jetson Orin Nano 32K](https://img.shields.io/badge/Jetson_Orin_Nano-32K_Context-76B900?style=flat-square&logo=nvidia&logoColor=fff)](tools/jetson-chat/README.md)

[文档索引](docs/README.md) · [当前项目交接](docs/handoff.md) · [2.0 方案与路线图](docs/aqua-avatar-2.0.md) · [Wave 3/4 实测基准](evaluations/results/aqua-v2-wave4-jetson-ctx.md)

</div>

---

**Aqua**（昵称「大肥鱼」，角色包 ID 为 `dafeiyu`）是基于共享 ESM 引擎的 Windows 桌面伙伴。独立桌宠与 [Tuber Studio](https://github.com/4everWZ/Tuber_Studio) 的内嵌槽位各自管理身份、凭据、记忆与对话记录。

## 当前主线 · Windows 2.0.0-alpha.15

Aqua 的两种形态共享生活状态，都能在用户放置的位置附近散步。散步期间聊天气泡留在原位。Chibi 采用 03 柔光烘焙，[一秒两步共 30 个姿势](tools/art-pipeline/walk-03.md)，捧书时能抬眼回答、回到书页，合书后放到小支架再去睡。Mature 现用双手交叠的透明站姿，双眼轻微追视。散步使用七张独立步态图，就寝时走到新位置再入睡。

本机包可用 `AquaAvatar.exe --character drop-demo` 启动[无尾示例角色](tools/art-pipeline/drop-demo.md)。两套形态的新动作都先在 Blender 里制作。可对照立绘复看 [Mature 回望](tools/art-pipeline/mature-detail-05.md)与 [Chibi 步态](tools/art-pipeline/chibi-detail-05.md)试片。[Mature 生成立绘](docs/archive/mature-illustration.md)保留作参考。可在[聊天气泡](apps/desktop-v2/README.md)接通临时语音，Windows 处理听写与播报，Jetson 负责文字回答。[当前交接](docs/handoff.md) · [明确要求](docs/requirements.md) · [执行计划](docs/wave-5.md) · [动画规范](docs/pet-animation.md) · [Windows 实测](evaluations/results/mainline.md)

## 当前能力

- **内存大幅低于 Electron 方案**：从 r5 Electron 宿主（1/2/4 宠可见内存 `571 / 851 / 1,314 MiB`；旧版源码已归档于 Git 提交 `481d0b1`）演进到 Wave 3/4 Tauri 2 + WebView2 宿主（`230.3–238.0 / 354.9–359.7 / 643.8–656.8 MiB`），单宠与双宠私有内存降低一半以上。
- **双形态共享运行包 `0.4.0`** 包含 22 个 ESM 模块。`q` 和 `mature` 可分别装载本地图集，缺包时回到对应形态的基础图层。工坊仍使用已部署的 `0.3.0`。
- **不打扰的桌面交互与悬浮工具栏**：像素 Alpha 点击穿透（`silhouette > 72` 自动忽略底部接触影）、`500 DIP` + 2 秒静止平滑回中追视、轻点/轻抚不抢焦点提示、悬停 `250 ms` 显隐工具栏（移出 `380 ms` 收起）、未锁定时左键分区拖拽、`Win+Alt+A` 全局呼出以及可懒加载切换的双态气泡窗（`compact` `310×154` 单句气泡 ↔ `expanded` `380×480` 对话/记忆/场景三标签面板）。
- **KV Cache 友好的 Jetson 32K 常驻聊天**：经系统 OpenSSH stdio 通道（`op: "probe" | "chat" | "compact"`）直连仅监听容器回环的 Jetson Orin Nano 8GB `LFM3-VL-2B` 服务（`32768` 上下文、`--cache-ram 256`）；以三层上下文架构替代臃肿 RP 提示词与黑名单词表——`Layer 0` 不可变 `96`-token 核心人设（`tools/jetson-chat/persona.txt`）、`Layer 1` 会话级场景技能（`tools/jetson-chat/scenes/*.txt`）及由正交确定性 `WorldState` / `AffectBuffer`（步长限制、`2s` 冷却、`0.05/min` 衰减与迟滞阈值，绝不暴露原始浮点）编译的尾部瞬态 `Layer 2` `<runtime_directive>`（发包后即从持久化历史剥离），配合 `85% -> 40%` 两轮原子压缩与按宠隔离持久化（`archive.jsonl` 召回与权威清空）。
- **Everything-Plugin 架构与严格隐私边界**：核心只依赖共享契约与插件注册表，单插件异常独立降级；四张设定图、`.blend` 原工程、运行图层、`.local/` 图集、权重与本机 `aqua-jetson.json` 全部保留在本地，不入公开仓库。

## 系统架构

```mermaid
flowchart LR
    subgraph Win["Windows 桌面宿主（apps/desktop-v2 · Tauri 2）"]
        Pet["桌宠主窗（WebGL2 Engine 0.4.0）<br/>悬浮工具栏 · 像素级点击穿透"]
        Bubble["懒加载双态气泡窗<br/>Compact 310×154 ↔ Expanded 380×480"]
        Rust["Rust 核心<br/>WorldState · chat_store · 托盘 · 追视"]
        Pet --> Rust
        Bubble --> Rust
    end

    Rust -- "OpenSSH stdio (v2)<br/>无公网端口 · 本机私钥" --> Jetson["Jetson Orin Nano 8GB<br/>llama-server LFM3-VL-2B（32K · cache-ram 256）"]

    subgraph Peer["平级独立宿主（Tuber_Studio）"]
        Studio["React 19 创作工坊 · 桌宠槽位<br/>0.3.0 ESM 运行时（reactive 模式）"]
    end

    Engine["共享 ESM 引擎（0.4.0）<br/>22 模块 · Everything-Plugin"] -. "export-runtime.mjs" .-> Win
    Engine -. "状态零跨端同步" .-> Peer
```

## 实测数据与对比

以下桌面端内存均在 `apps/desktop-v2` Release 顺序实测中采样（`--verify --pets 1/2/4`，私有提交内存 MiB）。详见 [Wave 3/4 实测报告](evaluations/results/aqua-v2-wave4-jetson-ctx.md) 与 [Q 版精灵包 P1 验收](evaluations/results/aqua-q-sprite-p1.md)。

| 宿主版本 / 指标 | 1 宠 | 2 宠 | 4 宠 | 证据记录 |
|---|---:|---:|---:|---|
| 旧版 r5（Electron）可见私有内存 | 571 MiB | 851 MiB | 1,314 MiB | [desktop-r5.md](evaluations/results/desktop-r5.md) |
| 2.0 Wave 2 可见私有内存 | 247.4–253.8 MiB | 379.6–380.8 MiB | 645.8–659.8 MiB | [aqua-q-sprite-p1.md](evaluations/results/aqua-q-sprite-p1.md) |
| **2.0 Wave 3/4 可见私有内存** | **230.3–238.0 MiB** | **354.9–359.7 MiB** | **643.8–656.8 MiB** | [aqua-v2-wave4-jetson-ctx.md](evaluations/results/aqua-v2-wave4-jetson-ctx.md) |
| 2.0 Wave 3/4 开单个气泡 / 隐藏末值 | 410.7 / 350.3 MiB | 529.6 / 479.9 MiB | 788.1 / 748.1 MiB | [aqua-v2-wave4-jetson-ctx.md](evaluations/results/aqua-v2-wave4-jetson-ctx.md) |

- **Q 版精灵包（仅本机）**：`full`（`512×512`，24 动作 / 218 帧 / 25 个 WebP 图集，最大单页 `2041×833`）总计 **`6.55 MiB`**；`lite`（`256×256`，6 核心动作 / 76 帧 / 7 个 WebP 图集，最大单页 `2024×202`）总计 **`0.89 MiB`**；前脸叠片合成 MAE `0.4428/255`。
- **Jetson Orin Nano 8GB（`32768` 上下文，`--cache-ram 256`）**：更新后实机 `available = 3438 MiB`（`MemUsage = 1.784 GiB`，`Swap: 392 MiB`），`persona_tokens = 96`（`L0` + 4 只读 `scenes/`），沿用 Wave 4 长上下文（2248 tok）`cached_tokens = 303` 与暗号 `742` 召回（`compact` `1.147s`、解码 `32–34 tok/s`），清理重构后复测 Release `--verify --pets 1`（`ok: true`，可见 `232.3–240.3 MiB`，开气泡 `437.2 MiB`，隐藏 `373.8 MiB`）与 `--verify-jetson --pets 2` 全项 `ok: true`。

## Aqua 生态仓库矩阵

| 仓库 | 定位 | 运行载体 |
|---|---|---|
| [**AquaAvatar**](https://github.com/4everWZ/AquaAvatar) | 可嵌入 WebGL 2.5D 角色引擎、Blender/WebP 美术管线、Tauri 2 Windows 多桌宠宿主与 Jetson 32K 文字服务 | Windows 11 + Jetson Orin Nano 8GB |
| [**Tuber_Studio**](https://github.com/4everWZ/Tuber_Studio) | 自部署 AI 创作搭档与 B 站直播工作台（四支柱元认知 Agent、自主运营、OBS 直播、Remotion 制片与内嵌 Aqua 桌宠） | Linux / Windows 工作站与浏览器 |
| [**omni-avatar-api**](https://github.com/4everWZ/omni-avatar-api) | 自部署多模态推理网关（双卡 `TP=2` Qwen4-35B-A3B 262K、纯 CPU 全双工语音视觉、Qwen3-TTS、faster-whisper 与 FLUX.2-klein + LoRA 生图） | 双 RTX 3090 Linux 工作站 |

## 快速开始与验证

依赖 Node.js 24（见 [`.node-version`](.node-version)）、`pnpm@10.28.1`、[uv](https://docs.astral.sh/uv/)；如需从源码编译桌面原生宿主，另需 Rust、MSVC 与 WebView2。导出固定版本 `0.4.0` 运行包需保留完整 Git 历史。

```powershell
# 安装 JS 依赖并运行美术管线测试 + 清单预检
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm p0 --manifest-only

# 运行全仓无素材自动化测试（引擎、插件、契约、desktop-v2 与 Jetson 工具）
node --test packages/engine/*.test.mjs plugins/body/*.test.mjs plugins/head/*.test.mjs plugins/behavior/*.test.mjs plugins/sprite-pet/*.test.mjs plugins/reading-portrait/*.test.mjs tools/distribution/*.test.mjs packages/contracts/*.test.mjs tools/jetson/*.test.mjs tools/jetson-vision/*.test.mjs apps/desktop-v2/tests/*.test.mjs apps/viewer/*.test.mjs

# 运行 Jetson 文字协议 v2 单元测试
uv run --project tools/art-pipeline --locked python -B -m unittest discover -s tools/jetson-chat -v

# 启动本机动作检视台（通过 AQUA_ASSET_DIR 指定已授权本地图层目录）
node apps/viewer/serve.mjs
```

桌面端编译与实机 `--verify` / `--verify-jetson` 说明见 [2.0 桌宠预览指南](apps/desktop-v2/README.md)，边缘端部署见 [Jetson 文字服务](tools/jetson-chat/README.md)。

## 自备素材（BYOA）与隐私约定

公开仓库只纳入源代码、锁文件、测试与脱敏实测报告。原画设定图、透明分件图层、`.blend` 源工程、本机 `.local/` 图集、模型权重、`aqua-jetson.json` 设备别名与原始运行日志全部留存本机，不随仓库分发。克隆后即可直接跑通全套无素材单测；界面渲染角色需自行提供获授权且匹配绑定契约的本地素材目录。

## 大肥鱼的形象与署名

我们认为，仅凭“确立了角色的视觉基础”就要求所有相似作品沿用非商业或相同方式共享条款，缺乏依据。蓝色渐变长发、鲸鳍耳、深蓝白色女仆装等共同特征，本身不能证明使用了某一幅画。判断许可义务时，我们逐项核对实际使用的作品、来源、修改和许可，保留适用的署名与声明。

按美国版权局的说明，[角色的一般构想与具体表达有别](https://www.copyright.gov/comp3/chap900/ch900-visual-art.pdf#page=27)。具体造型的原创表达可能受保护。对于 [AI 辅助创作](https://www.copyright.gov/newsnet/2025/1060.html)，单靠提示词通常不足以确立对生成部分的人类作者身份。人类创作的表达、独创性的编排或修改可单独受到保护。

## 文档导航

- [完整文档索引](docs/README.md) — 统一汇总使用指南、2.0 规范、实测记录与历史 r5 归档
- [当前项目交接](docs/handoff.md) — Wave 3/4 基线、Wave 5 接手步骤与历史实验
- [AquaAvatar 2.0 技术方案](docs/aqua-avatar-2.0.md) — 产品目标、`P0`–`P9` 阶段划分与资源约束
- [Wave 3/4 实测报告](evaluations/results/aqua-v2-wave4-jetson-ctx.md) — 最新视觉、交互、桌面内存与 Jetson 32K 实机指标
