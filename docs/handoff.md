# Aqua Avatar 当前项目交接

> 2026-12-17 交接。当前桌宠为 `2.0.0-alpha.10`，可导出 `0.4.0` 共享运行包，工坊仍保持已部署版本。先读[双形态散步与就寝实测](../evaluations/results/mature-stroll.md)和[实施计划](wave-5.md)。下文 2026-12-16 的基线保留用于对照。

## 下一步 · 两路并行

| 工作 | 先做什么 | 接手时需要留意 |
|---|---|---|
| 美术与动画 | 按[动画制作规范](pet-animation.md)复查支撑脚、尾叶拖行和床沿遮挡，继续完善房间内的镜头衔接 | Windows 双形态已跑通菜单散步与就寝。Mature 运行包用 18 张透明差分，完整房间仅在阅读时可选。[V2 的 34 张整图](../evaluations/results/mature-bedtime-v2.md)独立审阅 |
| AI 与生活系统 | 按[自主生活系统设计](autonomous-life.md)接入 Jetson 的可选意愿，观察日常使用中散步的触发节奏 | 本地调度、有限离线恢复和状态注入已接入。自主散步用 Rust 合成时钟验证。Jetson v2 仍只有文字，禁止解析聊天正文执行动作 |

两路共用[睡前分镜](../packages/contracts/bedtime.json)。5C 通过《Aqua 的睡前时光》后再扩大出图。保留 P4–P9 和下列未完成项目，进度按实测更新。

## 当前运行基线（`2026-12-16` · Wave 3A–3C 与 Wave 4 交付）

| 组件 / 宿主 | 当前接手状态 |
|---|---|
| **主仓 `AquaAvatar`（`main`）** | 已合入 Wave 3A–3C、Wave 4 与三层桌宠人设重构里程碑提交（`caaf973`、`6fbdbca`、`512aaa2`、`2c54b76`、`aa82f09`、`59110a6`、`92f43e8`、`7827f43`、`783d2c3`），已移除旧版 r5 Electron 宿主（`apps/desktop/`、`tools/performance/`）。共享引擎运行包升级至 `0.3.0`（22 个 `.mjs` 模块 + `version.json`，源提交固定为 `6fbdbcae74cec34a4bd71ea2447b2c27f4314222`），包含 `quiet`/`lively`/`reactive` 行为模式、`*_in`/`*_out` 过渡动作、加宽 `YAW_DEADBAND = 0.34` 与流式 `speaking` 口型节奏。[运行包导出](../tools/distribution/README.md) |
| **Windows 桌宠宿主（`apps/desktop-v2`）** | Tauri 2 + WebView2 + React/TS 预览宿主已集成内嵌悬停工具栏（`250 ms` 渐显、`380 ms` 延迟收起，`hoverBridge` + `onFrame` 静态缓存 `lastBodyRects` 合并 `pet_region`）、非抢焦点轻交互吐司、双态气泡 `bubble-{id}`（`compact` `340×176` ↔ `expanded` `380×480` 三标签：`对话` / `记忆` / `场景`）、未锁定时分区左键拖拽 + 锁定开关、`500 DIP` / 2s 回中追视、`Win+Alt+A` 全局快捷键，以及轻量三层上下文与正交状态机（`Layer 0` 固定人格 + `Layer 1` 场景技能 `scenes/*.txt` + `Layer 2` 仅拼在待发 `user` 消息前并从持久化历史剥离的 `<runtime_directive>`；`AffectBuffer` 带步长限制、`2 s` 冷却、`0.05/min` 衰减与迟滞门槛，绝不暴露原始浮点），按 `pet-{id}` 隔离 `chat_store` 与 `archive.jsonl`。[Wave 3/4 实测](../evaluations/results/aqua-v2-wave4-jetson-ctx.md) 基准为 `--verify --pets 1/2/4` 可见 `230.3–238.0 / 354.9–359.7 / 643.8–656.8 MiB`（开气泡 `410.7 / 529.6 / 788.1 MiB`，隐藏 `350.3 / 479.9 / 748.1 MiB`）；r5 清理与三层重构后复测 Release `--verify --pets 1` 全项 `ok: true`（`ready_ms = 1414`、`bubble_ready_ms = 667`、可见 `232.3–240.3 MiB`、开气泡 `437.2 MiB`、隐藏 `373.8 MiB`）。 |
| **Jetson Orin Nano 8GB（`aqua-companion`）** | 板上独立版本目录 `wave4/` 运行 `LFM3-VL-2B-Q4_K_M.gguf` + `mmproj-LFM3-VL-2B-F16.gguf`，启用协议 `v2`（[jetson-chat](../tools/jetson-chat/README.md)）、独立轻傲娇短固定前缀 `persona.txt`（无黑名单词表与防御八股，probe 估算 `96` tokens）、只读挂载 `/opt/aqua/scenes`（`chat` / `late_night` / `quiet_work` / `rest` 四个 `< 120 B` 场景文件）、`AQUA_CTX_SIZE=32768` 与 `--cache-ram 256`；原 `alpha4/`、`wave4-prev/` 与 `.local/jetson/`（含 `aqua-companion-before-wave4b.json`）完整保留供回退。更新后整机 `available = 3438 MiB`（`Swap: 392 MiB`），容器 `MemUsage = 1.784 GiB`；短探针（206 tok）`cached_tokens = 0`，沿用 Wave 4 长上下文（2248 tok）`cached_tokens = 303` 与 `32–34 tok/s` 解码实测；更新后 `--verify-jetson --pets 2` 复测 `ok: true`（`ready_ms = 1863`、`bubble_ready_ms = 651`、`probe_ms = 597`、`first_visible_ms = 934`、`answer_ms = 1039`）。 |
| **Q 版精灵包（仅本机 `.local/`）** | 消除静态 `bangs.png` 重影并使用 `ShaderNodeHoldout` + `_bangs_mask`，前脸合成 MAE `0.4428/255`；`full`（`512×512`，24 动作 / 218 帧 / 25 WebP，最大单页 `2041×833`）合计 `6.55 MiB`；`lite`（`256×256`，6 核心动作 / 76 帧 / 7 WebP，最大单页 `2024×202`）合计 `0.89 MiB`。所有原画、`.blend` 与 WebP 图集均留存本机，不入公开仓库。[Q 版 P1 验收](../evaluations/results/aqua-q-sprite-p1.md) |
| **平级宿主 `Tuber_Studio`** | 工坊前端 `frontend/public/aqua/` 已同步共享运行包 `0.3.0`（`behaviorMode: "reactive"`），桌面与工坊继续保持严格独立的配置、记忆、身份与运行状态，零跨端同步。 |

