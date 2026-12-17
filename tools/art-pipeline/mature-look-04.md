# Mature 原模型的插画光试验

在仓库根目录用 Blender 5.3 后台运行。脚本只读取本机 `.local/source-assets/blender/Aqua_成熟版.blend`，在内存中修改并渲染。不会保存工程或替换桌宠资源。

```powershell
blender -b --factory-startup --disable-autoexec --python-exit-code 1 --threads 3 -P tools/art-pipeline/blender/mature_look.py -- --compare --height 1080 --samples 10 --views full face rear side
```

输出在 `.local/reviews/mature-look-04/`。每个视角的 `original-*.png` 与 `study-*.png` 使用同一姿态、105 mm 透视相机、Cycles CPU 和透明背景。再次运行会替换所选视角的同名图。省略 `--compare` 只出试验版。

## 在动作实验里复用

在后台打开原模型，将本目录下的 `blender/` 加入模块搜索路径。在静止姿态调用一次，随后再驱动动作和相机。

```python
from mature_look import apply_look
apply_look(bpy.context.scene)
```

原模型的主要贴图通过自发光输出。试验版沿表面法线计算偏左前上方的明暗分区，发丝、腮红和尾叶反光绑定到静止顶点。保留原贴图、金线、表情键和尾巴骨骼。中央刘海向上收约 10 mm，后脑丝带向头发内收 14 mm。复用现有的法线与材质边界描线合成器。接口保留当前相机、动作和帧号，会替换场景合成器和材质通道编号。需要单独输出其他通道时另开进程。

## 尾巴审查

按[两张原始设定](../../docs/mature-art.md)核对背腹、轮廓和叶尖。原模型的 `Aqua Mature | Pelvis-to-flukes` 是单个封闭网格，17,502 顶点、35,000 个三角面。尾部顶点组从 hips 接至 Aqua_caudal_01–07，再分为 Aqua_fluke.L 和 Aqua_fluke.R。该网格没有 UV，颜色取自顶点属性与过程节点。

首帧检查发现尾根在骨盆处存在自相交。用 BVH 比较不共享顶点的三角面，求值后的相交对全部位于世界高度 0.886–0.996 m。尾叶区域此次未检出叠层。这个结果只覆盖源模型的首帧。

在原模型上，分叉中线的后缘约为 Y 0.343 m，两侧后缘在 X ±0.14 m 处达到 Y 0.411 m。X 0.133 m、Y 0.27 m 处上下表面相距约 11 cm。侧面看叶尖偏厚且圆，侧后方看两侧展开不足。试验保留这部分原始形体，后续塑形时应重新检查尾根自相交、分叉朝向、支撑与转身时的透视。近看还需复核手指重叠、肩袖接缝和头饰贴合。
