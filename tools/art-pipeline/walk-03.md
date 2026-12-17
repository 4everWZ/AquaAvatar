# Aqua Chibi 03 散步制作单

采用[阅读动作](reading-03.md)的同一份本机模型、03 发束渐变与柔光。只重烘行走循环。相机从 38° 调至 52°，让两鞋在原有步长下分开，后脚也给尾柄留下空间。进入与退出散步仍直接切换视角，没有独立的转身过渡。

| 观察项 | 旧循环 | 新循环 |
|---|---|---|
| 原生姿势 | 12 帧，12 fps | 30 帧，30 fps |
| 单轮时长与路程 | 1 秒，两步共 114 设计像素 | 1 秒，两步各 57 设计像素 |
| 每步支撑 | 旧画面手工标点，按格变速 | 同一脚在半轮内反向移动，支撑点随相机投影导出 |
| 头骨上下位移范围 | 约 4.27 设计像素 | 1.766 设计像素 |
| 交接 | 第 4、10 帧 | 第 8、23 帧，双鞋同时着地 |

首格从右脚支撑、左脚经过开始。每次换脚后骨盆先下沉，再向支撑腿移重。胸部与骨盆反向转动，肘、腕和发梢稍后跟随。两片尾叶沿地面拖后。下蹲量分摊到尾根前三节，裙褶与提膝分开解算。背面衣摆裁剪在骨骼变形前执行，避免误删迈向身后的袜子。离开该动作时恢复模型原有的修改器顺序。

## 第二轮调整

首版 30 帧的肩臂旋转互相抵消，远侧手腕几乎停在裙边。现在先放低上臂，再做前后摆动。两手腕相对骨盆的水平活动范围由 5.66、15.47 提高至 40.69、47.84 设计像素。骨盆和胸部的水平转角范围分别为 11°、13°。头部反向补偿，避免视线跟随肩膀来回摆。

行走先采用 1536 × 1536、每像素 48 次固定采样，关闭抖色和自适应采样。对材质与法线产生的内描线覆盖率做柔化，外轮廓使用连续透明度。每个姿势独立渲染，最后缩到 512 × 512。现已将这套处理扩展至 03 全部动作、脸层和道具，保留第二轮行走的 30 个原始姿势和落脚数据。全包检查方法见[阅读动作](reading-03.md#检查单帧亮度变化)。

本机固定第 16 帧姿势，分别以种子 21、93 重渲染，合成到同一浅色底后比较两次结果。旧设置在成品尺寸的轮廓区域 RGB 差值均方根均值为 4.29，新设置为 0.89。全画面亮度差大于 8 个灰阶的像素由 755 降到 10。该对照只衡量采样引起的差异。窗口取整、缩放和实际显示节奏仍需单独观察。

## 重烘与核对

从仓库根运行。下面的增量命令复用已完成的 03 全量原始帧和已缓存的脸部视图。新目录首次制作时先按[完整流程](reading-03.md)渲染，无须使用增量参数。

```powershell
blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P tools/art-pipeline/blender/check_q_walk.py
blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P tools/art-pipeline/blender/check_q_reading.py
blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P tools/art-pipeline/blender/bake_sprites.py -- --illustration --reuse-face --clips walk
uv run --project tools/art-pipeline --locked --offline python -B tools/art-pipeline/pack_atlas.py --input .local/sprite-build-03/q/raw_frames --output-full .local/sprite-pack-03-candidate/full/q/sprite --lossless
```

2026-12-17 本机复验覆盖全部 30 个姿势与下一轮第一格。地面基准误差最大 0.049 mm，支撑鞋底实测中心漂移最大 0.286 设计像素。检查左右腿鞋、尾部与鞋、皮肤、三层裙摆的指定碰撞对，并核对手指、袖口与裙摆。最终包保留 28 帧放书动作，行走仅用一张无损 WebP。全包共 25 个动作、268 帧。

本机 `.local/reviews/chibi-walk-03/index.html` 可切原速、半速、左右方向与逐帧。`compare.html` 同步回放调整前后两版，`noise.png` 显示同姿势采样差异。另有带固定标尺的双向回放 `walking.png` 和分镜 `sheet.png`。预览使用实际图集及桌宠编译出的普通步态计划。桌面窗口调度、打断与边缘限制另行实测。
