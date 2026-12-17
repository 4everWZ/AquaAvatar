# Mature 捧书与站姿立绘

`readingPortraitPlugin` 实现共享引擎的 rig v1 协议。它只持有立绘贴片、局部网格及绘制资源，活动状态和时间由宿主提供。房间、家具、投影阴影和菜单由宿主分别处理。角色画布应保持透明，以便宿主按实际轮廓做鼠标命中。

## 装配

```js
import { loadReadingPortrait } from './plugins/reading-portrait/index.mjs'

const actor = await loadReadingPortrait(baseUrl, { signal })
// 每帧先由宿主清空角色画布，再设置近景或宽景变换。
ctx.save()
ctx.translate(seatX, seatY)
ctx.scale(scale, scale)
ctx.translate(-actor.anchor[0], -actor.anchor[1])
const state = actor.draw(ctx, { seconds, speaking, speech, thinking, gazeX, gazeY })
ctx.restore()
// 离开场景时调用 actor.dispose()
```

- `baseUrl` 为本地包目录。`loadReadingPortrait` 读取 `manifest.json` 及完整的 PNG 集合，缺件或尺寸不符即拒绝加载。取消请求会停止其余加载。`dispose()` 释放 GPU 资源及加载器持有的图像。
- 离线内嵌预览可用 `createReadingPortrait(manifest, decodedImagesById)`，传入按层 ID 索引的对象或 `Map`。调用方保留图像所有权。两条路径都调用 `validateReadingManifest`。
- `width`、`height`、`anchor` 使用原图像素。锚点落在人物与坐垫的接触面。`draw` 沿用调用方变换，返回当帧 `eyes`、`mouth` 与 `renderer`。时间单位是秒。`speech` 在 0 到 1 之间，显式 0 保持合嘴。`viseme` 优先于 `speech`。仅给 `speaking` 时使用带短停顿的合成节拍。
- `blink` 可显式指定闭眼程度。`still` 停止发尾、鲸尾与自动眨眼，仍可选表情。对话、倾听或明显移开视线时可切至 `eyes_up`。默认姿态始终捧书，手、书和身体固定。

## 分层与运动

本地包格式为 `aqua-reading-portrait` v1。`layers` 从后向前绘制，每层用 `id`、`file` 以及设计画布中的 `rect: [x,y,width,height]` 注册。`body` 自带静态读书表情。五种局部覆盖层为 `eyes_closed`、`eyes_half`、`eyes_up`、`mouth_small`、`mouth_open`。眼睛和嘴每处同时只绘制一个贴片。

从整幅插画拆层时，可在清单顶层添加 `scene`。其中 `width` 和 `height` 是房间原图的像素宽高，单边不超过 4096。`origin` 是人物透明画布左上角在房间中的整数坐标。人物画布必须完全落在房间内，单边不超过 2048。`anchor`、`rect`、`path` 和 `ground` 均相对人物画布。`actor.scene` 提供给宿主用于原位叠放，镜头等比变换所有图层。背景已有接触阴影，宿主无需再绘制。省略 `scene` 时桌宠沿用旧包的坐垫定位与投影。

`back_hair`、`front_hair` 和 `tail` 使用全局像素的 `path`，从固定根部向末梢排列 2–8 个关节。发束可带单个下划线后缀。长发根部上方的头发和刘海固定，发梢沿关节链滞后摇动。接地鲸尾另带 `ground`，末两个关节标记尾柄收窄处和分叉处。两叶随同一横截面运动，所有顶点高度固定，末端与尾根都保持接触。WebGL 2 不可用时降级为 Canvas 2D，保留表情切换，接地尾和包含头顶的发层保持静止。

## 透明小景

已装配的清单可包含 `nook: "nook.png"`，加载后由 `hasNook` 指明。小景底图须带透明通道，与 `room.png` 尺寸一致。两者共用同一组阅读图层。小景使用完整取景，底图保持点透。未提供小景的旧包仅显示人物，打开房间设置后仍可使用原房间。

## 桌面站姿

桌宠和检视台通过 `mountLocalDafeiyu` 读取 `mature/png/01.reading.json`。标记 `{"format":"aqua-standing-portrait","apiVersion":1}` 启用独立的 `standingPortraitPlugin`。旧版尾层标记和未知版本会被拒绝。无标记素材继续走原装配，精灵包仍优先。Tuber Studio 沿用 `mountDafeiyu`。

六张 PNG 共享 1664 × 2496 透明画布，取材自同一张正面站姿。新标记增加 `"pose":"upright"`，双眼中心在 `(583,329)` 和 `(687,329)`。省略该字段沿用旧版眼位。引擎只保留注册区域，按原位置绘制。进入站姿后不再加载额外的头部插件。

| 文件 | 图层内容 | 保留区域 `[x, y, 宽, 高]` |
| --- | --- | --- |
| `01.png` | 裙后鲸尾 | `[528, 1440, 752, 992]` |
| `03.png` | 完整主体，含头发、睁眼和合嘴 | `[176, 0, 960, 2448]` |
| `02.png`、`06.png` | 闭眼、半闭眼 | `[464, 224, 336, 248]` |
| `04.png`、`05.png` | 小口型、张嘴 | `[464, 224, 336, 248]` |

两种立绘共用眨眼和口型选择规则。站姿的追视限于双眼，左右发梢轻摆，躯干和脚保持原位。鲸尾在主体后绘制，仅在小腿下方至分叉前的空隙中轻微横移，尾根与两片尾叶固定。触摸判定先检查前景遮挡，再判断是否点中了尾巴。

运行 `node --test plugins/reading-portrait/*.test.mjs apps/desktop-v2/tests/*.test.mjs` 验证插件与本地装配。
