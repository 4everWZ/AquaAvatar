# Mature 04 · 闻声回望

打开本机 `.local/reviews/mature-tail-04/index.html`。左侧 75 帧为透视镜头，右上是同一静止姿态下原版和新版的正交对照，右下同步显示透视帧中的腿与尾。动作在第 7 帧左右开始，眼睑、颈肩、发梢和尾叶依次跟随，第 31–47 帧点头，最后收势。它是独立的一次回应。嘴形预先设定，没有接入语音或桌宠。

## 怎么改

- 按[原设与获选立绘](../../docs/mature-art.md)核对。排除尾鳍多视图左下角两腿后的异常宽度。原设背视定宽、侧视定厚，演出镜头另看远侧尾叶被鞋遮挡的过程。
- [新尾部](blender/mature_caudal.py)由骨盆到尾缘连续放样。末端两面共边，弧度、前后厚度和叶尖分别控制。保留髋部、七段尾骨和左右尾叶权重。顶点色沿曲面过渡，结合[插画光](mature-look-04.md)分离背面、腹面和叶缘。用静止顶点控制亮部的思路参考 [GDC 2015 角色着色分享](https://media.gdcvault.com/gdc2015/presentations/Motomura_Junya_GuiltyGearXrd.pdf)。
- [试片](blender/mature_tail_study.py)使用 32° 固定机位和 Cycles 接触阴影。先求值变形表面，按最低点再解一次尾骨长度。中间五段延长 1.65%–5.46%，保持拖地。此处采用动画校正，不能据此推定双叶的实际承重。
- 所有修改在单独后台进程中完成。新工程在 `frames/Aqua-Mature-tail-04.blend`，包含相机、材质、骨架和逐帧表情，源文件与 alpha.15 均不变。

## 检查

下表为水平面切三角形得到的静止模型尺寸，单位 mm。叶展由 571.6 变为 568.0。

| 高度 | 原宽 | 新宽 | 原厚 | 新厚 |
|---|---:|---:|---:|---:|
| 565 | 178.8 | 156.0 | 193.9 | 173.7 |
| 450 | 155.8 | 128.0 | 156.4 | 146.2 |
| 345 | 126.2 | 100.0 | 117.2 | 115.4 |
| 250 | 107.1 | 80.2 | 87.3 | 86.3 |
| 190 | 106.8 | 70.0 | 87.6 | 79.3 |

[几何检查](blender/check_mature_tail.py)在新网格静止和 75 帧演出中均未检出不共享顶点的三角面自交。截面序号 4 起的尾部与身体、两侧裙片、内外衬及腰结未检出交叉。**尾根与身体和裙腰仍有内部交叠**，报告逐帧记录。未检查完全包含、布料压力和全身碰撞。

重新打开成品工程，逐帧比较尾端位置与最低点，未发现缺图。尾部最低点距地 0.29985–0.30020 mm。取静态高度低于 145 mm、法线竖直分量绝对值大于 0.55 的 10,924 个叶面三角形，法线与原方向点积最低 0.958，未发现反转。近乎竖直的边缘、分叉的读图和自遮挡仍需目视。手指、腕袖及腰部连接另验。

## 复现

在仓库根目录运行，需本机 Blender 5.3 和私有母版。命令会重写同名试片。移除 `--gpu` 可用 CPU。

```powershell
$study = @('-b', '--factory-startup', '--disable-autoexec', '-t', '3', '.local/source-assets/blender/Aqua_成熟版.blend', '--python-exit-code', '1', '-P', 'tools/art-pipeline/blender/mature_tail_study.py', '--', '--look', '--gpu', '--width', '832', '--samples', '40')
blender @study --out .local/reviews/mature-tail-04/prior --rest --original --ortho --angles 0 32 90 180 --frames 1
blender @study --out .local/reviews/mature-tail-04/revised --rest --ortho --angles 0 32 90 180 --frames 1
blender @study --out .local/reviews/mature-tail-04/frames --save
blender -b --factory-startup --disable-autoexec -t 3 --python-exit-code 1 -P tools/art-pipeline/blender/check_mature_tail.py
uv run --project tools/art-pipeline --locked --offline python -B tools/art-pipeline/blender/mature_tail_review.py
```

几何报告在 `.local/reviews/mature-look-04/caudal-check.json`。页面内相关图册和 Chibi 链接指向[本机制作目录](../../docs/handoff.md#本机制作入口)。
