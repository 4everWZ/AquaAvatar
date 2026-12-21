# Aqua 双形态逐图审查

适用于独立版 Chibi 与 Mature 的造型和动作迭代。以[要求 A1–A5](../../docs/requirements.md#3-aqua-的形象和受力)、[角色立绘](../../docs/pet-animation.md#双形态立绘对照)和[美术规范](../../docs/mature-art.md)为准。每个形态有[同一套 25 项清单](blender/art_review.py)。所有观察、取舍与未验证的范围随版号保存。

## 每一版怎么做

1. **先读完整原图。** 通过 `.local/references.json` 找到两张原设和两张结构图，再看 Chibi 的 `master.png`、Mature 的 `folded.png`、本机 `.local/source-assets/tail-06/` 的五视图、摆放图及反馈红框。看完一整张再看局部。用本形态原设和确认立绘辨认配件与表情，尾根、转向和落点按最新摆放与文字纠正。把冲突写进记录。不要把旧模型、拒稿或局部变体升成新标准。
2. **等高排全身。** 同一模型、同一站姿、同一焦距输出正面、前斜侧、正侧、后斜侧、背面。另出俯看及三个腰后特写。用鞋底与估算头顶等高排图，保留呆毛、鞋跟和叶尖。先从头看到脚，查肩、腰、膝、裙边与重心，沿橙线查裙长。手绘和模型的姿势不同，头身与截面尺寸必须回到 Blender 量。若头发、相机或原设变化，先重标[对齐点](blender/figure_lineup.py)。
3. **逐项看局部。** 打开审查页，按顺序看头脸、头发、衣饰、手脚、腰后、尾部和材质。局部图供辨认形状，用全图看比例。每项写明在哪一视角看到什么、与哪处参照有何差异、具体改动或保留意见。被头发、手或衣服挡住时换机位或临时隐藏遮挡层补看，再恢复穿着姿态。缺少证据填待补证。
4. **单查尾部。** 从骨盆到腰结、尾柄体量与收颈、背腹分界、叶肩、中央缺口、两片尾叶、接地弧与外尖逐段追踪。对照 45°、90°、135°、180° 同尺度图，再看斜后俯角及动作镜头。正侧遮挡可能合理，换角确认其成因。不要为露出远侧叶给站姿尾根、尾柄或分叉加固定偏转。翻面、拧结、额外叶片错觉或贴地段整块截平都应返修。附碰撞和接地数据，单列视觉结论。
5. **复核动作和实际显示。** 静态过关后再补动作。原尺寸、桌面实际缩放、明暗背景、正常速度与逐帧分别看。检查头发、金线、鞋、手与道具、接触影、承重与尾鳍滞后，标记问题帧和相邻帧，检查回环。只抽看少量帧或仅做了网格检查，动作项仍待补证。
6. **独立复核并回写。** 按 [Wave 5](../../docs/wave-5.md) 由另一名子代理对照原设和整组图复核。先纠正误判，再回到具体模型部位返工。下一版重新出图和填写，不能继承通过状态。审查未通过的图与审查页留在本机。用户主动要求看返工稿时再展示，并标清失败机位。

## 命令和产物

在仓库根目录使用项目固定的 pnpm 和 uv 锁。两位版号示例为 08。准备好五个全身机位与本机原设后运行。初始化只创建缺少的记录。

```powershell
pnpm run art:review 08 --init
pnpm run art:review 08
pnpm run art:review 08 --accept
```

- 图片放在 `.local/reviews/tail-08/{mature,chibi}/`。基础文件为 `front.png`、`angle.png`、`side.png`、`back-angle.png`、`rear.png`、`hero.png`、`root-side.png`、`root-angle.png`、`root-rear.png`。现有动作序列取 Mature 回望 `motion/01…75.png` 和 Chibi 步行 `motion/00…29.png`。更换动作时同步调整[证据映射和抽帧](blender/figure_review.py)。
- 本机打开 `.local/reviews/tail-08/audit/index.html`，切换形态或点清单定位条目。可打开完整原图与机位图。五视图、尾部四机位图、局部和动作帧只在本机使用，审查页含本机素材链接，不提交。
- 填写 `evaluations/results/figure-08/{mature,chibi}.json` 后重跑生成命令。各项的 `decision` 为 `pass`、`revise` 或 `unseen`，分别表示符合、返工或待补证。用 `observation` 记录可见证据，`action` 记录处理。只提交脱敏文字。修改图片后重做受影响项及其关联项。
- 普通生成仅供内部对照。正式检查 `--accept` 会对两形态查缺项、版号、返工、待补证、缺图、动作序列、初始化占位文字和晚于记录的证据文件，有问题返回非零。修改时间只用于提醒过期，复制文件也可能触发。程序不能判断“画得像不像”，也不能证明有人逐帧看完。最终结论须有真实观察、独立复核和用户反馈支持。

## 16 双形态鲸尾实验

本轮以 15 的同姿势图为修改前对照。按四张 v1 原设、两份立绘、摆放纠正和 4K 后视与结构图调整叶肩、腹弧和缺口。保留尾根、叶展和骨架，外尖略离地。Chibi 右鳍耳主别名改为实际承载白褶子骨的 `J_Opt_R_CatEar1_01`。同侧另有一条外片骨链。Mature 现有鳍耳随头骨运动，尚无独立控制。

第 16 版源码在 `b157312`，本机审查的是 `r16_sweep`。用对应版本和新的里程碑名重建，产物放在 `.local/models/<形态>_milestones/<里程碑>/`。在仓库根目录运行以下命令，若技能安装在其他位置，将环境变量指向相应的本机脚本。

```powershell
$env:BLENDER_SKILL_RUNNER = "$HOME/.codex/skills/blender-core/scripts/run_in_blender.py"
$env:PYTHONUTF8 = "1"
pnpm run art:harness --form both --milestone r16_sweep_recheck --rounded-flukes --gpu --verify-webgl2 --baseline-rev 15 --width 768 --samples 12 --run-runtime-tests
```

未指定 `--rounded-flukes` 时沿用原造型和原检查。实验网格保存 `fluke_profile=rounded`，复查已存的 Blender 文件时按网格读取。按[建模对照表](../../.agents/skills/aqua-modeling-harness/references/alignment-rubric.md)区分两套判据，数值按 Chibi、Mature 的顺序列出。

- 按同一中叶采样带高度的第 95 百分位，旧上限为 76、84 mm，低于原设对照表下限 82、96 mm。实验档采用这两个下限，并以同高后视图的多层宽度限制叶肩外形。中叶垂直厚度中位数从旧区间 18–44、20–46 mm 改为 30–68、32–72 mm。
- 保留 3% 身高处的后视宽度检查，Chibi 还查 5%、7%、9%、11%，Mature 还查 5%、7%、9%。以 4K 原图的尾宽与裙宽比换算目标，同层误差限为 −18% 至 +22%。实验档缺少所需参考或相应截面即未通过。保留侧面叶背斜率上限 17.5°、翻面、接地和碰撞检查。
- 本轮前斜侧机位实际为 42°，其余全身机位为 0°、90°、135°、180°。先看五视图、尾部特写和左右摆尾、抬尾压力姿势，静态通过后再验证连续动作。工程检查和 WebGL2 出图都不能代替逐图审查。

## 17 双形态尾腹与尾叶

沿用第 16 版实验档的几何和原设判据。第 17 版的 `--rounded-flukes` 将鞋后白腹改为与上下段相切的弧线，减小叶缘和尾尖的高差。沿叶面把蓝色延伸至腹侧外缘，减少正侧浅色三角。两叶站姿保持正中，前斜侧机位 42°，正侧全身图仰角 1°、局部图 4°。用俯视和正后方区分近远叶遮挡和翻面。

`r17_tide` 的静态腿尾检查未暴露步行中的穿插。逐帧复查发现 Chibi 第 03–11、18–26 帧鞋袜与尾腹相交。实验档的步行对照将避让分到第 2–4 节尾柄，保留落脚轨迹。该姿态只用于 Blender 动作检查，未修改桌面端的动作控制。

`--render-motion` 现在对所有版型逐帧记录 `metrics.json` 的 `motion_report.sampled_checks`，检查 Chibi 步行 00–29 和 Mature 回望 01–75。每帧左右叶各需至少两个可查的双面采样格，翻面数为零，最薄处大于 0.5 mm，最低点不低于 −3.5 mm。新增 BVH 检查世界高度 160 mm 以下的 Chibi 和 480 mm 以下的 Mature 尾部三角面与身体网格，任一交叠即退回。该检查只查这些面之间的相交，不证明裙内、尾根、完全包裹或其他动作的净空。

本机里程碑为 `r17_current`。按下列命令用新名称重建，复查时先将本次两个 `renders` 目录的内容分别放到独立版号下，切勿把中间稿的动作和正式候选混用。

```powershell
$env:BLENDER_SKILL_RUNNER = "$HOME/.codex/skills/blender-core/scripts/run_in_blender.py"
$env:PYTHONUTF8 = "1"
pnpm run art:harness --form both --milestone r17_current_recheck --rounded-flukes --gpu --baseline-rev 16 --width 896 --samples 16 --render-motion --verify-webgl2 --run-runtime-tests
```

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

## 已审版本

09 在试模阶段暂停，未进入逐图验收。等待新设定图，重建时从新图取形。

| 版本 | 记录 | 结论 |
|---|---|---|
| 07 | [Mature](../../evaluations/results/figure-07/mature.json) · [Chibi](../../evaluations/results/figure-07/chibi.json) | 退回。拖动与接地试验保留。两叶视觉粘连，缺俯看图。 |
| 08 | [Mature](../../evaluations/results/figure-08/mature.json) · [Chibi](../../evaluations/results/figure-08/chibi.json) | 退回。后斜侧分叉较清楚，正侧仍有错误折面或双团。全身比例、发束和衣饰仍有差距，无本版动作成片。 |
| 16 | [Mature](../../evaluations/results/figure-16/mature.json) · [Chibi](../../evaluations/results/figure-16/chibi.json) | 退回。独立复核确认后视叶肩较饱满，中央缺口露地，二重描边已消失。正侧叶背末段陡降，Chibi 白腹偏方，Mature 叶面过白。未做本版连续动作。 |
| 17 | [Mature](../../evaluations/results/figure-17/mature.json) · [Chibi](../../evaluations/results/figure-17/chibi.json) | 暂用于联调，美术退回。独立复核见正侧叶肩先平后陡、双尖叠成靴头，后斜近叶偏方，Mature 缺口下仍见蓝腹。105 帧未检出翻面和下部腿尾相交，未验正常速度。Mature 对照拼图裁掉部分叶缘，本轮另看完整 4K 原图。 |
| 18 | [Mature](../../evaluations/results/figure-18/mature.json) · [Chibi](../../evaluations/results/figure-18/chibi.json) | 工程候选，美术退回。能伸展和抬升，静置和拉平后仍有局部凸起。正常速度与完整环绕动作待验。 |

08 的[Chibi 静态工作本](chibi-08-review.md)及 Mature 的三种扇面摆位都留在本机。Mature 沿用 [07 母版与接地检查](mature-06-review.md)，主候选为 `arc`。另两种 `--form fan` 和 `--form taper` 只用于对照收颈和近远叶投影，分别位于独立目录。下面的命令重建主候选。保存的工程带回望形态键，网格检查覆盖站姿与 75 个姿态，未渲染这组动作。

```powershell
$flags = @('-b','--factory-startup','--disable-autoexec','--python-exit-code','1','--threads','3','-P','tools/art-pipeline/blender/mature_08.py','--')
blender @flags --views front angle side back-angle rear hero --width 960 --samples 21 --gpu
blender @flags --waist --width 1088 --samples 24 --gpu
blender @flags --check
blender @flags --save --width 704 --samples 24 --gpu
```
