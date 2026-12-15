# Aqua Avatar 2.0 桌宠预览

当前版本为 Windows x64 的 2.0.0-alpha.2。窗口由 Tauri 2 和系统 WebView2 承载，交互由 React 与 TypeScript 实现。此版本用于验证双形态角色、编辑交互和多窗开销。单击后打开的气泡只能本地试写，关窗或从气泡进入编辑会清空消息。未接入模型、语音、其他 Agent 或桌面画面。

## 用法

- 双击本机便携包的 `AquaAvatar.exe` 启动一只宠物。需要同时显示两只或四只时，在启动命令后加 `--pets 2` 或 `--pets 4`。第一个窗口为 Q 版，其余为成女。
- 移动鼠标时，眼睛先看目标，头、肩、腰、裙摆依次跟进。指针离开桌宠窗口仍可追视。托盘右键可关闭跟随。仅在本机用当前光标位置计算相对方向，编辑、隐藏、锁屏、会话断开或睡眠时暂停相应跟随。
- 单击角色打开气泡。按 Enter 添加本地消息，Shift + Enter 换行，Esc 收起。每个窗口仅能管理自己的气泡。
- 右键角色、单击气泡里的铅笔，或在角色获得焦点时按 F2 进入编辑。托盘右键也可统一进入或结束编辑。普通状态下，拖动和滚轮都不会改变布局。
- 编辑时拖动角色移动，拖拽四角按原比例连续缩放。可选范围为 40% 到 220%，实际最大尺寸受显示器工作区限制。按 + 或 − 微调，按 0 或点百分比复位。点形态按钮或按 F 切换形态。单击「完成」或按 Esc 恢复轮廓点透。
- 本版只在当前运行期间保留位置、大小和形态。单击托盘图标恢复隐藏的角色，右键选择退出。旧版便携包与本版独立保存。

## 从源码验证

准备 Windows x64、WebView2、MSVC C++ 工具链、Rust、Node.js 24 与 pnpm 10.28.1。在本目录执行以下命令。使用已授权的 `q/png` 和 `mature/png` 两组透明图层，每组文件名为 `01.png` 到 `06.png`。用环境变量 `AQUA_RIG_DIR` 指定包含两个子目录的目录。未指定时，打包工具在本机已解压的 r5 便携包中查找。

```powershell
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm run build:local
Set-Location src-tauri
$env:CARGO_HOME = Join-Path (Get-Location).Path '.cargo-home'
$env:CARGO_TARGET_DIR = Join-Path (Get-Location).Path 'target'
cargo fmt --check
cargo test --release --locked
cargo clippy --release --locked --all-targets -- -D warnings
cargo build --release --locked
.\target\release\aqua-avatar-p0.exe --verify --pets 1
```

无图层时可用 `pnpm run build` 验证类型与前端构建，实际运行需先用 `build:local` 再编译原生宿主。切勿发布嵌入私有角色图层的编译产物。验证模式在可执行文件旁的 `verification` 下生成临时 WebView2 配置及 `probe-<数量>.json`，会短暂显示测试窗口。分别使用 1、2、4 验证原生窗口、编辑、轮廓、外部目标、气泡隔离、暂停与恢复。指针坐标在验证模式下合成。该模式不检查模型能力。

[设备与内存记录](../../evaluations/results/aqua-v2-p0.md) · [Agent 权限边界](../../packages/contracts/README.md)