权威入口：[AquaAvatar 2.0 完整技术方案与实施计划](aqua-avatar-2.0.md) · [Wave 3/4 实测](../evaluations/results/aqua-v2-wave4-jetson-ctx.md) · [Q 版精灵包 P1 验收](../evaluations/results/aqua-q-sprite-p1.md)

## 既有未完成项与 P4–P9 交付目标

1. **桌面宿主物理验收与内存差距**：跨显示器原生拖移、长稳功耗、实体点击穿透、真实锁屏/睡眠恢复与有效 DPI 仍待实机验收；Release 可见私有内存（`230.3–238.0 / 354.9–359.7 / 643.8–656.8 MiB`）已优于 Wave 2 与 r5 Electron，但仍高于 `200 / 300 / 500 MiB` 长远目标。
2. **原生双工语音、小模型随机采样与主动陪伴（P0-C / P3 / P5）**：当前 Jetson 容器提供 `32K` 文字/VLM 对话与 `85% -> 40%` 异步摘要压缩；`LFM3-VL-2B` 在 `temperature=0.55`、非 CoT 模式下偶发轻微算术采样方差（例如 `--verify-jetson` 首轮对 `17+25` 采样出 `"47"` 导致失败、第二轮稳定返回 `"42"` 通过）。原生全双工音频、Aqua 专属音色实播打断（P0-C 联合实机证据）及基于工作状态的定时主动问候策略待后续接入。
3. **视觉感知、扩展适配器与交付（P4–P9）**：Chrome/Edge 扩展、受控屏幕视觉理解、多 Agent（Codex / Claude / Tuber Studio）只读发现与可安装交付包按 [2.0 路线图](aqua-avatar-2.0.md) 推进。
4. **公开仓库卫生事项**：公开分发前补齐根目录 `LICENSE` 文件；仅在作者明确授权后补充公开演示素材；历史未推送提交 `fa6181b` 中 `q_repair_and_npr.py` 的本地路径常量已在 `caaf973` 正向改用 `Path(__file__).resolve().parents[3]` 清理（为保持 `0ca52ea` 与 `6fbdbca` 在双仓运行包 `version.json` 中的 `sourceRevision` 锚点一致，未改写历史）。

---

## Mature 历史实验与失败原因

- **P1 静态拆层实测（[p1-layers.md](../evaluations/results/p1-layers.md)）**：`gemini-nano-banana-3` 将锁定成女母版拆分为 6 张 `1664×2496` RGBA PNG（轮廓 IoU `95.8257%`，MAE `4.695/255`，眼白连续完整），但存在关键结构粘连——眼睑/睫线并入脸底、长侧发/呆毛/头饰并入前发、尾根与尾叶未分件；同时 **5 次原生 SVG 请求均未返回媒体**（1 次 HTTP 503、4 次 300s 超时）。
- **七视图与 Cubism 胸像实验（本地分支 `archive/mature-seven-views` `b8d5ca2`、`archive/mature-front-rig` `cd21016`、`archive/mature-live2d` `afbf994`）**：已尝试从成女设定图生成 `views`/`mid`/`profile` 7 张配准母版并经 PSD2Live 转制 `AquaFlow` 胸像，暴露出连续转头插值的结构性瓶颈——大角度下远侧眼、刘海与肩线重影，深侧面耳后编发缺失、呆毛朝向与原画不一致，以及后脑轮廓与发束体积衔接未通过验收。

