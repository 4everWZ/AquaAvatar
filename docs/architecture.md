# Aqua 系统架构

这里定义模块边界和目标设计。下列可选后端、渠道与展示模式按能力接入，实际可用范围见[当前交接](handoff.md)。

## 状态与执行

- 两个宿主可共享[静态身份](../tools/jetson-chat/persona.txt)、角色资产、协议和运行时。独立桌宠与 Tuber Studio 各自保存授权、关系、会话、记忆与生活数据。工坊只向运行时传入本次获准的表现上下文。
- 桌宠由[生活调度](autonomous-life.md)持有活动和修订号。Jetson 提议目标，本地校验意愿、权限和时效。MotionIntent 驱动连续运动，宿主按实际位置、接触或操作结果回报。切形态保留活动，取消和过期结果不能覆盖新状态。
- 同一能力可以从设置界面、对话或已核验主人的消息渠道发起。模型按当前可见的实体、关系、状态和已注册能力组合行动；调整设置与行动策略都经原领域服务校验权限和当前世代。执行后以重新读取的配置或实际行为回执确认生效。接口中尚无的能力进入可审查的插件开发流程。
- 窗口、托盘、点透和实际文件操作属于宿主。外部 Agent 只提供获准上下文，不能借 Aqua 获得该 Agent 的操作权。

## 1. Local-First Hybrid Omni 路由

- **优先级**：本地/Jetson 推理优先 → 仅在复杂度与能力确有必要且经用户授权时可选升级至高算力/云端 Omni → 断网或服务异常时平滑回退本地生活与离线策略。
- **双轨结构化输出**：模型可提供 `{ speech_text?, motion_prompt?, care_action? }`，允许纯动作和沉默，禁止逐帧调用 Omni，也不从自由聊天文本中解析可执行 Shell 命令。
- **隐私边界**：未获明确批准的本机私密数据不静默外发。

## 2. 两阶段神经骨骼运动

- **阶段一（实时主线，`packages/motion-engine/`）**：轻量级 Phase-Conditioned MLP/GRU 自回归策略，纯本地 TypedArray 推理，CPU 单步延迟目标 `<1 ms @ 60Hz`。以 `(当前姿态 q, 速度 v, 相位 sin/cos, 自然语言意图向量 z_intent, 空间目标)` 连续驱动骨骼与 BlendShape，支持任意中途打断、反转与平滑衔接，杜绝 GIF/片段循环和帧索引回放。
- **阶段二（离线蒸馏，`tools/motion-train/`）**：后续通过离线 Teacher-Trajectory / Text-to-Motion (T2M) 数据与 DAgger 风格调度采样蒸馏出更丰富的连续动作策略，并导出 `<2 MB` 权重包供阶段一运行时加载。
- **硬物理与审美约束**：支撑脚锁定防滑、关节限位与角速度上限、**7 骨鲸尾（`Tail_01..Tail_07` + `Tail_Fluke_L/R`）惯性链 + 地面防穿插 + 严格轴向防翻面约束**、发束/鳍耳/裙摆 SpringBone 次级动力学、BlendShape 严格钳制在 `[0, 1]`。

## 3. Blender 5.x 建模与资产导出

保留 Blender 源工程、蒙皮、骨架与动作检查。若针对同一处轮廓或拓扑问题的 Blender 返工仍无改善，再在 Colab 试部署开源 3D 生成模型。先用合成尾部几何检查可运行性、显存与许可，再将候选局部带回 Blender，沿用相同机位、绑定与动作验收。保留原工程作为回退，效果达标才替换局部。原图与本机模型的云端使用范围另行确认。

- 当前采用[艺术清单](../assets/references.json)中的六张本机 4K 原画，两个形态各有三视转面、五视细节与结构页。`.local/references.json` 的四条 v1 绑定保留作旧数据重放；不给新生成提供输入。原画与本机路径均不公开，不发送给外部 3D 服务。
- 风格与管线：Blender 5.x 纯本地雕刻/曲面/细分建模 + 球体平滑面部法线 + 2-step cel ramp + 发束天使环/边缘光 + 深靛蓝反法线描边。严格执行鲸尾粗根连贯、无背鳍、**尾鳍分叉翻面直接否决**。
- 导出产物（`.blend`、`.glb`、`.png` 审查图）仅保存在 `.local/`，不纳入 Git。

## 4. `AquaSpace` 轻量 3D 空间与双形态展示

- 统一世界坐标规范：**单位 `meters`、Y-up、Z-forward、底部中心锚点（`bottom-center`）**。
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

## 7. 上下文与记忆

上下文预算、压缩回滚、原文溯源、遗忘和跨渠道权限统一按[仓库约定](../AGENTS.md#开发与交付)执行。具体实现保留以下参数与专项检查。

- 桌面气泡的「清空对话和草稿」同时清理当前宠物的对话、摘要和原文归档，保留长期记忆卡、阅读书签和其他宠物的数据。文件被占用时会提示重试；清空成功后，先前请求的迟到回复不会写回。
- 桌面气泡最多保存 30 张已确认的长期记忆卡。在「记忆」中点「修改」改写原卡，保存后保留卡片编号和创建时间；取消会保留原文。若另一窗口已改动这张卡，先重新打开卡片再编辑。文字和单图对话先为本轮输入、角色设定和答复留出空间；确认卡最多占上下文窗口的四分之一。卡片能放下时保留原顺序；超出时按当前文字与卡片的词语匹配选择整张卡，再按存储顺序送出。无匹配就留空，未选中的原卡仍可查看和修改。当前对话、摘要、归档与未发送草稿保持各自的内容。「清空对话和草稿」另行处理对话来源。
- 精选记忆上限 `DEFAULT_MEMORY_LIMIT = 100`。核心身份、精选记忆、对话历史和当轮指令分层装配，按模型上报窗口计算预算。
- `pinned` 不衰减，`trait` 和 `project` 的半衰期分别为 180 天和 30 天。`event` 过期后仅供历史追溯，`ephemeral` 使用短 TTL。
- 以桌面拖入文件、稍后通过 IM 整理同一批次验证跨渠道接续。重型整理仅在空闲窗口内分批执行。合并前执行[记忆专项验收](embodied-roadmap.md#记忆专项门槛phase-2)。

## 8. 共享契约与架构守卫

- 契约：`packages/contracts/motion.mjs`、`packages/contracts/im.mjs`、`packages/contracts/context.mjs`（均附 `.d.mts` 类型）。
- 插件控制面：`packages/engine/plugin_hub.mjs`（多域 `PluginMeta` / `PluginRegistry` / `PluginHub`，含 `runIsolated`、`arunIsolated`、`degraded` 与 `generation` 授权失效）。
- 自动守卫：`packages/contracts/architecture.test.mjs` 强制检查 L0–L4 源文件 `<= 1,000` 行、核心编排器零直接插件导入以及契约校验器完整性。
