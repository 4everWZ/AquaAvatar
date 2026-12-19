# Aqua Avatar 仓库工作约定

先读[当前主线与交接](docs/handoff.md)和[用户明确要求](docs/requirements.md)，按[Wave 5 计划](docs/wave-5.md)继续。涉及角色生产时，先对照[美术规范](docs/mature-art.md)与[动画规范](docs/pet-animation.md)。鲸尾分叉翻面直接淘汰。清理废稿时一并删除专用代码和失效入口，更新主线文档。

每轮 Aqua 角色造型按[逐图审查流程](tools/art-pipeline/figure-review.md)执行。先看完整原设、立绘与最新纠正，再按同姿势五视图、局部和动作逐项记录。用 `pnpm run art:review 版号 --init` 建立本版对照，渲染变更后重新查看。逐项写明机位、可见差异、处理和未验证范围。交付前运行 `pnpm run art:review 版号 --accept`。未通过的返工图留在本机，除非用户明确要看，不主动发图或发审查页。不能用几何通过、渲染成功或最佳角度代替美术验收。此流程针对 Aqua 双形态的美术交付，不阻塞其他插件与工程测试。

- `main` 只保留共享协议、生活与 AI、引擎公共模块、建模和测试，以及完成验收后合入的成果。旧宿主与固定动作播放在 `archive/aqua-fixed-motion-alpha15`。新宿主、模型直驱骨架和共读实现在研发分支完成验收后再合入。具体入口见[交接](docs/handoff.md)。
- P0 完成环境、设备与依赖盘点、素材授权和验证。当前授权从 P2 推进至双形态、Windows 桌宠和 Tuber Studio 本机交付。按可验证里程碑在本地提交。推送、对外发布及素材授权范围变更须另行明确。
- Everything Plugin 由共享协议、元数据和注册表承载。宿主只在装配入口注册具体插件。核心依赖协议，单插件故障独立降级。L0–L4 新增源文件不得超过 1,000 行。
- 共享引擎面向独立桌宠和 Tuber Studio 两个平级宿主。各宿主直接接入引擎并独立运行。桌面窗口和托盘留在桌宠宿主。Agent 身份、记忆、授权、对话和运营留在 Tuber Studio。同一 Agent 的数据和状态不跨端同步。
- 原画、模型源文件、权重、凭据、设备标识、真实用户路径和未经脱敏的运行记录留在本机。仓库只纳入公开文档、脱敏清单、源代码与锁文件。验证仅使用合成或明确授权且适用于该用途的素材。测试 P0 时不上传素材、不调用生产服务。
- 使用 `.node-version` 对应的 Node 24、`package.json` 固定的 pnpm、工具目录的 uv 锁文件和 `packages/companion/Cargo.lock`。依赖安装使用 `pnpm install --frozen-lockfile --ignore-scripts`。用 `pnpm run p0` 校验实验环境，用 `pnpm test` 运行工具测试。所有项目依赖通过项目锁文件管理。

## Copyright and Licensing

- Determine licensing obligations from the actual provenance of each asset or dependency. Do not infer obligations from thematic similarity, character concepts, community conventions, or unverified third-party claims.
- Preserve applicable licenses and attribution requirements for third-party materials actually used. Keep notices centralized where permitted.
- Do not introduce speculative copyright claims, unsolicited disclaimers, non-commercial restrictions, or license inheritance.
- Do not assign licenses to project-owned materials or change the project's licensing policy without explicit instruction.
- Report unresolved licensing questions to the user instead of embedding defensive language throughout the codebase.
