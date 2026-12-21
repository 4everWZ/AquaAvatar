# Aqua Embodied Omni 路线图（`experiment/aqua-embodied-omni`）

本分支独立探索 Aqua 的具身智能与本地优先多模态架构，基于 `main` (`f23f3ee`) 创建，**不影响** `experiment/aqua-nano-motion` 与 `docs/wave-5.md`。所有实验内容在完成验收前不合入 `main`。

## 交付顺序与验收证据

1. **基线。** 核对真实入口和权限。原始素材、数据及录像留本机。按里程碑本地提交，实验验证前不并入主线。
2. **并行研发。** 双形态鲸尾重审与绑定、身份和 Omni 判断、神经运动、浏览器及 Windows 宿主、生活和回执。第 15 版未获最终认可，执行[逐图审查](../tools/art-pipeline/figure-review.md)。分叉翻面直接返工。
3. **先联调桌面。** 用可用测试绑定贯通环境、判断、MotionIntent、实际骨架和宿主反馈。固定环境改变关系与活动，再固定意图改变未见位置、支撑和打断时机。窗口消失时复核释放、改向、游动、落地和实际位置。对照简单控制器，断开片段库。以两形态实机结果判定。
4. **完整生活。** 双形态美术通过后，用内置读物和明确赠书验证自主选书、坐稳、按已读原文形成并修正猜测、打断后回到原行或留书签。陌生文本不附答案。另验共看、语音打断、文件回执和 [Wave 5](wave-5.md) 就寝。静音盲评、双向切形态、重启与对话复核。
5. **长期与双宿主。** 长时回放检查机械重复。测隐藏、显示、1/2/4 个实例、断线、权限失效与语音取消。独立 Windows、纯浏览器和工坊分别实测。后续再扩展自由生活、获准来源自主找书和跨资料研究。

## 2026-12-22 首轮实现边界

| 工作线 | 已接通 | 后续验收 |
|---|---|---|
| 角色与判断 | [静态角色核心](../tools/jetson-chat/persona.txt)可独立复用。环境变化、沉默和已送达内容分开处理。 | 工坊装载同一版本，隔离授权、关系和生活档。用未见情境验证选择加入、忽略、离开和继续原活动。 |
| 桌面 | [Windows 本机入口和验证命令](../apps/desktop-3d/README.md)。Jetson 自选目标和注意力，本地[导航与姿态网络](../tools/motion-train/README.md)连续预测速度、朝向、步态和骨架。约束层处理支撑与着陆，宿主校验实测位置。缺少导航权重时显式降级。 | 长时间观察活动分布，验证全屏共看和聊天、攀跳和跨窗支撑、边缘藏身、异形多屏、真实接触与遮挡。 |
| 阅读和文件 | 内置读物与授权赠书。两形态共享一本书及句内落点。取书、落座、阅读和中断有修订号校验。文件暂存、退回、整理和撤销有各自回执。 | 先补取书和坐姿接触及视线，随后联调真实已读证据与推测修正。文件行为选择和对应表演另验。 |
| 造型 | 第 18 版更新尾柄弧度与蒙皮，双形态联调可伸直、抬起、转向和局部环绕。 | 修正展开后的腹侧凸起、正侧双尖重叠和后斜轮廓。补 Mature 鳍耳蒙皮，验证随机可达目标和完整过渡。 |

以下各节描述目标架构。当前完成度以上表与各专项验收为准。

## 1. Local-First Hybrid Omni 路由

- **优先级**：本地/Jetson 推理优先 → 仅在复杂度与能力确有必要且经用户授权时可选升级至高算力/云端 Omni → 断网或服务异常时平滑回退本地生活与离线策略。
- **双轨结构化输出**：模型可提供 `{ speech_text?, motion_prompt?, care_action? }`，允许纯动作和沉默，禁止逐帧调用 Omni，也不从自由聊天文本中解析可执行 Shell 命令。
- **隐私边界**：未获明确批准的本机私密数据不静默外发。

## 2. 两阶段神经骨骼运动

