# Aqua Chibi 03 阅读动作

采用本机 `.local/sprite-build/q/aqua_q_master.blend`，复用获选的 03 发束、尾叶渐变与柔光。相机观看方向为 38°，角色在放书末段实际转身。所有帧使用 512 × 512 透明设计画布。读书、合书、放书均不可左右镜像。

## 分镜与交互

下表从第 1 帧起计。道具层在角色后面，共用同一画布坐标和缩放，单独切换。书架没有烘进角色命中轮廓。

| 片段 | 时序 | 手、脚与视线 | 道具层 |
|---|---|---|---|
| `read_in` | 4 帧，10 fps | 站立，双手举起已经打开的书 | `book-stand.png` |
| `read` | 12 帧，8 fps，循环 | 双手随书轻动。安静时看纸页，交谈时抬眼、张口，结束后回看纸页 | `book-stand.png` |
| `read_out` | 8 帧，10 fps | 书页和封面沿装订边合拢，左手保留接触 | `book-stand.png` |
| `put_book` | 28 帧，10 fps | 第 11 帧书落托盘，第 13 帧手掌移开。第 17–22 帧右脚迈步，第 23–28 帧左脚跟上。书原地不动 | `book-stand.png` |
| `idle` | 16 帧，5 fps，循环 | 回到正面，双脚与两片尾叶着地 | `book-rest.png` |

`read` 的眉眼、虹膜与口型有独立的 `reading` 视图。引擎收到听、思考、说话或语音幅度后，约 0.18 秒抬眼、约 0.32 秒回落。手动指定的注视优先。背景鼠标跟踪需标明 `ambient: true`。交谈不重置阅读计时。合书和放书用烘焙表情。活动调度、中断恢复和道具显隐由宿主负责。进入阅读时仍会直接切到斜侧面，没有从架上取书的动作。

## 在仓库根目录复验

使用本机 Blender 5.3 的独立后台进程。以下示例将图集写到单独的候选目录。模型和产物都保留在本机。书架先渲染，随后由批处理统一描边和缩放。

```powershell
blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P tools/art-pipeline/blender/check_q_reading.py
blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P tools/art-pipeline/blender/bake_sprites.py -- --illustration --stage-stand
blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P tools/art-pipeline/blender/bake_sprites.py -- --illustration
uv run --project tools/art-pipeline --locked --offline python -B tools/art-pipeline/pack_atlas.py --input .local/sprite-build-03/q/raw_frames --output-full .local/sprite-pack-03-candidate/full/q/sprite --lossless
Copy-Item -LiteralPath .local/sprite-build-03/q/props -Destination .local/sprite-pack-03-candidate/props -Recurse
node --test plugins/reading-attention/index.test.mjs
```

2026-12-17 本机验收覆盖上表 68 帧。检查指定的书、身体、后裙、尾部、双腿、鞋和托盘碰撞对，手掌至封面最近距离 1.084–1.634 mm。支撑脚在转身时保持不动，抬脚峰值 24 mm，鞋和尾叶相对设计高度的最大误差 0.049 mm。这些值针对当前模型。其余片段不在该碰撞检查内。

实际装配的 WebGL 回放位于本机 `.local/reviews/chibi-reading-03/`。`reading.png` 是单次播放的透明 APNG，使用模拟语音幅度。`gaze.png` 和 `motion.png` 分别用于核对视线、眨眼以及合书至待机的姿态。检查时尤其注意远眼与刘海遮挡、书脊落点、手掌撤离和最后一步的支撑脚。
