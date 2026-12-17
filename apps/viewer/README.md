# 动作检视

用 Node 24 在 Aqua Avatar 仓库根目录启动检视台。客户端和渲染资源均从本机读取。

```powershell
node apps/viewer/serve.mjs
```

打开 [动作检视](http://127.0.0.1:4186/)。页内可切换 Q 版和成熟版、暂停并定位时间、操控转头与眼睑等参数、触发互动。选择「透明棋盘」可以检查遮挡和图层边缘。「恢复自动」会释放动作参数的手动控制。

## 睡前时光

**Mature 连续播放。** 双击本机 `.local/bedtime/mature/v2/index.html`。可循环全片或单独检查转身、坐床沿、收尾上床。空格暂停和继续，左右键逐帧，进度条可拖动。`review.html` 支持并排审图与查看提示词。`Aqua-Mature-Bedtime-v2.mp4` 使用同一份时长表。见 [V2 连播记录](../../evaluations/results/mature-bedtime-v2.md)。

离线模板 [bedtime-playback.html](bedtime-playback.html) 读取和关键帧页相同的 `frames.js`，额外使用每帧的正数 `durationMs` 及 `segment`（`turn`、`sit`、`tail` 或 `null`）。分段包含首尾关键帧。所有图片解码完成后才开始计时，切换画面保持原比例。

**Mature 关键帧审阅。** 在本机打开 `.local/bedtime/mature/v1/index.html`，可用方向键逐帧查看、并排对比相邻画面或切到纵览。点击画面打开原图。阅读原画之后的每帧都附生成提示词。画面说明及待补动作见 [V1 审图记录](../../evaluations/results/mature-bedtime-v1.md)。

离线模板 [keyframes.html](keyframes.html) 与本机 `frames.js` 放在同一目录。后者用 `window.AQUA_FRAMES` 提供有序数组，各项包含 `id`、`title`、`note`、相对图片路径 `file` 和可空的提示词路径 `prompt`。地址末尾加 `#sheet` 可查看四列排版。图片和分镜数据只在本机使用。

打开 [15 秒分层样片](http://127.0.0.1:4186/apps/viewer/bedtime.html)。这条入口只用仓库内的合成图形和[共用分镜](../../packages/contracts/bedtime.json)，无需私有素材或 Jetson。近景和全景共用同一条时间线，拖动进度条或点动作名可逐段查看。

1. 点「捧书回应」查看表情和口型，回应结束后停在阅读态。
2. 展开全景，先点床确认未命中。再点「选择家具」，点床或「邀请休息」试播合书至入睡。按 Esc 可在点选前取消。
3. 进入「安睡」后分别点脸、被子和背景，观察底部命中反馈。浏览器用角色画布扣除被面前景后的透明度判断。家具操作只控制样片，不会写入桌宠存档。原生跨窗口穿透另行验收。

在仓库根目录执行 `node --test apps/viewer/*.test.mjs` 可核对镜头坐标、书本归属和选择模式。

## 动作检视与追视

Windows 离线检视包完整解压后，双击 `start-viewer.cmd` 可在默认浏览器打开预览。启动窗口会显示实际使用的本机地址，关闭窗口即可停止检视台。

转头、俯仰、转身可独立调节，百分比表示该动作的输入量。打开[追视时序对照](http://127.0.0.1:4186/apps/viewer/benchmark.html?follow&rate=60)可自动比较左右方向和两个形态，使用受控帧钟对比同帧的中性与转向画面。结果中的 `onsetMs` 是眼睛、额发与腰带区域变化达到阈值的模拟时刻，衡量动画时序。输入延时和实际帧率需要另测。

当 `.local/rig-assets` 下存在已配准的六层站姿标记时，检视台与桌宠使用同一套站姿和接地鲸尾，Mature 禁止整图转身。没有标记的旧环境沿用本机 P1 图层。可用 `AQUA_ASSET_DIR` 显式指定含 `q/png/01.png` 与 `mature/png/01.png` 等图层的目录。服务监听回环地址，只提供检视台、运行模块、十二张运行图层和经校验的站姿标记。正式捧书的独立预览生成方式见[桌宠说明](../desktop-v2/README.md)。

[透明视图](http://127.0.0.1:4186/apps/viewer/index.html?embed=1) 可用于查看无控件的完整动作。附加 `form=mature` 选择成熟版。桌宠和工坊直接加载 `characters/dafeiyu/index.mjs` 的 `mountDafeiyu`，可通过 `assetBase` 或 `resolveAsset(form, filename)` 提供其本机图片。挂载返回的控制器支持更换形态、设置姿态和活动、互动、暂停、跳转与释放。

在 Tuber Studio 的「设置」里开启「显示角色宠物」，回到「对话与脉冲」，点宠物旁的「角色包」，通过「选择角色包目录」选择解压后的 `rig-assets` 文件夹。「暂停动态」「恢复动态」控制当前浏览器里的动画。移除素材时用「移除角色包」并确认。

在 [浏览器帧时](http://127.0.0.1:4186/apps/viewer/benchmark.html) 点击「开始测量」，窗口需容纳四个 304 × 420 CSS 像素的实例并保持标签页在前台。每档 1、2、4 个实例各预热 30 秒、记录 60 秒，重复三轮。下载的 JSON 保留每个实例的原始帧间隔和健康状态，P95 采用升序第 `ceil(0.95 × n)` 项。附加 `form=mature` 测成熟版。可用 [短样本](http://127.0.0.1:4186/apps/viewer/benchmark.html?warmup=1&seconds=5&rounds=1) 检查运行环境，正式宿主验收用各自的实际运行入口。
