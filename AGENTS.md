# Aqua Avatar 仓库工作约定

## 从现有链路继续

- 改功能、换宿主或替换渲染器前，先定位用户实际启动的版本和入口，读对应实现、调用方、持久化与已有验收记录。当前目录找不到时查交接、分支、历史和旧版测试。先说清要保留什么、改哪一层、怎样从原入口复验。只读建议和局部小修按影响范围执行。
- 桌面交互、状态栏、托盘、气泡、桌宠迁移、角色运行时和本机包交付要读 [Aqua 端到端接续技能](.agents/skills/aqua-desktop-continuity/SKILL.md)。优先复用已验证的交互机制，共享状态与权限继续由原领域模块负责。不得用开发面板、测试指令或第二份状态代替原有日常入口。删除、降级或改掉已有用户体验须有明确依据，未迁移项如实记录。
- 并行时由主负责人把同一条输入、状态、执行、回执和可见结果分给各模块，合回后从用户实际入口走通。先实查原路线图给出的前序成熟实现、源码和可运行工作流；仅在已经明确不适用时改变路线，保留原因。先复现用户反馈，再查相邻入口、反向操作、切形态和重启。角色变更要把同一组真实动作送进实际绑定和渲染器，查看两种形态的最终画面。窗口抵达、像素非空、单元测试、静态原画各自只证明本项。产品行为由真实领域状态、资产声明和可配置参数决定，不能按测试姿势、屏幕坐标、固定形态尺寸或某个模型摘要分派。摘要仅校验所选源/校准的完整性。发版前从普通零参数启动按现有功能目录实测双形态用户会话（各菜单、交互、窗口、道具、对话语音、生活、托盘和透传及状态恢复）；不把人工置于底边的散步或诊断模式冒充用户任意起点。小修改只验受影响部分，完整发布时一次汇总回归。

## 开发与交付

先读[当前交接](docs/handoff.md)和[用户明确要求](docs/requirements.md)，按[具身研发与验收计划](docs/embodied-roadmap.md)继续。由[文档索引](docs/README.md)进入相关模块。各分支独立维护用法与计划，历史实现只作定向研究，不作为当前构建或验收的前置条件。涉及角色生产时，先对照[美术规范](docs/mature-art.md)与[动画规范](docs/pet-animation.md)。鲸尾分叉翻面直接淘汰。清理废稿时一并删除专用代码和失效入口，更新主线文档。

行为、接口、部署或验收发生变化时，子代理指出受影响的文档；主负责人在交付前用本批完整差异（包括各方已提交与未提交的改动）原位核对规范、验收记录、计划及必要交接。已安装时读 `managing-project-docs`；无宿主 Hook 时照此执行。

每轮 Aqua 角色造型按[逐图审查流程](tools/art-pipeline/figure-review.md)执行。先看完整原设、立绘与最新纠正，再按同姿势五视图、局部和动作逐项记录。用 `pnpm run art:review 版号 --init` 建立本版对照，渲染变更后重新查看。逐项写明机位、可见差异、处理和未验证范围。交付前运行 `pnpm run art:review 版号 --accept`。未通过的返工图留在本机，除非用户明确要看，不主动发图或发审查页。不能用几何通过、渲染成功或最佳角度代替美术验收。此流程针对 Aqua 双形态的美术交付，不阻塞其他插件与工程测试。

