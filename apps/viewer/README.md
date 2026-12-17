# 动作检视

用 Node 24 在 Aqua Avatar 仓库根目录启动检视台。客户端和渲染资源均从本机读取。

```powershell
node apps/viewer/serve.mjs
```

打开 [动作检视](http://127.0.0.1:4186/)。页内可切换 Q 版和成熟版、暂停并定位时间、操控转头与眼睑等参数、触发互动。选择「透明棋盘」可以检查遮挡和图层边缘。「恢复自动」会释放动作参数的手动控制。

## 本地精灵包

打开[本地精灵包](http://127.0.0.1:4186/apps/viewer/sprites.html)，直接选择一个形态的 `sprite` 目录，例如 `.local/sprite-pack/full/q/sprite`。目录第一层需有 `manifest.json` 和清单列出的全部图集。支持 `q` 和 `mature`，可省略尾部热区。选择动作可连播或暂停逐帧检视。也可选择发行目录的 `characters/drop-demo`。声明 `character` 的包按[桌宠契约](../../packages/contracts/desktop-pack.mjs)验证，Lite 只用于预览。

检视页沿用引擎的精灵清单校验与行为、渲染插件，单独检查图集尺寸和待机首帧。新包加载失败时保留原画面与播放进度。文件仅在当前页读取，刷新页面后需重选。此入口不上传、不安装，也不会替换桌宠或工坊的角色包。

## 动作审阅

默认读取 `.local/rig-assets`。Mature 与桌宠共用 `mature/png/folded.png`，手动滑杆只开放视线控制。下列睡前工具用于审阅新稿和合成分镜。

离线模板 [bedtime-playback.html](bedtime-playback.html) 读取和关键帧页相同的 `frames.js`，额外使用每帧的正数 `durationMs` 及 `segment`（`turn`、`sit`、`tail` 或 `null`）。分段包含首尾关键帧。所有图片解码完成后才开始计时，切换画面保持原比例。

离线模板 [keyframes.html](keyframes.html) 与本机 `frames.js` 放在同一目录。后者用 `window.AQUA_FRAMES` 提供有序数组，各项包含 `id`、`title`、`note`、相对图片路径 `file` 和可空的提示词路径 `prompt`。地址末尾加 `#sheet` 可查看四列排版。图片和分镜数据只在本机使用。

打开 [15 秒分层样片](http://127.0.0.1:4186/apps/viewer/bedtime.html)。这条入口只用仓库内的合成图形和[共用分镜](../../packages/contracts/bedtime.json)，无需私有素材或 Jetson。近景和全景共用同一条时间线，拖动进度条或点动作名可逐段查看。

1. 点「捧书回应」查看表情和口型，回应结束后停在阅读态。
2. 展开全景，先点床确认未命中。再点「选择家具」，点床或「邀请休息」试播合书至入睡。按 Esc 可在点选前取消。
3. 进入「安睡」后分别点脸、被子和背景，观察底部命中反馈。浏览器用角色画布扣除被面前景后的透明度判断。家具操作只控制样片，不会写入桌宠存档。原生跨窗口穿透另行验收。

在仓库根目录执行 `node --test apps/viewer/*.test.mjs` 可核对镜头坐标、书本归属和选择模式。

## 动作检视与追视

Chibi 核对眼、头、躯干的响应顺序。Mature 常驻站姿只让眼睛追视，头与躯干保持稳定。打开[追视时序对照](http://127.0.0.1:4186/apps/viewer/benchmark.html?follow&rate=60)可自动比较左右方向和两个形态，使用受控帧钟对比同帧的中性与转向画面。结果中的 `onsetMs` 是眼睛、额发与腰带区域变化达到阈值的模拟时刻，衡量动画时序。输入延时和实际帧率需要另测。

可用 `AQUA_ASSET_DIR` 指定本机素材目录。回环服务按图层名提供 Chibi 的 `q/png/01.png` 至 `06.png` 和 Mature 的 `mature/png/folded.png`。

[透明视图](http://127.0.0.1:4186/apps/viewer/index.html?embed=1) 可用于查看无控件的完整动作。附加 `form=mature` 选择成熟版。桌宠与检视台使用 `characters/dafeiyu/local.mjs` 的 `mountLocalDafeiyu`，工坊使用共享包的 `mountDafeiyu`，可通过 `assetBase` 或 `resolveAsset(form, filename)` 提供其本机图片。挂载返回的控制器支持更换形态、设置姿态和活动、互动、暂停、跳转与释放。

在 Tuber Studio 的「设置」里开启「显示角色宠物」，回到「对话与脉冲」，点宠物旁的「角色包」，通过「选择角色包目录」选择解压后的 `rig-assets` 文件夹。「暂停动态」「恢复动态」控制当前浏览器里的动画。移除素材时用「移除角色包」并确认。

在 [浏览器帧时](http://127.0.0.1:4186/apps/viewer/benchmark.html) 点击「开始测量」，窗口需容纳四个 304 × 420 CSS 像素的实例并保持标签页在前台。每档 1、2、4 个实例各预热 30 秒、记录 60 秒，重复三轮。下载的 JSON 保留每个实例的原始帧间隔和健康状态，P95 采用升序第 `ceil(0.95 × n)` 项。附加 `form=mature` 测成熟版。可用 [短样本](http://127.0.0.1:4186/apps/viewer/benchmark.html?warmup=1&seconds=5&rounds=1) 检查运行环境，正式宿主验收用各自的实际运行入口。
