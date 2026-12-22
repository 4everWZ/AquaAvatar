# 双形态鲸尾与蒙皮复核

[逐图审查流程](../../tools/art-pipeline/figure-review.md)定义机位、检查项和通过条件。下列结果只对应受检版本。第 18 版用于工程联调，未通过美术验收。

| 版本 | 记录 | 结论 |
|---|---|---|
| 16 | [Mature](figure-16/mature.json) · [Chibi](figure-16/chibi.json) | 退回。独立复核确认后视叶肩较饱满，中央缺口露地，二重描边已消失。正侧叶背末段陡降，Chibi 白腹偏方，Mature 叶面过白。未做本版连续动作。 |
| 17 | [Mature](figure-17/mature.json) · [Chibi](figure-17/chibi.json) | 暂用于联调，美术退回。独立复核见正侧叶肩先平后陡、双尖叠成靴头，后斜近叶偏方，Mature 缺口下仍见蓝腹。105 帧未检出翻面和下部腿尾相交，未验正常速度。Mature 对照拼图裁掉部分叶缘，本轮另看完整 4K 原图。 |
| 18 | [Mature](figure-18/mature.json) · [Chibi](figure-18/chibi.json) | 工程候选，美术退回。能伸展和抬升，静置和拉平后仍有局部凸起。正常速度与完整环绕动作待验。 |

## 18 双形态伸直和圆弧试验

最新纠正要求尾柄能整段伸展、抬高和环绕目标。图中踝后弧线描述贴地姿势，不能把这一转角固定在所有动作里。本轮保留 17 的站姿基准及原版文件。`--flexible-tail` 以圆肩版为基础，调整尾背和尾腹的切线、下段枢轴和权重。保留 Chibi 六节、Mature 七节及每侧一片尾叶。每个顶点最多受三节主链和一片尾叶影响。GLB 仍以贴地姿势绑定，运行时按导入的关节轴展开。旧参数 `--rounded-flukes` 可复查第 17 版。

第一稿 `r18_arc` 的踝后腹缘偏后，Chibi 还有 18.44° 背弧转角，未进入逐图审查。候选 `r18_flow` 收回腹缘并延长弧面过渡，沿用 17 的全部检查。按第 17 版设置环境变量，在新里程碑下重建和对比。

```powershell
pnpm run art:harness --form both --milestone r18_flow_recheck --flexible-tail --gpu --baseline-rev 17 --width 896 --samples 16 --render-motion --verify-webgl2 --run-runtime-tests
node tools/art-pipeline/harness/tail_extension.mjs r17_current r18_flow_recheck
```

第二条命令在实际 GLB 蒙皮上测后向水平和圆弧。分别用 `tailShapeBlend=1`、`tailPitch=[0]` 和 `tailPitch=[0.4-Math.PI/2,0]`，圆弧沿骨链长度插值。统计相对绑定姿势面积不足三成的三角面、相对随骨转动法线偏转超过 90° 的面和最小面积比。这是两种姿势的诊断，不能替代碰撞、翻面和视觉检查。

水平时 Chibi 小于三成的面从 322 降到 0，最小面积比从 18.56% 升到 50.04%，Mature 从 53.73% 升到 60.88%。圆弧试姿 Chibi 最小面积比从 43.47% 降到 32.87%，Mature 从 61.39% 升到 65.56%。两姿势均未检出相对反转。Blender 双摆、抬尾和 105 帧步行与回望检查通过。桌面端另查静止、伸直、抬升、卷曲与回落的稳定帧，抬升时改由前段逐渐传递转角，减轻短尾腰后的挤压。

独立复核确认两形态能拉平和举起，未见尾叉翻面。站姿正侧 Chibi 腹侧凸起，Mature 弯曲仍集中在尾柄末段，两形态双尖重合。拉平后靠近尾叶的腹面仍有局部凸起。指向目标的弯曲还未构成完整包裹。保留为本机工程候选，未替换正式版。

## 形变对照依据

`r17_tide` 的静态腿尾检查未暴露步行中的穿插。逐帧复查发现 Chibi 第 03–11、18–26 帧鞋袜与尾腹相交。实验档的步行对照将避让分到第 2–4 节尾柄，保留落脚轨迹。该姿态只用于 Blender 动作检查，未修改桌面端的动作控制。

