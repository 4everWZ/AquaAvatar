# Chibi 06 尾部重建与步行小样

本机参考为 `.local/source-assets/tail-06/chibi.png` 的 Q 版五视图和下排尾部特写。沿用 05 的头身、卷发、鳍耳、袖口、裙摆、鞋袜，保留 03 母版、05 工作本与现有动作包。当前只验证站姿和步行。

## 本机成果

输出目录为 `.local/reviews/tail-06/chibi/`，图片直接从本机 Blender 渲染。

- `front.png`、`angle.png`、`side.png`、`back-angle.png`、`rear.png` 是同一站姿的 0°、45°、90°、135°、180° 水平正交视图，1536 × 1536 透明底，Cycles 48 样本。原有接地阴影平面在水平视图里几乎不可见。
- `chibi.blend` 是可编辑站姿副本。尾巴对象沿用 `Aqua Q reference caudal skin`，新网格为 `Q06 | continuous caudal sweep`，旧尾已隐藏。步行由脚本逐帧解算，工作本中没有整圈时间线。修改副本时请先另存，重跑静帧会更新同名文件。
- `motion/00.png` 至 `29.png` 是一秒 30 帧的 512 × 512 透明序列，沿用 05 的 52° 正交机位与 2.4° 俯角，可见极淡的脚下接触影。源帧在 `motion-source/`，1152 × 1152、32 样本，锁定种子 0。`motion-sheet.png` 为逐格总览，`geometry.json` 包括第 30 格的闭环验证。

## 形态与检查

21 条截面经平滑插值形成连续的水滴形尾柄、收腰和两片高拱尾叶。上下两面在同一条双弧边界合并，网格共 25,729 个顶点。参考图里收腰宽约占叶展的 17%，缺口高度约占 9–10%。本模型控制截面约为 82 毫米和 494 毫米，缺口离地 47.3 毫米。背面钴蓝、腹白、天蓝边缘、顺弧线和收尖高光写入静止网格的顶点颜色，随网格变形。

原后裙裁切会删去部分后袜。当前在副本内改为露出完整小腿，增加腰封、后裙内衬与下摆，抬高蝴蝶结结心。步行时尾根对齐结心下沿，横向修正限在裙口上部。尾叶向后留出鞋跟空间，横摆约 ±9 毫米，降低大幅甩动。

- 复开工作本检查贴图和静止网格，复验 30 格及闭环的脚底、尾叶接地、双腿、鞋、手臂、裙摆、腰封、缎带、尾部自交和分叉法线。受检部位未见穿插。背面取样法线 Z 最低 0.416，腹面最高 −0.550，接地误差低于 0.001 毫米。该值是世界空间离地高度，屏幕上的脚底仍保留俯角产生的纵向位移。
- 近远尾尖在步行视角的投影高度差约 5.35 像素。第 08 格后脚挡住部分近侧尾叶，双脚交错时两只鞋在屏幕上也有重叠。正面和前斜角看到的主要是浅色腹面，背面更易辨认缺口。发束、五官、手势与原图仍有差异。

## 复现

在仓库根目录使用本机 Blender 5.3 和美术管线锁文件。先看小样，再输出工作本与步行。只检查步行几何时用 `--check` 替代 `--motion`。

```powershell
$flags = @('-b','--factory-startup','--disable-autoexec','--python-exit-code','1','--threads','3','-P','tools/art-pipeline/blender/q_tail_06.py','--')
blender @flags --draft
blender @flags --views
blender @flags --verify-saved
blender @flags --motion
uv run --project tools/art-pipeline --locked --offline python -B tools/art-pipeline/blender/q_tail_06_review.py
```