早期方案曾比较离散姿态、短视频循环、Cubism 与 3D 重建。当前选用离散差分和局部微动，转身另画独立角度。既往姿态数量和纹理预算只用于试制估算。旧方案对比与计算记录可查本仓库 `0081998` 的 `docs/handoff.md`。

---

## 后续探索 · 具身元认知与 OC 立绘视觉锚点

此项仍待评估。Wave 5 的活动决策可使用本地状态，接入视觉锚点不作为首轮联合验收的前提。

### `Tuber_Studio` 中的现有设计对照
- **四支柱情境元认知（`Tuber_Studio/src/tuber_studio/persona/self_model.py`）**：通过 `MetacognitiveProfile` 与 `SITUATION_EVIDENCE_BOUNDARIES` 区分「自己 / 对话者 / 运营账号 / 公共作品」，并显式约定具身边界——「不编造当前穿着、形态或外貌细节；聊到穿搭、形态或长相时，以当前形象快照或工具实报为准，没查到就直说，不靠猜测凑细节」。
- **视觉自锚点注入（`Tuber_Studio/src/tuber_studio/persona/characters/embodiment.py`）**：`EmbodimentService.build_visual_anchor_block(character_id, max_edge=224)` 读取当前激活形态（`q` / `mature`）与服饰 `active_outfit_id`，将参考立绘等比缩放到长边不超过 `224 px` 并以 `(character_id, active_form, active_outfit_id, ref.sha256, edge)` 缓存，在受控开关 `visual_self_anchor_enabled` 开启时生成简短标注 `[当前自身形象参考图：仅供视觉对齐，日常话题无需主动提及外貌]` 与 `image_url`，在对话拼装阶段（`front_dialogue.py` / `l2_bridge.py`）一次性放入**不可变 `Base` 前缀节点**中。

### 未来接入 `AquaAvatar`（Jetson Orin Nano 8GB）的设计原则
- **保持双端绝对独立**：`AquaAvatar` 不读取、不同步工坊的记忆、账号或配置，只将「短元认知约束 + 本机自带形态立绘缩略锚点」作为桌面端本地特性按开关提供。
- **KV Cache 友好的单次 Epoch 前缀位置**：Jetson 端 `LFM3-VL-2B` 已固定挂载 `mmproj-LFM3-VL-2B-F16.gguf`。接入时只应将 `224×224`（或 `256×256`）的当前激活形态/服饰立绘，随剥离了 B 站与渠道规则的**精简元认知片段**一起紧跟 `persona.txt` 放入 Epoch 不可变前缀末尾；配合 `WorldState` 结构化字段（如 `form`、`outfit_id`、`pose`、`mood`）让模型确切知道自己当前是 Q 版还是成女、穿什么、处于什么状态。
- **严禁每轮重传与持久化冗余图**：只在 Epoch 起点出现一次，**绝不在每条用户消息中重复附带立绘**；仅在 `form` / `outfit_id` / `ref.sha256` 变更或用户开关锚点时置位 `reset_cache: true` 重建前缀；`archive.jsonl` 与本地会话记录只保存文字摘要与轮次，不落盘原始 Base64 图片。
- **立项前门禁验证**：正式默认开启前，需在 Jetson Orin Nano 8GB 上先实测 `LFM3-VL-2B` 注入 `224×224` 图像前缀后的视觉 token 开销、首字 TTFT 增量，以及 `llama-server`（`--cache-ram 256`）对含图像前序的 `cached_tokens` 命中率是否保持稳定。

---

## 快速接手与核验命令

```powershell
# 1. 清单、Python 协议/美术管线、Rust 与 Node 全仓单测
pnpm --silent p0 --manifest-only
uv run --project tools/art-pipeline --locked python -B -m unittest discover -s tools/jetson-chat -v
uv run --project tools/art-pipeline --locked python -B -m unittest discover -s tools/art-pipeline/tests -v
node --test packages/engine/*.test.mjs plugins/body/*.test.mjs plugins/head/*.test.mjs plugins/behavior/*.test.mjs plugins/sprite-pet/*.test.mjs tools/distribution/*.test.mjs packages/contracts/*.test.mjs tools/jetson/*.test.mjs tools/jetson-vision/*.test.mjs apps/desktop-v2/tests/*.test.mjs

# 2. 桌面宿主 Rust 单测（离线锁依赖，18 项）与前端单测（21 项）
$env:CARGO_HOME = Join-Path (Get-Location).Path 'apps\desktop-v2\src-tauri\.cargo-home'
cargo test --manifest-path apps/desktop-v2/src-tauri/Cargo.toml --locked --offline
pnpm --dir apps/desktop-v2 test

# 3. 桌面 Release 实机门禁（在构建后的 release EXE 目录运行）
# aqua-avatar-p0.exe --verify --pets 1
# aqua-avatar-p0.exe --verify-jetson --pets 2
```
