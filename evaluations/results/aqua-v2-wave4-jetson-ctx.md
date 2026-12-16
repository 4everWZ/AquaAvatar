# Aqua Wave 3 视觉/交互调优与 Wave 4 Jetson 上下文扩展实测

2026-12-16，Windows x64 + Jetson Orin Nano 8GB。本记录汇总 Wave 3（Q 版消除悬空发片、立绘级渲染升级、沉稳动作状态机、悬停工具栏与双态气泡）与 Wave 4（短固定人设 + `WorldState` 增量 + 分段上下文压缩 + Jetson 32K 上下文扩展与本机持久化）的脱敏实测结果。

## 一、Q 版立绘与动作升级（Wave 3A–3B）

1. **消除静态头盔重影与悬空感**：移除 `bangs.png` 静态叠片（`face.front.bangs = null`），改为在烘焙眉眼/瞳孔/口型贴片时对前发与皮肤执行 `ShaderNodeHoldout` 并以 `_bangs_mask` 限制闭眼眼皮遮罩，`irisRange` 收敛为 `[3, 2]`（`lite` `[1.5, 1]`）；全部 `faceOverlay: "full"` 剪辑限制 3D 俯仰/偏航（`abs(rx) <= 1.5°`、`rz = 0°`）。前脸合成检查 MAE 由 `1.5743/255` 降至 `0.4428/255`。
2. **渲染升级与地面接触影**：`build_cel_shader` 引入色相偏移 `ShaderNodeAmbientOcclusion` 与方向性额头刘海投影，清理后发高光带并加深皇家蓝到青蓝渐变；`bake_sprites.py` 通过 Blender 5.3 合成器提取法线/材质边界分色细内描边，并在 `z = -0.001` 叠加软接触阴影（最大 8-bit alpha `70`，由桌面 `silhouette(..., 72)` 阈值排除于点击区域之外，拖拽与跳跃顶点隐藏）。
3. **动作节奏与平滑过渡**：默认待机 `idle` 调整为 `16` 帧 @ `5 fps`（3.2 秒呼吸），冻结骨盆扭摆并将所有站立动作改为 `include_tail=False` 贴地约束；新增 `8` 组 4 帧 @ `10 fps` 过渡动作（`sit_in/out`、`nap_in/out`、`read_in/out`、`eat_in/out`）。默认自主模式拆分为 `quiet`（默认：45–120 秒稳态切换，移除静止 `walk`）、`lively` 与 `reactive`（工坊宿主使用），并增加文本流 `speaking` 口型驱动。
4. **打包统计**（[pack_atlas.py](../../tools/art-pipeline/pack_atlas.py)）：
   - `full`（512×512）：24 动作、218 帧、25 个 WebP 图集（最大单页 `2041×833`），清单 74,143 B + 图集 6,789,956 B = 6,864,099 B（~6.55 MiB）。
   - `lite`（256×256）：6 核心动作、76 帧、7 个 WebP 图集（最大单页 `2024×202`），清单 32,364 B + 图集 905,218 B = 937,582 B（~0.89 MiB）。
   - 共享运行时升级至 `0.3.0`（22 个 `.mjs` 模块），并同步至 `Tuber_Studio` 前端公共静态目录；`Tuber_Studio` `localPetPack.node.test.mjs`（4/4）、`ChatPetFloat.test.tsx`（3/3）、`tsc --noEmit`、`eslint .` 与 `vite build` 全部通过。

## 二、桌面端悬停工具栏、双态气泡与 Release 实测（Wave 3C + Wave 4）

- 桌宠主窗内嵌悬停工具栏（`250 ms` 渐显、`380 ms` 延迟收起，通过 `hoverBridge` 与静态缓存的 `lastBodyRects` 合并为统一 `pet_region`，规避 `preserveDrawingBuffer: false` 帧外回读）+ 非抢焦点轻交互提示 + `500 DIP` / 2 秒静止回中追视门控 + 未锁定时左键分域拖拽 + `Win+Alt+A` 全局快捷键。
- 复用同一懒加载 `bubble-{id}` 窗口承担双态：轻量 `compact` 单行输入胶囊（`340×176`）↔ 完整 `expanded` 三标签面板（`380×480`：对话 / 长期记忆 / 状态与设置）。
- 依次顺序运行 Release `--verify --pets 1` / `2` / `4`（`Start-Process -Wait`，三档均 `ok: true`）：

