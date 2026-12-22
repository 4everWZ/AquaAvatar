# Aqua Avatar 文档

[启动桌宠](../apps/desktop-3d/README.md) · [接手当前工作](handoff.md) · [搭建开发环境](../README.zh-CN.md#本地验证)

## 按问题查阅

| 要回答的问题 | 维护位置 |
|---|---|
| 用户要求什么，哪些体验必须保留？ | [产品要求与验收编号](requirements.md) |
| 下一步做什么，怎样算通过？ | [分阶段交付计划](embodied-roadmap.md) |
| 哪个模块负责判断、执行和授权？ | [系统架构](architecture.md) · [共享契约](../packages/contracts/README.md) |
| 活动、物件、阅读进度和离线状态如何接续？ | [自主生活](autonomous-life.md) · [就寝状态定义](../packages/contracts/bedtime.json) |
| 怎样训练、运行和检查运动？ | [导航与姿态训练](../tools/motion-train/README.md) · [桌面宿主](../apps/desktop-3d/README.md) |
| 怎样接入设备？ | [Jetson 对话](../tools/jetson-chat/README.md) · [语音](../tools/jetson/README.md) · [视觉](../tools/jetson-vision/README.md) |
| 怎样制作和审查双形态？ | [建模与动作](pet-animation.md) · [Mature 与小屋](mature-art.md) · [逐图审查流程](../tools/art-pipeline/figure-review.md) |

## 验收记录

按记录中的版本、输入和测试环境解释结论。设备专项、合成测试和用户日常使用分别记录。

- [桌面自主活动与用户回测](../evaluations/results/desktop-autonomy.md)
- [双形态鲸尾与蒙皮复核](../evaluations/results/figure-review.md)
- [Jetson 邀请协商](../evaluations/results/jetson-invitations.md) · [工程全双工](../evaluations/results/jetson-engineered-voice.md) · [环境基线](../evaluations/results/p0-baseline.md)

## 更新规则

改需求时维护对应编号，改运行方式时维护模块 README。验证结果写入 `evaluations/results/`，交接只指向当前版本与未结问题。路线图只维护交付顺序、范围与验收条件。

各分支自带可独立使用的说明。淘汰的方案、命令和试验记录随所属实现留在原分支。复用前序经验时，写明适用条件和在当前入口的验证方法。
