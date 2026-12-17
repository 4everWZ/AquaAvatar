# Aqua Chibi 03 阅读动作

采用本机 `.local/sprite-build/q/aqua_q_master.blend`，复用获选的 03 发束、尾叶渐变与柔光。相机观看方向为 38°，角色在放书末段实际转身。所有帧使用 512 × 512 透明设计画布。读书、合书、放书均不可左右镜像。

03 全部动作、表情和道具共用 Cycles 种子 0、每像素 48 次采样。禁用动画种子、自适应采样和抖色。身体与书架先渲染至 1536 × 1536，再按覆盖率描边并缩至设计尺寸。眼睛、眉毛、虹膜和嘴型从 480 缩至 160 像素，刘海遮挡和虹膜移动区域按相同比例扩张。每格独立成图，不混合相邻时刻。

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

使用本机 Blender 5.3 的独立后台进程。下例用 `--batch candidate` 隔离中间帧与图集。请为每轮独立对照选用未占用的英数后缀，并在两次烘焙中保持一致。未指定后缀时，03 原始帧写入 `.local/sprite-build-03/q/`。模型和产物都保留在本机。书架先渲染，随后由批处理统一描边和缩放。

```powershell
blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P tools/art-pipeline/blender/check_q_reading.py
blender -b --factory-startup --disable-autoexec --python-exit-code 1 --threads 4 -P tools/art-pipeline/blender/bake_sprites.py -- --illustration --batch candidate --stage-stand
blender -b --factory-startup --disable-autoexec --python-exit-code 1 --threads 4 -P tools/art-pipeline/blender/bake_sprites.py -- --illustration --batch candidate
uv run --project tools/art-pipeline --locked --offline python -B tools/art-pipeline/pack_atlas.py --input .local/sprite-build-03-candidate/q/raw_frames --output-full .local/sprite-pack-03-candidate/full/q/sprite --lossless
Copy-Item -LiteralPath .local/sprite-build-03-candidate/q/props -Destination .local/sprite-pack-03-candidate/props -Recurse
node --test plugins/reading-attention/index.test.mjs
```

2026-12-17 本机验收覆盖上表 68 帧。检查指定的书、身体、后裙、尾部、双腿、鞋和托盘碰撞对，手掌至封面最近距离 1.084–1.634 mm。支撑脚在转身时保持不动，抬脚峰值 24 mm，鞋和尾叶相对设计高度的最大误差 0.049 mm。这些值针对当前模型。其余片段不在该碰撞检查内。

实际装配的 WebGL 回放位于本机 `.local/reviews/chibi-reading-03/`。`reading.png` 是单次播放的透明 APNG，使用模拟语音幅度。`gaze.png` 和 `motion.png` 分别用于核对视线、眨眼以及合书至待机的姿态。检查时尤其注意远眼与刘海遮挡、书脊落点、手掌撤离和最后一步的支撑脚。

## 检查单帧亮度变化

对两次同姿势烘焙的角色原始帧做时间对照。以下命令仅检查上述五个片段，去掉 `--clips` 和后续列表即可比较全包。上一版的原始帧单独保留在本机。

```powershell
uv run --project tools/art-pipeline --locked --offline python -B tools/art-pipeline/blender/check_q_flicker.py .local/sprite-build-03-walk-only/q/raw_frames .local/sprite-build-03/q/raw_frames --clips idle read read_in read_out put_book
```

每次取三帧，只统计两版中都满足条件的 3 × 3 不透明区域。前后帧亮度相差至多 4 级，邻域平均变化至多 4 级，邻域参考亮度跨度至多 32 级。以中间帧到两侧的较小亮度差，计算均方根和相差至少 8 级的像素次数。循环片段还比较首尾。该指标只筛查局部突变，快速掠过的手、衣褶或发束也可能触发。它不覆盖透明边缘、运行时合成的脸层和窗口移动。

本轮五个片段共有 1,093,172 个可比较的采样点。单帧突变从 43 次降到 7 次，亮度差均方根从 0.414 降至 0.338。剩余 7 处在合书和放书时出现，相差 8–9 级。本机 `.local/reviews/chibi-fixed-03/events.png` 逐行展示前、中、后三帧局部，`index.html` 可同步查看新旧图集。

全包 25 个动作共 2,934,661 个可比较的采样点，包含复用的 30 帧行走。单帧突变从 397 次降到 142 次，亮度差均方根从 0.589 降至 0.522。剩余突变中 76 次来自吃东西，放大后能看到发束高光和袜口附近的变化。逐动作数据保留在上述目录的 `sampling.txt`。另抽查 10 对相同姿势，包括合书到放书的接点，新图原始 RGBA 每通道最大相差 1 级。
