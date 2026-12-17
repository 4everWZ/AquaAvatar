# Mature 捧书立绘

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

## 桌面备用站姿

复现旧版站姿时，使用 alpha.6 的读书包，在仓库根执行 `uv run --project tools/art-pipeline --locked python -B tools/art-pipeline/standing_tail.py`。工具等比配准厚尾，写入本地 `.local/rig-assets/mature/png/01.png` 和 `01.reading.json`，拒绝覆盖没有匹配标记的已有素材。工具按成年站姿检查骨盆位置、尾长、叶展与接地。设计画布由 1024 × 1536 等比放大到 1664 × 2496，画幅内不翻转双叶。

桌面宿主仅在此包带 `aqua-standing-tail` v1 标记时选用 `standingBodyPlugin` 和原有头部插件。整套姿态共同平移以容纳完整双叶，躯干和头部不做转身。Tuber Studio 的装配和外部素材保持独立。

运行 `node --test plugins/reading-portrait/*.test.mjs` 验证插件。运行 `uv run --project tools/art-pipeline --locked python -B -m unittest discover -s tools/art-pipeline/tests -p test_standing_tail.py` 验证站姿配准及覆盖保护。
