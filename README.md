# Aqua Avatar

[AquaAvatar 2.0 完整技术方案与实施计划](docs/aqua-avatar-2.0.md) · [P0 实测与待验项目](evaluations/results/aqua-v2-p0.md)

美术主线为成女多视角 Live2D。[AquaFlow 胸像与 Cubism 连续转头实测](evaluations/results/multiview-mature.md)。[动作检视](apps/viewer/README.md)可以检查眼睛、头和肩的时序。两个正式宿主继续使用双形态轻量版。

可嵌入的 WebGL 2.5D 角色引擎、动作检视工具和 Windows 多桌宠宿主。[2.0 桌宠预览](apps/desktop-v2/README.md)使用 Tauri 2 和 WebView2，提供双形态追视、转身、编辑和本地气泡。旧版 r5 保留本地陪伴、OpenAI 兼容服务和独立窗口接入 Tuber Studio 的能力。

**公开仓库只包含源码和脱敏记录。** 大肥鱼的四张设定图、两套立绘、运行 PNG、含素材的安装包和本机配置均由作者单独保管。克隆后可以直接运行无素材测试。显示角色需要另备获授权、与绑定数据匹配的图层，目录约定见[动作检视](apps/viewer/README.md)。

使用 Node.js 24，在仓库根目录执行以下命令即可检验几何、插件、桌宠状态和导出契约。导出使用 Git 里的固定版本，需完整克隆历史。

```sh
node --test packages/engine/*.test.mjs plugins/body/*.test.mjs plugins/head/*.test.mjs apps/desktop/tests/*.test.mjs tools/distribution/*.test.mjs tools/performance/*.test.mjs packages/contracts/*.test.mjs tools/jetson/*.test.mjs tools/jetson-vision/*.test.mjs apps/desktop-v2/tests/*.test.mjs plugins/multiview/*.test.mjs tools/art-pipeline/*.test.mjs
```

## 两个宿主

两种宿主分别运行并保存各自状态。桌宠宿主管理窗口、托盘和独立陪伴，Tuber Studio 管理其 Agent 的身份、记忆、授权、对话和运营。

Windows 交互、进程树内存、共享引擎和 Jetson 视觉单测见 [2.0 P0 实测](evaluations/results/aqua-v2-p0.md)。旧版的进程内存、CPU、切换形态、隐藏和恢复见 [r5 实测记录](evaluations/results/desktop-r5.md)及[资源测量与对比工具](tools/performance/README.md)。

引擎通过插件接入角色图层、网格、姿势和互动。当前大肥鱼角色包可以在 Q 版与成熟版之间切换。两套动态演出使用 P1 女仆装母版及相应透明图层。工坊的衣橱继续管理服装选择，成熟版默认衣橱项为成女常服与玛丽珍鞋。P2 制作记录、宿主实测与剩余验收项见 [P2 与双宿主交付实测](evaluations/results/p2-hosts.md)。

## 运行

- **Windows 2.0 预览** 支持右键编辑、四角连续缩放和按实例切换形态。解压本机便携 ZIP 后双击 `AquaAvatar.exe`。构建与操作见[桌宠预览](apps/desktop-v2/README.md)。
- **Windows r5** 可从托盘打开桌宠管理，添加桌宠、切换形态、启用语音或恢复鼠标互动。从源码启动和重新打包见 [Windows 桌宠](docs/desktop.md)。
- **动作检视**：在仓库根目录运行 `node apps/viewer/serve.mjs`。用本机页面检查眼睑、视线、转头、触摸和尾巴运动。见 [动作检视](apps/viewer/README.md)。
- **Tuber Studio Pets**：从工坊的 Pets 入口使用已配置的角色和本地运行素材。运行模块导出和部署方式见 [运行包导出](tools/distribution/README.md)。

桌宠每个实例有自己的陪伴来源和授权。记录、外部发送和桌面状态感知默认关闭。工坊负责自己的登录和语音播放。见 [桌宠陪伴与授权](docs/companion.md)。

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