| 数量 | 就绪 ms | 气泡就绪 ms | 可见态私有内存 MiB（对比 Wave 2） | 气泡打开后 MiB（对比 Wave 2） | 隐藏末值 MiB |
|---|---:|---:|---|---|---:|
| 1 | 1310 | 572 | 230.3–238.0（Wave 2: 247.4–253.8） | 410.7（Wave 2: 492.3） | 350.3 |
| 2 | 1862 | 565 | 354.9–359.7（Wave 2: 379.6–380.8） | 529.6（Wave 2: 574.4） | 479.9 |
| 4 | 2817 | 617 | 643.8–656.8（Wave 2: 645.8–659.8） | 788.1（Wave 2: 808.1） | 748.1 |

## 三、Jetson 上下文管理架构与实机基准（Wave 4）

### 3.1 上下文压缩与前缀缓存架构

参考实时双工流式压缩（短锚点前缀 + 长历史渐进压缩降维为纯文本）与常驻伴侣状态分离实践（原件、摘要、世界状态与长期记忆解耦及权威遗忘）：

1. **固定短前缀（`persona.txt`，probe 估算 260 tokens）**：移除长篇角色扮演提示词，保持单一 `system` 前缀在前移轮次间只读稳定，避免破坏 KV prefix 复用；仅在用户确认记忆（`<= 30` 条）或发生纪元压缩变更 `summary` 时重建前缀。
2. **确定性 `WorldState` 增量标签（[world_state.rs](../../apps/desktop-v2/src-tauri/src/world_state.rs)）**：Rust 端在发送瞬间采样粗粒度时段/星期、形态、姿态、心情冷却状态、近期触碰与只读能力声明；新 Epoch 首轮发送完整 `[state]`，同 Epoch 内后续轮次仅附加变更字段（无变化则不注入）并不可变冻结在历史消息中，防止改写前序 KV 前缀。
3. **85% → 40% 两轮原子压缩与隔离持久化（[chat.rs](../../apps/desktop-v2/src-tauri/src/chat.rs)、[chat_store.rs](../../apps/desktop-v2/src-tauri/src/chat_store.rs)）**：未达 85% 阈值前只追加不逐轮删首轮；达阈值后剔除未完成轮次，调用 Jetson `op: "compact"` 最多两轮将摘要 + 最近保留轮压回 40% 目标以下，原子更新 `epoch`、`summary` 并追加旧轮至按 `pet-{id}` 隔离的 `archive.jsonl`；清理或删除记忆后置位 `reset_cache: true`。

### 3.2 Orin Nano 8GB 实机验证与内存/延迟对比

目标容器运行 `LFM3-VL-2B` Q4_K_M 与 F16 视觉投影器，新版本服务脚本置于独立目录部署，保留旧目录供回退；未变更任何非 Aqua 容器：

| 配置档 | 协议 / 上下文 | 板端可用内存 (`available`) | 容器占用 (`MemUsage`) | 实测现象与延迟 |
|---|---|---:|---:|---|
| 原始 `alpha.4` | v1 / `4096`（`--cache-ram 0`） | 3416 MiB | — | `max_tokens=256`，桌面 `MAX_CONTEXT=2000` 字符 |
| Wave 4 试测 `16K` | v2 / `16384`（`--cache-ram 0`） | 3500 MiB | 2.463 GiB | Turn 1 TTFT `0.610s`（323 tok）、Turn 2 TTFT `0.589s`（366 tok）；`compact` `3.992s`；`/v1/chat/completions` prefill 257–355 tok/s、解码 24–32 tok/s（短提示 `cache_n=0`） |
| **Wave 4 实装 `32K`** | **v2 / `32768`（`--cache-ram 256`）** | **3390 MiB（Swap 未增长，391 MiB）** | **2.585 GiB** | 长提示首轮（2248 tok）：TTFT `1.831s` / 总 `2.823s`；第二轮（2309 tok）：TTFT `1.546s` / 总 `2.551s`，**`cached_tokens=303`（命中前缀提示）**，准确回忆跨 2K token 暗号 `742`；`compact` `1.147s`；1373 tok 基准 prefill `1325–1481 tok/s`、解码 `32–34 tok/s` |

- 注：`LFM3-VL-2B` 为轻量混合架构模型，实测在 `32768` 上下文下整机仍保留 `3.31 GiB` 可用内存（远高于 `1.0 GiB` 安全线，未触发 OOM 或持续换页），且在打开 `--cache-ram 256` 后系统提示与记忆前缀在第二轮命中 `cached_tokens = 303`；当前仍为文字/VLM 对话与异步摘要服务，原生全双工音频与自定义音色继续按 P5/P0-C 独立验收。
- **桌面端真机联调（`--verify-jetson --pets 2`）**：`ok: true`，`ready_ms: 2014`，`bubble_ready_ms: 568`，`probe_ms: 6`，`first_visible_ms: 1081`，`answer_ms: 1082`，`pet_denied: true`，`activity: true`（`thinking,speaking,idle`），`history / draft / isolated / stop / cleared` 全项通过。