- **阶段一（实时主线，`packages/motion-engine/`）**：轻量级 Phase-Conditioned MLP/GRU 自回归策略，纯本地 TypedArray 推理，CPU 单步延迟目标 `<1 ms @ 60Hz`。以 `(当前姿态 q, 速度 v, 相位 sin/cos, 自然语言意图向量 z_intent, 空间目标)` 连续驱动骨骼与 BlendShape，支持任意中途打断、反转与平滑衔接，杜绝 GIF/片段循环和帧索引回放。
- **阶段二（离线蒸馏，`tools/motion-train/`）**：后续通过离线 Teacher-Trajectory / Text-to-Motion (T2M) 数据与 DAgger 风格调度采样蒸馏出更丰富的连续动作策略，并导出 `<2 MB` 权重包供阶段一运行时加载。
- **硬物理与审美约束**：支撑脚锁定防滑、关节限位与角速度上限、**7 骨鲸尾（`Tail_01..Tail_07` + `Tail_Fluke_L/R`）惯性链 + 地面防穿插 + 严格轴向防翻面约束**、发束/鳍耳/裙摆 SpringBone 次级动力学、BlendShape 严格钳制在 `[0, 1]`。

## 3. Blender 5.x 建模与资产导出

当前先用第 18 版做桌面联调，保留 Blender 源工程、蒙皮、骨架与动作检查。精修放在运行链路交付之后。若针对同一处轮廓或拓扑问题的 Blender 返工仍无改善，再在 Colab 试部署开源 3D 生成模型。先用合成尾部几何检查可运行性、显存与许可，再将候选局部带回 Blender，沿用相同机位、绑定与动作验收。保留原工程作为回退，效果达标才替换局部。原图与本机模型的云端使用范围另行确认。

- 参考源严格使用本机未跟踪索引 `.local/references.json` 指向的四张 `v1` 设定图（严禁上传至任何外部 3D 生成服务，也严禁在仓库公开文档中写入真实本机路径）：
  - `q-design-sheet`（Q 版设定表）
  - `q-anatomy-sheet`（Q 版解剖与结构表）
  - `mature-design-sheet`（Mature 版设定表）
  - `mature-anatomy-sheet`（Mature 版解剖与结构表）
- 风格与管线：Blender 5.x 纯本地雕刻/曲面/细分建模 + 球体平滑面部法线 + 2-step cel ramp + 发束天使环/边缘光 + 深靛蓝反法线描边。严格执行鲸尾粗根连贯、无背鳍、**尾鳍分叉翻面直接否决**。
- 导出产物（`.blend`、`.glb`、`.png` 审查图）仅保存在 `.local/`，不纳入 Git。

## 4. `AquaSpace` 轻量 3D 空间与双形态展示

- 统一世界坐标规范（与 `Tuber_Studio` `interactive-home.md` 对齐）：**单位 `meters`、Y-up、Z-forward、底部中心锚点（`bottom-center`）**。
- `packages/aqua-avatar-runtime/` 保持零 Tauri / Rust / 桌面 OS 依赖，支持独立浏览器预览与未来直接嵌入 `Tuber_Studio`。
- 支持两种展示模式无缝切换（保留当前活动、位置与小肚子队列状态）：
  - `desktop_cutout`：默认透明背景桌面立绘/3D 角色与小型场景道具。
  - `aqua_space`：温馨海洋阁楼（书架与在读书、与吞咽队列同步的发光投喂篮、记忆日记架、沙发、随当地时段变化光影的海景窗、床）。

## 5. 渐进信任 AI Care

- **环境感知**只报告获准的情境和变化。全屏可以加入共看、探头或离开，不能据全屏标记声称看到了内容。免打扰和隐私暂停时停止主动提示。禁止静默截屏、记录按键内容和窗口标题。
- **“小肚子”文件托管（`stomach`）**：桌面拖入与 IM 附件共用单一领域服务。拖入仅登记元数据与预览哈希；整理计划经 `policy_guard` 校验——白名单内纯重命名/移动可 `ReadyToExecute`，越界/冲突/隔离一律 `NeedsConfirmation`；硬删除永久拒绝。
- **可逆账本（`undo_ledger`）**：所有移动/重命名以批次写入账本，支持严格 LIFO “吐出来 / 撤销”并校验目标完整性，避免覆盖无关文件。

## 6. 统一 `ImChannelPlugin`

- 共享契约位于 `packages/contracts/im.mjs` 与 `packages/contracts/im.d.mts`，统一定义 `InboundMessage`、`OutboundMessage`、`ApprovalCard` 与默认拒绝的主人白名单校验（`isOwnerAllowed`）。
- 适配器按插件域 `im_channel` 接入 `PluginHub`：
  - Telegram 官方 API
  - QQ OneBot v11（替代通道，严格白名单）
  - 企业微信（WeCom）官方互通
- 任何具体 IM 适配器均不得被 `packages/engine/` 或 `packages/companion/src/` 直接导入。

## 7. 五大上下文与记忆不变量（单入口轻量化架构）

全仓坚持单一 SQLite + 月度 Zstd 冷归档路线，**不引入 Neo4j 图数据库、在线 LoRA 或重型前台 Reranker**：

