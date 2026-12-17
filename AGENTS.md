# Aqua Avatar 仓库工作约定

先读[当前主线与交接](docs/handoff.md)和[用户明确要求](docs/requirements.md)，按[Wave 5 计划](docs/wave-5.md)继续。涉及角色生产时，先对照[美术规范](docs/mature-art.md)与[动画规范](docs/pet-animation.md)。鲸尾分叉翻面直接淘汰。清理废稿时一并删除专用代码和失效入口，更新主线文档。

- P0 完成环境、设备与依赖盘点、素材授权和验证。当前授权从 P2 推进至双形态、Windows 桌宠和 Tuber Studio 本机交付。按可验证里程碑在本地提交。推送、对外发布及素材授权范围变更须另行明确。
- Everything Plugin 由共享协议、元数据和注册表承载。宿主只在装配入口注册具体插件。核心依赖协议，单插件故障独立降级。L0–L4 新增源文件不得超过 1,000 行。
- 共享引擎面向独立桌宠和 Tuber Studio 两个平级宿主。各宿主直接接入引擎并独立运行。桌面窗口和托盘留在桌宠宿主。Agent 身份、记忆、授权、对话和运营留在 Tuber Studio。同一 Agent 的数据和状态不跨端同步。
- 原画、模型源文件、权重、凭据、设备标识、真实用户路径和未经脱敏的运行记录留在本机。仓库只纳入公开文档、脱敏清单、源代码与锁文件。验证仅使用合成或明确授权且适用于该用途的素材。测试 P0 时不上传素材、不调用生产服务。
- 使用 `.node-version` 对应的 Node 24、`package.json` 固定的 pnpm 和工具目录的 uv 锁文件。依赖安装使用 `pnpm install --frozen-lockfile --ignore-scripts`。用 `pnpm run p0` 校验实验环境，用 `pnpm test` 运行工具测试。所有项目依赖通过项目锁文件管理。

## Copyright and Licensing

- Determine licensing obligations from the actual provenance of each asset or dependency. Do not infer obligations from thematic similarity, character concepts, community conventions, or unverified third-party claims.
- Preserve applicable licenses and attribution requirements for third-party materials actually used. Keep notices centralized where permitted.
- Do not introduce speculative copyright claims, unsolicited disclaimers, non-commercial restrictions, or license inheritance.
- Do not assign licenses to project-owned materials or change the project's licensing policy without explicit instruction.
- Report unresolved licensing questions to the user instead of embedding defensive language throughout the codebase.
