# Aqua Avatar

Aqua Avatar v1.1 是独立的 Avatar 项目。首个宿主计划为 Windows 桌宠，Tuber Studio 内嵌 Pets 是核心接入目标。两者计划直接使用同一可分发引擎，各自运行和保存状态。桌宠宿主管理桌面窗口和托盘，Tuber Studio 管理其 Agent 的身份、记忆、授权、对话和运营。

共享引擎计划通过插件协议提供渲染、物理、互动和角色包。大肥鱼以 Q 版与成熟版两套正式设计为准，运行时切换属于后续引擎阶段。P0 已完成本地预检。P1 已选定双形态静态母版，每种形态实测六张可单显的透明 PNG 图层。两张女仆装是本轮美术试验母版。工坊的服装选择由其衣橱管理，成熟版默认关联成女常服与玛丽珍鞋。P2 工单与宿主实现尚未启动。

## Windows 本地预检

使用 Node 24（见 [.node-version](.node-version)）、pnpm 10.28.1 和 uv。在仓库根目录运行以下命令。

```powershell
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm p0 --manifest-only
```

从 [本机绑定模板](tools/art-pipeline/references.local.example.json) 复制到忽略的 `.local/references.json`。按 [素材清单](assets/references.json) 的四个逻辑 ID 填写对应图的本机绝对文件路径。UNC 路径和设备命名空间会在访问目标文件前被拒绝。仅在本地保存已填写的绑定、原图和制作文件。绑定完成后，从仓库根目录运行：

```powershell
pnpm p0
```

清单预检只检查可入库的清单。完整预检另外验证本机四张参考图的 PNG 格式、尺寸、末尾 IEND 块和可解码性。pnpm 的默认脚本日志可能显示本机路径。采集可入库证据时可用 `pnpm --silent p0` 省略脚本前缀，先检查并脱敏输出，仅记录核验结果。原始输出留在本机。

- [P0 实测记录](evaluations/results/p0-baseline.md)

## P1 母版与图层检视

在已有本地母版及响应文件的仓库根目录运行以下命令生成离线检视页。

```powershell
uv run --project tools/art-pipeline --locked --offline python tools/art-pipeline/assess_layers.py --review
```

在浏览器打开 `.local/p1/v1/analysis/review.html`，切换形态并逐层关闭或恢复透明 PNG，核对母版与复装。每组图层按自身画布坐标叠放。五次供应商 SVG 试验均未收到媒体。检视页也提供本地封装六张原 PNG 的分层 SVG，可在支持 SVG 图层的编辑器中检查。四张正式参考图、生成母版、拆层输出和原始回执留在本地，仓库只记录脱敏实验结论。

- [P1 母版与拆层实测](evaluations/results/p1-layers.md)
- [v1.1 阶段索引与实验交接](docs/p0-handoff.md)
