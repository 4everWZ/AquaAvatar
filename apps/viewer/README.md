# 动作检视

用 Node 24 在 Aqua Avatar 仓库根目录启动检视台。客户端和渲染资源均从本机读取。

```powershell
node apps/viewer/serve.mjs
```

打开 [动作检视](http://127.0.0.1:4186/)。页内可切换 Q 版和成熟版、暂停并定位时间、操控转头与眼睑等参数、触发互动。选择「透明棋盘」可以检查遮挡和图层边缘。「恢复自动」会释放动作参数的手动控制。

Windows 离线检视包完整解压后，双击 `start-viewer.cmd` 可在默认浏览器打开预览。启动窗口会显示实际使用的本机地址，关闭窗口即可停止检视台。

转头、俯仰、转身可独立调节，百分比表示该动作的输入量。打开[追视时序对照](http://127.0.0.1:4186/apps/viewer/benchmark.html?follow&rate=60)可自动比较左右方向和两个形态，使用受控帧钟对比同帧的中性与转向画面。结果中的 `onsetMs` 是眼睛、额发与腰带区域变化达到阈值的模拟时刻，衡量动画时序。输入延时和实际帧率需要另测。

默认使用本机 P1 目录下的运行图层。交付到另一个目录时，将 `AQUA_ASSET_DIR` 指向含 `q/png/01.png` 与 `mature/png/01.png` 等图层的目录。服务监听回环地址，按白名单提供页面、运行模块、十二张轻量版运行图层和下述检视素材。

### 成女多视角

将 `AQUA_CUBISM_SDK_DIR` 指向本机获授权的 PixiJS 7、Cubism Core、Cubism 4 播放器脚本目录，文件名依次为 `pixi.min.js`、`live2dcubismcore.min.js`、`cubism4.min.js`。将 `AQUA_CUBISM_MODEL_DIR` 指向 AquaFlow 的 `runtime` 目录，默认读取 `.local/multiview/runtime`。设置后启动检视台。脚本和模型均留在本机，轻量版不依赖它们。

点击页头「成女多视角」打开[胸像检视](http://127.0.0.1:4186/apps/viewer/multiview.html)。在预览区移动指针或触摸拖动。短扫只动眼睛，持续偏移后转头、转肩。「歪头笑」保持向左倾头看人的姿态。「自动演示」循环演示眼神、左右转头、回正和笑容。点击任一朝向进入手调，可拖动滑条逐步检查同一模型。系统要求减少动画时默认手调。百分数是参数输入量。详见[实测记录](../../evaluations/results/multiview-mature.md)。

### 双形态轻量版

[透明视图](http://127.0.0.1:4186/apps/viewer/index.html?embed=1) 可用于查看无控件的完整动作。附加 `form=mature` 选择成熟版。桌宠和工坊直接加载 `characters/dafeiyu/index.mjs` 的 `mountDafeiyu`，可通过 `assetBase` 或 `resolveAsset(form, filename)` 提供其本机图片。挂载返回的控制器支持更换形态、设置姿态和活动、互动、暂停、跳转与释放。

在 Tuber Studio 的「设置」里开启「显示角色宠物」，回到「对话与脉冲」，点宠物旁的「角色包」，通过「选择角色包目录」选择解压后的 `rig-assets` 文件夹。「暂停动态」「恢复动态」控制当前浏览器里的动画。移除素材时用「移除角色包」并确认。

在 [浏览器帧时](http://127.0.0.1:4186/apps/viewer/benchmark.html) 点击「开始测量」，窗口需容纳四个 304 × 420 CSS 像素的实例并保持标签页在前台。每档 1、2、4 个实例各预热 30 秒、记录 60 秒，重复三轮。下载的 JSON 保留每个实例的原始帧间隔和健康状态，P95 采用升序第 `ceil(0.95 × n)` 项。附加 `form=mature` 测成熟版。可用 [短样本](http://127.0.0.1:4186/apps/viewer/benchmark.html?warmup=1&seconds=5&rounds=1) 检查运行环境，正式宿主验收用各自的实际运行入口。
