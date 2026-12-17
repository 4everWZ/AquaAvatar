# Chibi 05 立绘细节试片

只对照 Chibi 的 Q 版设计页、结构页和透明立绘。取 03 步行第 22 格（从零计），在固定姿态上对照 04 收尖版和 05。两版都用正交相机，方位为 0° 和 52°，俯角均为 2.4°。沿用 03 的 1536 像素透明底、48 样本和种子 0。03 原画面另列，原机位水平，不能把它与 05 间的全部差别归给模型。

## 本机输出

文件保留在 `.local/reviews/chibi-detail-05/`。

- `compare.png` 上排按可见轮廓对齐 Q 立绘和 05 正面。以透明度大于 80/255 为准，均高 380 像素。下排是 03、04、05 同一格。
- `detail.png` 对照鳍耳内衬、卷发、袖口和鞋袜。左列取立绘及设计页局部，中右两列直接裁切同一范围的原尺寸渲染。
- `desktop.png` 在深底等宽 320 像素画布上比较三版。透明图见 `before/` 和 `after/` 的 `front.png`、`angle.png` 及对应的 `-512.png`。
- `aqua-q05-study.blend` 是可编辑的定格副本。04 尾部变形已经写入当前姿态的网格并停用对应骨骼修改器。动作包与母版保持原样。

## 改动与边界

- 在原发束上加 `Q05 curl and volume` 形态键，拓宽呆毛开口、侧发和发梢。高光和蓝青渐变使用静止网格上的顶点属性，避免转头时依赖画面坐标。
- 鳍耳白褶、袜口为四个有厚度的独立网格，分别跟随鳍耳和小腿骨骼。扩大鞋侧金色蝴蝶结。用 `Q05 sleeve ease` 收回袖料，袖口装饰同步回退 23 毫米，保留手指和骨长。
- 衬裙与滚边在下缘最多收窄 3.8%、上提 12 毫米。给小腿和肤色回暖，保持原有脸型和表情。相比立绘，脸和瞳仍偏小，裙边金纹偏直，手势、袖口内侧和小腿上的零星色斑还需细修。
- 保存后重新打开，检查贴图、四处绑定、形态键、原步态的支撑与碰撞，以及收尖后背腹法线与分叉。该格双足承重，接地最大误差 0.049 毫米，背面法线最低 Z 为 0.289，腹面最高 Z 为 −0.409，分叉深度 96.1 毫米，斜侧叶尖纵向投影差 2.99 像素。阅读遮挡和其他动作尚未验证。

## 斜侧步行

- `walk/00.png` 至 `walk/29.png` 为一秒 30 帧的 512 × 512 透明序列，保留原步频。每格均从骨骼施加姿态，再单独计算收尖和受力变形。渲染原图保存在 `walk-source/`，逐格索引见 `walk-sheet.png`。
- `walk-geometry.json` 记录 30 个姿态和第 30 格闭环复验。每格检查支撑脚、双腿、双鞋、尾部与皮肤和裙摆、手臂与裙摆之间的交叉，复核分叉方向。额外检查了两侧袜口和对侧小腿、鞋的三角面，未见穿插。整圈最大接地误差 0.049 毫米，尾叶背面法线最低 Z 为 0.280，腹面最高 Z 为 −0.396。分叉深度 90.94–99.05 毫米，近远叶尖的纵向投影差为 1.55–3.39 像素。
- 第 08 格后脚遮住尾柄一小段，第 16 格双鞋投影重叠，远侧手在裙边后方时暂被遮住。扣除步行位移后，支撑脚在 512 像素画布上的水平漂移小于 0.01 像素，纵向仍有约 1.86 像素的移动。正式接入时需复核纵向落脚观感。

## 复现

从仓库根目录使用本机 Blender 5.3 后台运行。需已有 Q 母版、03 帧、本机参考清单、立绘以及本机中文字体。重新生成会更新上述工作本和试片，手动编辑时请另存副本。只复验现有工作本时，在第一条命令末尾加 `-- --verify-only`，无需重新渲染。

```powershell
blender -b --factory-startup --disable-autoexec --python-exit-code 1 --threads 3 -P tools/art-pipeline/blender/q_detail_study.py
uv run --project tools/art-pipeline --locked --offline python -B tools/art-pipeline/blender/q_detail_review.py
```

只生成斜侧步行时，使用以下两条命令。此分支不写入定格工作本和原有对照图。

```powershell
blender -b --factory-startup --disable-autoexec --python-exit-code 1 --threads 3 -P tools/art-pipeline/blender/q_detail_study.py -- --walk
uv run --project tools/art-pipeline --locked --offline python -B tools/art-pipeline/blender/q_detail_review.py --walk
```
