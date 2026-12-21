---
name: aqua-desktop-continuity
description: 在 AquaAvatar 修改或迁移桌宠、状态栏、托盘、快捷交互、对话气泡、角色运行时或打包时使用。追踪已有实现与存档，复用旧版可用机制，在用户实际入口复验可见行为。纯建模参照 aqua-modeling-harness。
---

# 接续 Aqua 桌面体验

## 先找到用户用的东西

从仓库根读取 [交接](../../../docs/handoff.md)、[桌面交互约定](../../../docs/aqua-avatar-2.0.md) 和 [当前入口](../../../apps/desktop-3d/README.md)。用户给出截图时先匹配形态、窗口、运行版本和触发路径。确认启动文件对应哪个提交、装了什么资产、构建脚本实际复制哪些模块。不要把源码中的试验组件当作正在运行的产品。

用只读命令找回旧链路，不要切换或覆盖工作区。

```powershell
$old = 'archive/aqua-fixed-motion-alpha15'
git show "${old}:apps/desktop-v2/README.md"
git ls-tree -r --name-only $old apps/desktop-v2
git grep -n -e pet-toolbar -e openPanel -e open_bubble_mode -e tray::install $old -- apps/desktop-v2
```

若引用不可用，查交接中的提交、`git log --all -- <路径>` 和本地回归记录。按任务读取旧宿主中相关的文件。

| 用户入口 | 旧宿主的证据 |
|---|---|
| 悬停、动作、偏好 | `src/Pet.tsx`、`PetToolbar.tsx`、`style.css`、`life.ts` |
| 抚摸、双击、拖动、右键编辑、缩放 | `src/interaction.ts`、`petGesture.ts`、`geometry.ts`、`Editor.tsx`、`tests/interaction.test.mjs` |
| 气泡、聊天、记忆、设置 | `src/Bubble.tsx`、`BubbleTabs.tsx`、`bridge.ts`、`src-tauri/src/main.rs` |
| Windows 托盘、恢复、轮廓点透 | `src-tauri/src/tray.rs`、`region.rs`、`follow.rs` 和 `tools/isolated-qa/` |

## 限定替换范围

按“原手势或入口 → 宿主命令 → 状态所有者 → 窗口或角色的结果 → 回执与存档”列出受影响部分。直接复用兼容模块。框架不同先提取旧逻辑或做薄适配，注明来源和确实需要的差异。保留用户认可的操作和反馈。替换固定动作时，继续用共享 Chat、Life、MotionIntent 与运行时，不回搬旧播放器、重复的生活库或旧人格。桌面权限和托盘留在宿主。调试开关默认隐藏。旧行为与用户最新决定冲突时遵循最新决定。

## 从交付物反向验收

- 从 [本机包的模型里程碑](../../../apps/desktop-3d/model-milestone.txt) 核对打包与开发入口。用 `--verify-desktop` 检查隐藏 WebView 的交互和真实窗口移动，用 `--verify-poses` 查看实际骨架演出。对照 [复验说明](../../../apps/desktop-3d/README.md) 区分合成目标与模型自主选择。涉及目标追踪的动作须检查目标离开、撤权和打断，不能让模型操作系统指针或自行断言已接触。
- 交互改动在真实窗口复验空闲无常驻控件、靠近与移出、跨越角色和快捷栏间隙、双击与拖动互斥、气泡开合、编辑退出、锁定、托盘隐藏与恢复。按涉及范围交叉验证，例如从快捷栏改变锁定，在详情里读取并反向修改，再重启核对。隐藏或撤销时检查迟到的写入。
- 运动问题先保留复现姿态。比较静止绑定、实际运动输出、应用骨骼变换后的关节位置和最终蒙皮画面。检查待机、移动、空游、着陆和途中换形。两种形态都看正面与侧面，检查左右镜像骨轴、膝踝方向、接触、穿插和切换突变。用相同输入保留失败前后证据，并为已定位缺陷加自动回归。造型与绑定交付另读 [建模技能](../aqua-modeling-harness/SKILL.md)。
- 用本机包验证日常入口。隐藏测试、合成状态和真设备分别说明。测试必须检查用户能看到的结果，不能只断言 IPC 成功、透明像素存在或目标坐标正确。复核实际启动版本，保留可回退包，在现有交接或验收记录中写清未迁移与未验证的部分。未通过的美术图和个人日志留本机。
