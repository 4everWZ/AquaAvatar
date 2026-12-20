# Aqua Embodied Omni 路线图（`experiment/aqua-embodied-omni`）

本分支独立探索 Aqua 的具身智能与本地优先多模态架构，基于 `main` (`f23f3ee`) 创建，**不影响** `experiment/aqua-nano-motion` 与 `docs/wave-5.md`。所有实验内容在完成验收前不合入 `main`。

## 1. Local-First Hybrid Omni 路由

- **优先级**：本地/Jetson 推理优先 → 仅在复杂度与能力确有必要且经用户授权时可选升级至高算力/云端 Omni → 断网或服务异常时平滑回退本地生活与离线策略。
- **双轨结构化输出**：模型单次回复输出 `{ speech_text, motion_prompt, care_action? }`，禁止逐帧调用 Omni，也不从自由聊天文本中解析可执行 Shell 命令。
- **隐私边界**：未获明确批准的本机私密数据不静默外发。

## 2. 两阶段神经骨骼运动

- **阶段一（实时主线，`packages/motion-engine/`）**：轻量级 Phase-Conditioned MLP/GRU 自回归策略，纯本地 TypedArray 推理，CPU 单步延迟目标 `<1 ms @ 60Hz`。以 `(当前姿态 q, 速度 v, 相位 sin/cos, 自然语言意图向量 z_intent, 空间目标)` 连续驱动骨骼与 BlendShape，支持任意中途打断、反转与平滑衔接，杜绝 GIF/片段循环和帧索引回放。
- **阶段二（离线蒸馏，`tools/motion-train/`）**：后续通过离线 Teacher-Trajectory / Text-to-Motion (T2M) 数据与 DAgger 风格调度采样蒸馏出更丰富的连续动作策略，并导出 `<2 MB` 权重包供阶段一运行时加载。
- **硬物理与审美约束**：支撑脚锁定防滑、关节限位与角速度上限、**7 骨鲸尾（`Tail_01..Tail_07` + `Tail_Fluke_L/R`）惯性链 + 地面防穿插 + 严格轴向防翻面约束**、发束/鳍耳/裙摆 SpringBone 次级动力学、BlendShape 严格钳制在 `[0, 1]`。

## 3. 纯本地 Blender 5.x 建模与资产导出

- 参考源严格使用本机 `D:\Pictures\大肥鱼\v1\` 下四张设定图（索引记录于未跟踪的 `.local/references.json`，严禁上传至任何外部 3D 生成服务）：
  - `q-design-sheet`: `Aqua Whale-Girl Chibi Design Sheet.png`
  - `q-anatomy-sheet`: `Q.png`
  - `mature-design-sheet`: `Aqua Whale-Girl Mature Character Sheet.png`
  - `mature-anatomy-sheet`: `mature.png`
- 风格与管线：Blender 5.x 纯本地雕刻/曲面/细分建模 + 球体平滑面部法线 + 2-step cel ramp + 发束天使环/边缘光 + 深靛蓝反法线描边。严格执行鲸尾粗根连贯、无背鳍、**尾鳍分叉翻面直接否决**。
- 导出产物（`.blend`、`.glb`、`.png` 审查图）仅保存在 `.local/`，不纳入 Git。

## 4. `AquaSpace` 轻量 3D 空间与双形态展示

- 统一世界坐标规范（与 `Tuber_Studio` `interactive-home.md` 对齐）：**单位 `meters`、Y-up、Z-forward、底部中心锚点（`bottom-center`）**。
- `packages/aqua-avatar-runtime/` 保持零 Tauri / Rust / 桌面 OS 依赖，支持独立浏览器预览与未来直接嵌入 `Tuber_Studio`。
- 支持两种展示模式无缝切换（保留当前活动、位置与小肚子队列状态）：
  - `desktop_cutout`：默认透明背景桌面立绘/3D 角色与小型场景道具。
  - `aqua_space`：温馨海洋阁楼（书架与在读书、与吞咽队列同步的发光投喂篮、记忆日记架、沙发、随当地时段变化光影的海景窗、床）。

## 5. 渐进信任 AI Care

- **无感文档陪伴（`doc-sneak`）**：仅接收轻量前景类别、连续键入时长、免打扰与全屏标记；**零静默截屏、零按键内容采集、零窗口标题日志**。达到阈值且非免打扰/全屏时轻手轻脚凑近观察，超时未回应自动退回安静阅读。
- **“小肚子”文件托管（`stomach`）**：桌面拖入与 IM 附件共用单一领域服务。拖入仅登记元数据与预览哈希；整理计划经 `policy_guard` 校验——白名单内纯重命名/移动可 `ReadyToExecute`，越界/冲突/隔离一律 `NeedsConfirmation`；硬删除永久拒绝。
- **可逆账本（`undo_ledger`）**：所有移动/重命名以批次写入账本，支持严格 LIFO “吐出来 / 撤销”并校验目标完整性，避免覆盖无关文件。

## 6. 统一 `ImChannelPlugin`

- 共享契约位于 `packages/contracts/im.mjs` 与 `packages/contracts/im.d.mts`，统一定义 `InboundMessage`、`OutboundMessage`、`ApprovalCard` 与默认拒绝的主人白名单校验（`isOwnerAllowed`）。
- 适配器按插件域 `im_channel` 接入 `PluginHub`：
  - Telegram 官方 API
  - QQ OneBot v11（替代通道，严格白名单）
  - 企业微信（WeCom）官方互通
- 任何具体 IM 适配器均不得被 `packages/engine/` 或 `packages/companion/src/` 直接导入。

## 7. 五大上下文与记忆不变量

1. **禁止固定轮数截断**：永远按模型窗口 `W` 核算预算，不使用固定 `last N turns`。
2. **真实长上下文**：`Layer 0` 不可变核心（`<300 tokens`）→ `Layer 1` 技能与有界记忆（`DEFAULT_MEMORY_LIMIT = 100`）→ 剥离旧 `<runtime_directive>` 的历史 → `Layer 2` 临时 `<runtime_directive>`（仅离散标签）。
3. **压缩硬预算 + 现代四柱减负**：`90% * W` 触发压缩，`floor((W - B - R) * 0.40)` 原子安装预算；准入控制与 TTL 主动清理；SQLite FTS5 CJK 2/3-gram + 实体/时间/空间物件混合按需检索；月度 Zstd/gzip 不可变冷归档 `.local/archive/YYYY-MM.jsonl.*` + SQLite `VACUUM` 维持热库 `<20 MB`。
4. **原文可追溯**：所有记忆与摘要具备不可变 `(source_id, archive_vol, span, revision)` 溯源；摘要/模型输出不可自我晋升为 `verified`；遗忘写抑制墓碑防复活。
5. **权限不可扩张**：桌面、语音、IM 共用单一持久化个人 Aqua 身份，程序强制白名单、沙箱、撤销账本与主人 IM 白名单，零自我提权，与 `Tuber_Studio` 数据完全隔离。

## 8. 共享契约与架构守卫

- 契约：`packages/contracts/motion.mjs`、`packages/contracts/im.mjs`、`packages/contracts/context.mjs`（均附 `.d.mts` 类型）。
- 插件控制面：`packages/engine/plugin_hub.mjs`（多域 `PluginMeta` / `PluginRegistry` / `PluginHub`，含 `runIsolated`、`arunIsolated`、`degraded` 与 `generation` 授权失效）。
- 自动守卫：`packages/contracts/architecture.test.mjs` 强制检查 L0–L4 源文件 `<= 1,000` 行、核心编排器零直接插件导入以及契约校验器完整性。
