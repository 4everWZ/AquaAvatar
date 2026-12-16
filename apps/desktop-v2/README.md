# Aqua Avatar 2.0 桌宠预览

Windows x64 的 2.0.0-alpha.4 使用 Tauri 2、系统 WebView2、React 和 TypeScript。角色正式名称为 Aqua。主线使用轻量双形态 2.5D 引擎，支持触摸反馈、编辑和 Jetson 文字陪伴。语音、实时视觉、长期记忆和其他 Agent 入口尚未接入。

## 用法

- 双击本机便携包的 `AquaAvatar.exe` 启动一只宠物。需要同时显示两只或四只时，在启动命令后加 `--pets 2` 或 `--pets 4`。第一个窗口为 Q 版，其余为成女。
- 移动鼠标时，眼睛先看目标，头、肩、腰、裙摆依次跟进。指针离开桌宠窗口仍可追视。托盘右键可关闭跟随。仅在本机用当前光标位置计算相对方向，编辑、隐藏、锁屏、会话断开或睡眠时暂停相应跟随。
- 轻点角色打开气泡。按住划过头部时，Aqua 会眯眼微笑并摆动耳鳍。戳身体会缩身，碰尾巴会回头。持续抚摸、拖动及透明处不触发聊天。
- 气泡顶部显示角色和连接状态。点击「抱抱」「聊聊今天」「讲个故事」只插入草稿，按 Enter 发送，Shift + Enter 换行，Esc 收起。回复期间可以停止生成。关闭气泡会让当前回复继续，重开可接着看。
- 连接由程序旁的 `aqua-jetson.json` 启用，参见[Jetson 服务配置](../../tools/jetson-chat/README.md)。没有有效配置时显示「本地试写」，不会向模型发送内容。中断后可手动重连，旧消息不会自动重发。
- 每只 Aqua 在宿主内存中独立保存草稿和最近 30 轮对话。确认清空只清除当前实例，退出程序后不保留。只有发送时才将本条和本实例最近的成功轮次送到设备，按包含角色名的 2000 字符预算保留整轮。一次只处理一只的请求，另一只可继续写草稿。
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

`--verify` 始终离线。已配置测试设备时可另行运行 `AquaAvatar.exe --verify-jetson --pets 2`。它会给选定设备发送合成算术题与故事请求，检查真实增量、动作、草稿、会话隔离、停止和清空，结果写入 `verification/jetson-2.json`，仅含指标与检查结果。

[本版实测](../../evaluations/results/aqua-v2-alpha4.md) · [设备与内存基线](../../evaluations/results/aqua-v2-p0.md) · [Agent 权限边界](../../packages/contracts/README.md)
