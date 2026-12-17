# 05 立绘与双形态模型对照

在本机打开 `.local/reviews/mature-detail-05/index.html`，可切换两种形态和深浅底。图像、工程和测量报告都保留在本机。此页检查离线制作质量，桌面 alpha.15 继续使用交付时的资源。

| 入口 | 用途 |
|---|---|
| Mature 正面、斜侧、背面 | 交叠手立绘和正头 A 对照两次 Blender 试片。前两项用透明轮廓对齐身高，后两列共用 05 的取景框和同一机位，保留模型差异。原立绘歪头、交叉腿，试片站姿双脚分开。 |
| 脸与发饰、手与袖口、鞋扣 | 以正头 A 与服饰图的局部核对鳍耳、发束、领结、手指边界和金属配件。局部参考仅用于造型，角度及尺寸另看全身。 |
| 回望动作 | 04 与 05 以同一固定透视镜头、同一时间轴播放 75 帧。可重播、半速或拖动定位。口型已预设。 |
| Chibi 正面、斜侧 | 以 Q 正面母版核对 [Chibi 05](chibi-detail-05.md)。两版都取同一时点、同一机位，头身及节奏各按自身原设。 |
| 步态 | 04 长焦透视与 05 轻俯角正交，比较一秒两步的 30 帧原地姿势。此项机位与细节同时变化。实际桌面窗口的位移、换向与停步另验。 |

## Mature 修整

- 在 [04 尾部和回望](mature-tail-04.md)基础上，用[手臂、手指和袖口调整](mature-hands.md)让左手轻覆右手。右手略暖暗，正面仍能透过几处指缝看见围裙。
- 调整两侧长卷发外轮廓与蓝色渐变，保留原发根和中间后发。用随顶点运动的褶线与亮部刻画鳍耳上方的蓝色发结。服装按明度分开处理深蓝布料与浅色荷叶边。
- 将领口蓝宝石和两枚鞋扣建成带金边的曲面，分别绑定胸骨与双脚。需继续检查更大幅度下旧贴图与新饰件的遮挡。
- 复开 05 工程核对贴图、饰件绑定、75 帧尾端位置和接地。与 04 共用尾部和骨骼动作。腰部内部交叠仍在。两套形态都还需对照立绘调整发束层次、手势、裙边纹样和光影。Mature 尤其要看肩部碎片感和双腿站姿，Chibi 要看脸与瞳孔占比。

## 画面稳定性

复用[相邻帧亮度检查](blender/check_q_flicker.py)的 `measure`，按相同帧序比较 04 与 05。Mature 取 832 × 1248 透明原帧，Chibi 取 512 × 512 成品帧并包含循环接点。表中跳动指比前后两帧都相差至少 8 个亮度等级的采样。

| 片段 | 两版共同稳定区域采样数 | 04 → 05 跳动数 | 04 → 05 均方根差 |
|---|---:|---:|---:|
| Mature 回望 | 8,850,260 | 66 → 61 | 0.220 → 0.220 |
| Chibi 步态 | 342,247 | 0 → 1 | 0.490 → 0.491 |

只统计不透明且邻域变化小的点。Chibi 两版机位不同。以上结果不覆盖移动轮廓、透明接触阴影、显示缩放和窗口合成，不能据此认定桌面没有闪烁。

## 本机重建

先按 [04](mature-tail-04.md)、[Chibi 尾部](tail-04.md)和 [Chibi 05](chibi-detail-05.md) 准备本机试片。以下命令在仓库根目录运行，会覆盖同名输出。需要 Blender 5.3 和原始母版。修改工作本前请另存。

```powershell
$detail = @('-b', '--factory-startup', '--disable-autoexec', '-t', '3', '.local/source-assets/blender/Aqua_成熟版.blend', '--python-exit-code', '1', '-P', 'tools/art-pipeline/blender/mature_detail.py', '--')
blender @detail --prior
blender @detail --save
uv run --project tools/art-pipeline --locked --offline python -B tools/art-pipeline/blender/mature_detail_review.py
```

05 工作本在 `.local/reviews/mature-detail-05/study/Aqua-Mature-05.blend`，含 75 帧动作。Chibi 工作本在 `.local/reviews/chibi-detail-05/aqua-q05-study.blend`，其中尾网格固定在一个姿势，步态由脚本逐帧从母版另行求值。