1. **禁止固定轮数截断**：永远按模型窗口 `W` 核算预算，不使用固定 `last N turns`。
2. **真实长上下文**：`Layer 0` 不可变核心（`<300 tokens`）→ `Layer 1` 技能与有界记忆（`DEFAULT_MEMORY_LIMIT = 100`）→ 剥离旧 `<runtime_directive>` 的历史 → `Layer 2` 临时 `<runtime_directive>`（仅离散标签）。
3. **两阶段减负 + 现代四柱**：
   - **L1 滞回批处理微剪枝**（`70% * W` 触发 → 批处理降至 `<=55% * W`）：零 LLM 清理过期工具输出、旧视觉帧、旧文件列表与旧 thinking 块，保留最近 `K` 组活跃/未闭合工具配对与固定活跃证据（如 `stomach` 文件）；占位 `[cleared:<kind> ref_id=<id> bytes=<n>]` 保持可追溯。
   - **L2 压缩硬预算**：仅在 L1 后仍 `>=90% * W` 时触发原子压缩，预算 `floor((W - B - R) * 0.40)`，溢出/中断/revision 冲突即回滚。
   - **四柱生命周期**：准入控制与 TTL 清理；按需混合检索（SQLite FTS5 CJK 2/3-gram + 实体/时间/空间物件索引 + 轻量索引表 `entity_edges`）；月度不可变冷归档 `.local/archive/YYYY-MM.jsonl.*` + SQLite `VACUUM` 维持热库 `<20 MB`。
4. **原文可追溯、双时态与差分遗忘**：
   - 不可变 `(source_id, archive_vol, span, revision)` 溯源；摘要/模型输出不可自我晋升为 `verified`；遗忘写抑制墓碑防复活。
   - **双时态四时间戳**（`t_ingested`、`valid_from`、`valid_until`、`invalidated_at`）区分交易覆写/取消与自然过期；**五层级**（`pinned | trait | project | event | ephemeral`）。
   - **FadeMem / REALM 差分遗忘 + 仅限验证再巩固**：`pinned` 永不衰减，`trait` 慢（180d）、`project` 中（30d）、`event` 到期离开活跃事实但保留历史可查、`ephemeral` 短 TTL；`strength < 0.15` 降级出热 Layer 1 或清除。**严禁回音室**：单纯检索入 prompt 绝不提升 `strength`，仅在用户复现/确认/独立佐证且满足 episode 冷却时再巩固。
   - **Episode 切分与可抢占 Sleep-time 整合**：空闲 `>=30 min`、显式主题/任务切换或**无活跃共享任务/`stomach` 关联时**的跨渠道切换切分 `episode_id`（桌面拖入文件 5 分钟后经 QQ 整理保持连贯）。重型整合仅在空闲期执行，游标检查点、幂等且批次间可立即抢占。
5. **权限不可扩张**：桌面、语音、IM 共用单一持久化个人 Aqua 身份，程序强制白名单、沙箱、撤销账本与主人 IM 白名单，零自我提权，与 `Tuber_Studio` 数据完全隔离。

### Phase 2 验收门禁：50 例合成长程回归

借鉴 LongMemEval / MemoryAgentBench 思路，Phase 2 合并前须通过 `>=50` 例合成长程测试回归，至少覆盖：
- **偏好更新一致性**：更新偏好后绝不重复输出已被覆写的旧值；
- **过期日程防复活**：过期的 `event` 不作为僵尸活跃事实复活，但仍可通过历史检索追溯原文；
- **跨渠道/Episode 隔离与连续性**：无关话题按 `episode_id` 隔离并精确溯源到原始 span，同时关联同一活跃 `stomach` 任务时保持跨端连贯；
- **防回音室**：反复纯检索不提升弱记忆 `strength`，仅验证强化可延缓衰减；
- **30 天高频仿真**：证实经可抢占 Sleep-time 整合与冷归档后热库体积严格有界（无线性膨胀）。

## 8. 共享契约与架构守卫

- 契约：`packages/contracts/motion.mjs`、`packages/contracts/im.mjs`、`packages/contracts/context.mjs`（均附 `.d.mts` 类型）。
- 插件控制面：`packages/engine/plugin_hub.mjs`（多域 `PluginMeta` / `PluginRegistry` / `PluginHub`，含 `runIsolated`、`arunIsolated`、`degraded` 与 `generation` 授权失效）。
- 自动守卫：`packages/contracts/architecture.test.mjs` 强制检查 L0–L4 源文件 `<= 1,000` 行、核心编排器零直接插件导入以及契约校验器完整性。