- `main` 只保留共享协议、生活与 AI、引擎公共模块、建模和测试，以及完成验收后合入的成果。桌面宿主、模型直驱骨架和共读实现在研发分支完成验收后再合入。具体入口见[交接](docs/handoff.md)。
- P0 完成环境、设备与依赖盘点、素材授权和验证。当前授权从 P2 推进至双形态、Windows 桌宠和 Tuber Studio 本机交付。按可验证里程碑在本地提交。推送、对外发布及素材授权范围变更须另行明确。
- **Domain-first, Protocol-based Architecture（Everything Plugin）：** 每个领域服务持有自己的状态、权限和执行结果；设置、对话、交互及模型只调用同一领域契约。活动、支撑、道具和接触等语义只有一个权威来源，宿主与引擎消费同一份已确认计划。核心通过协议调用可替换能力，具体插件在装配入口注册到现有 Hub。窗口与系统输入留在宿主，数值、图形与领域内部实现保留普通模块。可替换边界按实际扩展需求设置。L0–L4 新增源文件不得超过 1,000 行。
  - 统一控制面使用 `PluginMeta` / `PluginRegistry` / `PluginHub`（`packages/engine/plugin_hub.mjs`），提供 `runIsolated` / `arunIsolated` 异常与超时隔离、`degraded` 降级状态以及基于 `generation` 的授权失效（停用、改配置、替换、注销时递增世代号，防止旧授权复活）。
  - Expose owner-adjustable system and decision settings to natural-language control through registered capabilities on each supported surface, including chat and owner-verified messaging. Route composed actions through the same domain services, check their permissions and current generation, and verify the observed effect. Introduce new primitives through reviewed plugins. See [state and execution](docs/architecture.md#状态与执行).
  - 核心编排器（`packages/engine/`、`packages/companion/src/`）禁止直接导入具体 IM、语音或其他插件适配器模块；该边界由 `packages/contracts/architecture.test.mjs` 守卫。涉及插件或领域契约变更的小里程碑须从实际装配和调用链复验注册、选择、停用或失败隔离及实际效果回执；权限变更验证旧授权不可复用。默认 `pnpm test` 纳入架构验证。
- **全仓上下文与记忆五大不变量（所有分支与宿主共同遵守）：**
  1. **禁止固定轮数截断**：严禁按固定 `last N turns` 切片裁剪历史；所有上下文预算与压缩触发必须基于当前模型上报的上下文窗口 `W`。
  2. **真实长上下文**：采用对 Prefix Cache 友好的三层编译结构——`Layer 0` 不可变核心身份（`<300 tokens`，无动态时钟/变量/禁用词表）→ `Layer 1` 挂载技能与有界精选记忆 → 剥离过期 `<runtime_directive>` 的历史对话 → `Layer 2` 临时 `<runtime_directive>`（仅离散标签，严禁向模型暴露原始浮点关系/情绪分值）。
  3. **两阶段减负 + 现代四柱（零 Neo4j / 零在线 LoRA / 零重型前台 Reranker）**：
     - **L1 滞回批处理微剪枝**（`70% * W` 触发，一次批处理降至 `<=55% * W` 避免逐轮抖动毁坏 KV Prefix Cache）：零 LLM 清理过期工具输出、旧视觉帧、旧文件列表与旧 thinking 块，保留最近 `K` 组活跃/未闭合工具配对与固定活跃证据（如 `stomach` 文件）；原地替换为 `[cleared:<kind> ref_id=<id> bytes=<n>]` 保留原文追溯。
     - **L2 压缩硬预算**：仅在 L1 后仍 `>=90% * W` 时触发原子压缩，安装预算严格限制为 `floor((W - B - R) * 0.40)`，溢出/中断/revision 不一致即回滚。
     - **四柱生命周期**：准入控制与 TTL 主动清理；按需混合检索（SQLite FTS5 CJK 2/3-gram + 实体/时间/空间物件索引 + 轻量 `entity_edges` 关系表，绝不引入独立图数据库）；月度 Zstd/gzip 不可变冷归档 `.local/archive/YYYY-MM.jsonl.*` + SQLite `VACUUM`，维持热库 `<20 MB`。
  4. **原文可追溯、双时态与差分遗忘**：
     - 所有记忆与压缩摘要项必须携带不可变 `(source_id, archive_vol, span, revision)` 溯源引用；摘要与模型输出不得自行晋升为已验证事实；遗忘操作写入抑制墓碑（tombstone）阻止重提复活。
     - 记忆/事实采用**双时态四时间戳**（`t_ingested`、`valid_from`、`valid_until`、`invalidated_at`，区分交易取消/覆写与到期失效）与 **五层级**（`pinned | trait | project | event | ephemeral`）。
     - **差分自适应遗忘（FadeMem / REALM）+ 仅限验证再巩固**：非 `pinned` 记忆按层级半衰期指数衰减（低于 `0.15` 降级出热 Layer 1 或清除 `ephemeral`）；**禁止回音室**——单纯检索进入 prompt 严禁提升 `strength`，仅在用户确认/复现/独立佐证且满足 episode 冷却时才允许再巩固。
     - **Episode 切分与可抢占 Sleep-time 整合**：按空闲 `>=30 min`、明确主题/任务边界，或**无活跃共享任务/小肚子关联时**的跨渠道切换切分 `episode_id`；重型整合（过期、衰减降级、冷归档与 `VACUUM`）仅在空闲期异步执行，必须**游标检查点、幂等且批次间可立即抢占**。Phase 2 验收须通过 50 例合成长程回归（见[记忆专项门槛](docs/embodied-roadmap.md#记忆专项门槛phase-2)）。
  5. **权限不可扩张**：桌面、语音与 IM 共用单一持久化个人 Aqua 身份；严格由程序强制白名单、沙箱路径校验、可撤销账本与仅限主人的 IM 白名单；零自我提权；与 `Tuber_Studio` 数据完全隔离。
- 共享引擎面向独立桌宠和 Tuber Studio 两个平级宿主。各宿主直接接入引擎并独立运行。桌面窗口和托盘留在桌宠宿主。Agent 身份、记忆、授权、对话和运营留在 Tuber Studio。同一 Agent 的数据和状态不跨端同步。
- 原画、模型源文件、权重、凭据、设备标识、真实用户路径和未经脱敏的运行记录留在本机。仓库只纳入公开文档、脱敏清单、源代码与锁文件。验证仅使用合成或明确授权且适用于该用途的素材。测试 P0 时不上传素材、不调用生产服务。
- 使用 `.node-version` 对应的 Node 24、`package.json` 固定的 pnpm、工具目录的 uv 锁文件和 `packages/companion/Cargo.lock`。依赖安装使用 `pnpm install --frozen-lockfile --ignore-scripts`。用 `pnpm run p0` 校验实验环境，用 `pnpm test` 运行工具与架构测试。所有项目依赖通过项目锁文件管理。

## Copyright and Licensing

- A community license declaration alone does not establish ownership of a jointly developed character concept or exclusive rights over independent work. For research references, cite the project name and link; do not import its asset license into Aqua's code, original artwork, or development rules.
- For third-party files or dependencies actually reused, verify their source and preserve applicable licenses and attribution. Centralize notices where permitted.
- Do not introduce speculative copyright claims, unsolicited disclaimers, non-commercial restrictions, or license inheritance.
- Do not assign licenses to project-owned materials or change the project's licensing policy without explicit instruction.
- Report unresolved licensing questions to the user instead of embedding defensive language throughout the codebase.
