# Aqua Avatar 主线交接

**新对话先读[明确要求](requirements.md)和[执行计划](wave-5.md)。下一项是 Mature 捧书完整插画。** 原始多视图和获选资产图一起核对。尾鳍分叉翻面直接淘汰。当前阶段先看构图与受力，给用户看关键帧后再补中间帧。

## 当前可运行版本

Windows x64 `2.0.0-alpha.12`。在本机启动 `.local/desktop-release/AquaAvatar-2.0.0-alpha.12-win32-x64/AquaAvatar.exe`。切形态用 F2、F、Esc，散步用「动 → 散步」。[使用与构建](../apps/desktop-v2/README.md) · [实测](../evaluations/results/mainline.md)

| 形态 | 现有表现 | 接下来 |
|---|---|---|
| Mature | 交叠双手站姿、眼神追视、散步、安睡。就寝用行走接睡姿。 | 先重画捧书，再做合书、离座、走到床边、坐床沿与收尾入被。 |
| Chibi | Blender 动作、短距离位移、捧书到入睡。 | 复核书与手的接触及停步回弹。 |
| 共享生活 | 按实例保存活动、精力和就寝安排。两种形态共享进度。 | 本地作息与 Jetson 活动意愿并行验证。 |

Mature 临时站姿使用用户认可的透明原图，保留自然歪头。所有涉及腿、鞋、尾柄和尾叶的部分按原图整体显示。当前菜单提供站立、散步和小憩。其他宠物复用[动画规范](pet-animation.md)，按自身身体结构设计动作。

## 本机制作入口

| 内容 | 相对仓库根目录 |
|---|---|
| 四张原始设定的本机索引 | `.local/references.json` |
| Mature 八张资产图与原提示词 | `.local/source-assets/mature/atlas/index.html`，尾部特写见 `aqua-flukes-01.png` |
| 步态与睡姿制作源 | `.local/source-assets/mature/motion` |
| 交叠双手原图与动作运行图 | `.local/rig-assets/mature/png/folded.png`、`.local/rig-assets/mature/motion` |
| Chibi 模型和精灵包 | `.local/source-assets/blender`、`.local/sprite-build/q/aqua_q_master.blend`、`.local/sprite-pack/full` |
| Windows 站姿实机画面 | `.local/previews/standing.png` |

选图按[美术规范](mature-art.md)。现有运行图只描述当前可播放的内容。新稿身份由原设定与资产图确定。模型、原画、标注、配置和生成回执留本机。

[长期目标与宿主边界](aqua-avatar-2.0.md) · [自主生活](autonomous-life.md) · [文档索引](README.md)
