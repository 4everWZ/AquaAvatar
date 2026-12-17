# Aqua Chibi 03 散步制作单

采用[阅读动作](reading-03.md)的同一份本机模型、03 发束渐变与柔光。只重烘行走循环。相机从 38° 调至 52°，让两鞋在原有步长下分开，后脚也给尾柄留下空间。进入与退出散步仍直接切换视角，没有独立的转身过渡。

| 观察项 | 旧循环 | 新循环 |
|---|---|---|
| 原生姿势 | 12 帧，12 fps | 30 帧，30 fps |
| 单轮时长与路程 | 1 秒，两步共 114 设计像素 | 1 秒，两步各 57 设计像素 |
| 每步支撑 | 旧画面手工标点，按格变速 | 同一脚在半轮内反向移动，支撑点随相机投影导出 |
| 头骨上下位移范围 | 约 4.27 设计像素 | 1.948 设计像素 |
| 交接 | 第 4、10 帧 | 第 8、23 帧，双鞋同时着地 |

首格从右脚支撑、左脚经过开始。手臂反向摆动，发梢和耳鳍跟随。两片尾叶沿地面拖后。下蹲量分摊到尾根前三节，裙褶与提膝分开解算。背面衣摆裁剪在骨骼变形前执行，避免误删迈向身后的袜子。离开该动作时恢复模型原有的修改器顺序。

## 重烘与核对

从仓库根运行。下面的增量命令复用已完成的 03 全量原始帧和已缓存的脸部视图。新目录首次制作时先按[完整流程](reading-03.md)渲染，无须使用增量参数。

```powershell
blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P tools/art-pipeline/blender/check_q_walk.py
blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P tools/art-pipeline/blender/check_q_reading.py
blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P tools/art-pipeline/blender/bake_sprites.py -- --illustration --reuse-face --clips walk
uv run --project tools/art-pipeline --locked --offline python -B tools/art-pipeline/pack_atlas.py --input .local/sprite-build-03/q/raw_frames --output-full .local/sprite-pack-03-candidate/full/q/sprite --lossless
```

2026-12-17 本机复验覆盖全部 30 个姿势与下一轮第一格。地面基准误差最大 0.049 mm，支撑鞋底实测中心漂移最大 0.313 设计像素。左右腿鞋、尾部与鞋、皮肤、三层裙摆指定碰撞对通过。阅读、放书与待机 68 帧检查通过。最终包保留 28 帧放书动作，行走仅用一张 2008 × 1538 的无损 WebP。全包共 25 个动作、268 帧。

本机 `.local/reviews/chibi-walk-03/index.html` 可切原速、半速、左右方向与逐帧。另有带固定标尺的双向回放 `walking.png` 和分镜 `sheet.png`。预览使用实际图集及桌宠编译出的普通步态计划。桌面窗口调度、打断与边缘限制另行实测。