`--render-motion` 现在对所有版型逐帧记录 `metrics.json` 的 `motion_report.sampled_checks`，检查 Chibi 步行 00–29 和 Mature 回望 01–75。每帧左右叶各需至少两个可查的双面采样格，翻面数为零，最薄处大于 0.5 mm，最低点不低于 −3.5 mm。新增 BVH 检查世界高度 160 mm 以下的 Chibi 和 480 mm 以下的 Mature 尾部三角面与身体网格，任一交叠即退回。该检查只查这些面之间的相交，不证明裙内、尾根、完全包裹或其他动作的净空。

- 按同一中叶采样带高度的第 95 百分位，旧上限为 76、84 mm，低于原设对照表下限 82、96 mm。实验档采用这两个下限，并以同高后视图的多层宽度限制叶肩外形。中叶垂直厚度中位数从旧区间 18–44、20–46 mm 改为 30–68、32–72 mm。
- 保留 3% 身高处的后视宽度检查，Chibi 还查 5%、7%、9%、11%，Mature 还查 5%、7%、9%。以 4K 原图的尾宽与裙宽比换算目标，同层误差限为 −18% 至 +22%。实验档缺少所需参考或相应截面即未通过。保留侧面叶背斜率上限 17.5°、翻面、接地和碰撞检查。
- 第 16 版前斜侧机位实际为 42°，其余全身机位为 0°、90°、135°、180°。先看五视图、尾部特写和左右摆尾、抬尾压力姿势，静态通过后再验证连续动作。工程检查和 WebGL2 出图都不能代替逐图审查。

## Mature 独立眼动复验

同一读书姿势、同一相机，只把注视目标从书页换到靠近的测试窗。旧 `r18_flow` 的两侧眼眶内都没有像素变化；私有候选的屏幕左、右眼分别出现 64、72 个亮度变化像素，释放后剩 0。选中的 Chibi 不变，仍为 401、433。这里的测试对象是现有模型的局部绑定，不改变本页的美术验收结论。

在 Blender 原始 UV/4K 贴图中按几何连通岛分别查看，能够区分每侧的虹膜、两片高光、睫毛和眼白。旧 Mature 的整个头部 12,248 个源顶点只绑定 `head`。重放只改两个虹膜和四块高光共 285 个顶点的主关节；另把两块颈部/上身材质的 80 个顶点上误分给眼骨的 102 个权重槽交回其直接父骨 `head`。387 个关节索引字节之外，原 GLB 内容不变。显式单眨由各自的眼睑收束该侧注视；两眼共享的眨眼值不会再算一次。

从仓库根目录运行（Blender 5.3、Node 24、Windows 本机私有的 r18 源和 GLB；不要用新生成的身体拓扑套这个配方）：

```powershell
blender -b --factory-startup --disable-autoexec --python-exit-code 1 --python tools/art-pipeline/blender/mature_iris_binding.py
$env:AQUA_VERIFY_OWNED_WINDOWS='1'
$env:AQUA_VERIFY_WINDOW_GAZE_RENDER='1'
$env:AQUA_VERIFY_MATURE_IRIS_CANDIDATE='1'
node --test apps/desktop-3d/src/window_encounter.test.mjs
Remove-Item Env:AQUA_VERIFY_MATURE_IRIS_CANDIDATE, Env:AQUA_VERIFY_WINDOW_GAZE_RENDER, Env:AQUA_VERIFY_OWNED_WINDOWS
```

[绑定重放](../../tools/art-pipeline/blender/mature_iris_binding.py)读原 `.blend` 和 GLB，只写 `.local/reviews/mature-eye-rig/`。测试在独立无界面浏览器的资源表中把 Mature 指向私有候选，同一个浏览器还对照原 GLB；既不覆盖选中里程碑，也不启动或改装日用桌宠。[逐眼像素门](../../apps/desktop-3d/tests/mature_iris_probe.mjs)把已蒙皮的双眼和唇部投影到 640×768 原生像素。在任意 RGBA 通道变化 ≥8 的口径下，窗沿对照从「眼内 0，眼外 1」变为「眼内 147，眼外 0、嘴 0」；与上文按亮度计的 136 是同次实验的两个不同口径。左右、上下、对角线都有两眼响应，双闭眼时追目整帧 0，单眨时闭眼侧 0、另一侧 68 或 72。嘴单独张开时两种资产同为 43 个口部像素。中立、全闭、半闭、左右单眨、张口这六种不转眼的状态，与原始渲染的差异均为 0（同一像素阈值）。本机对照图与机器可读报告保存在同一私有目录。
