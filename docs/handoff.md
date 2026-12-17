# Aqua Avatar 主线交接

**新对话先读[明确要求](requirements.md)和[执行计划](wave-5.md)。5B 先打磨两套 Blender 模型和动作。** 逐项对照[各自的立绘](pet-animation.md#双形态立绘对照)，再以原设核对尾根、尾柄、两叶和机位透视。尾鳍多视图左下角腿后尾柄偏宽，不取这一截定宽。分叉翻面直接淘汰。[Mature 生成立绘及计划](archive/mature-illustration.md)已封存，捧书构图 A 留作参考。**[07 和 08 均未通过逐图审查](../tools/art-pipeline/figure-review.md)。** 两版只作本机返工依据，未替换桌宠。优先看 08 等高五视图，复核裙长、Chibi 侧脸和 Mature 背发，再看尾柄收颈与 45°、90°、135° 的分叉，逐项回写。

## 当前可运行版本

Windows x64 `2.0.0-alpha.15`。在本机启动 `.local/desktop-release/AquaAvatar-2.0.0-alpha.15-win32-x64/AquaAvatar.exe`。切形态用 F2、F、Esc，散步用「动 → 散步」。双击进入单句对话，点右上角的气泡图标看历史。散步和落脚不移动已打开的聊天窗，手动拖动可重新定位。[使用与构建](../apps/desktop-v2/README.md) · [实测](../evaluations/results/mainline.md)

| 项目 | 现有表现 | 接下来 |
|---|---|---|
| Mature | 交叠双手站姿、追视、散步和睡姿。 | [05 回望](../tools/art-pipeline/mature-detail-05.md)已调整双手、卷发、领饰与鞋扣。[07 回望](../tools/art-pipeline/mature-06-review.md)已复核腰后连接、加长后的弧线与双叶接地，继续对照肩袖、指缝与金线，试离座转身与床沿收尾的关键姿势。 |
| Chibi | [全身步态](../tools/art-pipeline/walk-03.md)、透明小支架、阅读抬眼、口型、合书与放书、就寝位移。 | [05 细化](../tools/art-pipeline/chibi-detail-05.md)已调整鳍耳、卷发与鞋袜。[07 步行](../tools/art-pipeline/chibi-06-review.md)已加上贴地拖行。复核瞳孔和裙纹，先校机位与支撑脚，再看放书转身和各 DPI 的衔接。 |
| 共享生活 | 按实例保存活动、精力、就寝安排与已确认的书本位置。 | 已有[邀请协商](../evaluations/results/jetson-invitations.md)，设备常驻服务尚未启用。 |
| 新宠物 | 用 `--character drop-demo` 启动无尾[小水滴](../tools/art-pipeline/drop-demo.md)，关闭后不传参数即可回到 Aqua。 | 单形态，单实例，独立存档，本地试写。后续做运行中切换和新增形态。 |
| 工程全双工 | [气泡临时通话](../apps/desktop-v2/README.md)使用 Windows 中文听写与合成、Jetson 文字流。阅读中实播驱动口型，可点击打断。 | 真麦重叠、扬声器回声、声学延迟分布、音色与模型原生音频仍待验。 |

Mature 临时站姿使用用户认可的透明原图，保留自然歪头。所有涉及腿、鞋、尾柄和尾叶的部分按原图整体显示。当前菜单提供站立、散步和小憩。其他宠物复用[动画规范](pet-animation.md)，按自身身体结构设计动作。

## 本机制作入口

| 内容 | 相对仓库根目录 |
|---|---|
| 四张原始设定的本机索引 | `.local/references.json` |
| 逐图审查 | `.local/reviews/tail-08/audit/index.html`，07 同目录结构可回看。每轮 `pnpm run art:review 版号 --init`，逐项填完后 `pnpm run art:review 版号 --accept`。 |
| 07 鲸尾拖行、回望与推拉试验 | `.local/reviews/tail-07/index.html`，同目录 `play.html` 可推 Mature 尾鳍，`mature/mature.blend` 为回望工程，`chibi/chibi.blend` 为站姿与侧推测试。两个动作共用地面摩擦求解，离地、坐卧与道具接触待验。 |
| 06 后腰衔接、长度和落点、五视图与动作 | `.local/reviews/tail-06/index.html`，同目录 `mature/mature.blend` 为回望工程，`chibi/chibi.blend` 为站姿工程。 |
| 双形态 05 等高对照与动作 | `.local/reviews/mature-detail-05/index.html` |
| 两套 05 工作本 | `.local/reviews/mature-detail-05/study/Aqua-Mature-05.blend` 和 `.local/reviews/chibi-detail-05/aqua-q05-study.blend`。后者的尾部为定格。 |
| Q 正面母版、Mature 正头 A | `.local/source-assets/q/master.png` 和 `.local/source-assets/mature/reading-5b/aqua-neutral-a.png` |
| Mature 04 回望、四角度原版对照、可编辑工程 | `.local/reviews/mature-tail-04/index.html`，同目录 `frames/Aqua-Mature-tail-04.blend` |
| Chibi 04 收尖版与 03 步态对照 | `.local/reviews/chibi-tail-04/tapered/index.html` |
| 左下角过宽标注及立绘连续性复核 | `.local/reviews/tail-audit-04/index.html` |
| Mature 八张资产图与原提示词 | `.local/source-assets/mature/atlas/index.html`，尾部特写见 `aqua-flukes-01.png` |
| 正头 A 与捧书整图、桌面尺寸、接触局部 | `.local/source-assets/mature/reading-5b/index.html` |
| Mature 十张分镜 | `.local/source-assets/mature/reading-5b/keyframes.html` |
| Chibi 25 个动作原速、半速和逐帧对照 | `.local/reviews/chibi-fixed-03/index.html`，暂停起步。按动作查看 `sampling.txt` 中的稳定区域亮度变化。 |
| Chibi 全身步态和气泡 | `.local/reviews/chibi-walk-03/` 下 `index.html` 单独播放，`compare.html` 双版对照，`noise.png` 比较采样差异，`chat.png` 和 `expanded.png` 使用合成对话。 |
| Chibi 03 阅读、回应与放书 | `.local/reviews/chibi-reading-03/index.html`、`reading.png`、`gaze.png`、`motion.png` |
| Chibi 三路烘焙与逐帧对照、坐姿对话表情 | `.local/reviews/chibi-light/index.html`、`.local/reviews/chibi-attention/sit.png` |
| 步态与睡姿制作源 | `.local/source-assets/mature/motion` |
| 交叠双手原图与动作运行图 | `.local/rig-assets/mature/png/folded.png`、`.local/rig-assets/mature/motion` |
| Chibi 模型和精灵包 | `.local/source-assets/blender`、`.local/sprite-build/q/aqua_q_master.blend`、`.local/sprite-pack-03/full`、`.local/sprite-pack-03/props` |
| Windows 站姿实机画面 | `.local/previews/standing.png` |

选图按[美术规范](mature-art.md)。现有运行图只描述当前可播放的内容。新稿身份由原设定与资产图确定。模型、原画、标注、配置和生成回执留本机。

[长期目标与宿主边界](aqua-avatar-2.0.md) · [自主生活](autonomous-life.md) · [文档索引](README.md)
