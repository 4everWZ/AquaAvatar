# Aqua Avatar 主线交接

**main 只收共享能力和完成验收的成果。** 当前研发入口为[具身实验分支](embodied-roadmap.md)。桌面自主运动已进入本机联调，造型、长时陪伴及跨窗支撑待验收。保留[明确要求](requirements.md)与 [Wave 5](wave-5.md) 阅读及就寝测试。

| 本地分支 | 内容与入口 |
|---|---|
| `main` | [生活、对话与存档](../packages/companion/src/lib.rs)、[协议](../packages/contracts/README.md)、引擎公共模块、语音与 Jetson、建模工具和对应测试。验证方式见[根目录说明](../README.zh-CN.md)。 |
| `experiment/aqua-embodied-omni` | [Windows 本机入口](../apps/desktop-3d/README.md)已有悬停栏、托盘、独立气泡、双向切形态、窗口导航和书架。双形态暂用第 18 版，保留 r17 和 v1 回退。 |
| `experiment/aqua-nano-motion` | Chibi 共读和实时骨骼泛化实验。分支内读 `docs/reading-companion.md` 和 `tools/nano-motion/README.md`。验收前不从主干引用实验代码或权重。 |
| `archive/aqua-fixed-motion-alpha15` | 完整保留 `20f3123` 的 Windows alpha.15 宿主、固定动作播放器、检视台、图集生产、导出器和实测。旧版用法见该分支 `apps/desktop-v2/README.md`，可用 `git show archive/aqua-fixed-motion-alpha15:docs/handoff.md` 查看历史交接。 |

**不要混淆三类进度。** 12 月 17 日的 `af53322` 记录 alpha.15 实机回归。之后的模型研究没有替换运行包。12 月 18 日 `20f3123` 暂停两套造型，等用户新设定图再重建。[07、08 已退回，09 中止](../tools/art-pipeline/figure-review.md)。旧骨架可用于接触和运动试验，不能作为新造型标准。已知不合格的图和审查页留在本机。

## 当前联调顺序

本机联调包对应 `5192dee`。在 `.local/deliveries/5192dee/` 双击 `Aqua.exe`。可用 `1bc1460` 对比移动后侧身、眼睛扫动和菜单回执。仍使用 r18，造型待验收。重建方法见[宿主说明](../apps/desktop-3d/README.md)，实机观察与合成目标测试分列在[自主移动实测](../evaluations/results/desktop-autonomy.md)。

优先接续 [5192dee 用户回测的两项未解决问题](../evaluations/results/desktop-autonomy.md#5192dee-用户回测)。先对照旧宿主和相邻项目的轮廓、锚点与生活调度，再处理过大的编辑框和日常自主活动不足。分开验证身体安静与自主意愿，保留坐姿平视和自然呼吸。

按[具身路线图](embodied-roadmap.md)检查真实入口。Jetson 自主选点、神经导航、运动中换形和实测回执已有本机试验。继续观察长时自主活动，补齐取书与坐稳的真实接触。不要用合成回执自动完成生活动作。保留 Blender 工程，鲸尾精修后置。只有本机返工仍无法解决时再比较 Colab 开源模型生成的候选。

## 共享底座复验

2026-12-20，Windows 本机通过 34 项 Rust、72 项 Node、42 项美术工具和 10 项 Jetson 文字协议测试。Clippy 通过。Blender 5.3 复跑 Chibi 03 阅读相关 68 帧和步态 30 帧及首尾接续，指定接触检查通过。仅验证旧骨架的几何基准，未验证坐姿泛化或新宿主。

2026-12-22 具身分支本机严格 P0 通过，四张 v1 设定图均可定位。第 15 版自评记录留作历史，按最新反馈重新审查鲸尾。

## 本机制作入口

| 内容 | 相对仓库根目录 |
|---|---|
| Chibi 绑定与手书接触基准 | `.local/sprite-build/q/aqua_q_master.blend`，见[阅读检查](../tools/art-pipeline/reading-03.md)和[步态检查](../tools/art-pipeline/walk-03.md)。 |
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

立绘和新设定的使用范围见[美术规范](mature-art.md)。本机素材不随分支转移或发布。旧成品仍在 `.local/desktop-release/AquaAvatar-2.0.0-alpha.15-win32-x64/AquaAvatar.exe`。
