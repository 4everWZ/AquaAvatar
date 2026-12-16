# Aqua Avatar 2.0 桌宠预览

Windows x64 的 2.0 桌面预览使用 Tauri 2、系统 WebView2、React 和 TypeScript。角色正式名称为 **Aqua**（「大肥鱼」为昵称，包 ID 为 `dafeiyu`）。当前 Chibi 支持本地烘焙精灵图集和面部叠片，桌面默认 `quiet`，可切换到 `lively`。Mature 仍用分层 2.5D 绑定。桌面支持悬停工具栏、双态对话面板与 Jetson `32K` 文字陪伴。

[Wave 5](../../docs/wave-5.md) 计划增加 Mature 立绘小屋、家具邀请及跨形态生活存档。下文介绍当前预览版。全双工语音与主动视觉感知保留在 [2.0 路线图](../../docs/aqua-avatar-2.0.md)。

## 用法

- 双击本机便携包的 `AquaAvatar.exe` 启动一只宠物。需要同时显示两只或四只时，在启动命令后加 `--pets 2` 或 `--pets 4`。第一个窗口为 Q 版，其余为成女。
- **追视与交互**：移动鼠标时，在 `500 DIP` 门控范围内眼睛先看目标，头、肩、腰、裙摆依次跟进，静止 2 秒后平滑回中。未锁定位置时，可用左键按身体/头部不同拖拽阈值拖移位置；轻点或持续抚摸头部触发非抢焦吐司提示与表情反应，不会意外弹出输入窗。
- **悬停工具栏与双态面板**：鼠标移至角色附近延迟显现内嵌悬浮工具栏（`250 ms` 显示、`380 ms` 移出收起），提供**快捷聊天（`聊`）、动作子菜单（`动`：吃点心/坐下/小憩/看书/站立）、安静/活泼模式切换（`静`/`活`）、锁定/解锁位置（`锁`/`移`）与完整面板（`详`）**五个快捷入口；双击角色、点击工具栏「聊」或按全局快捷键 `Win+Alt+A` 可展开或收起贴身对话窗口 `bubble-{id}`。
- **气泡模式与上下文**支持 `compact`（`340×176` 单行速聊）与 `expanded`（`380×480` 对话、记忆、场景三标签）切换。每只 Aqua 独立保存已完成对话、长期记忆、`epoch`、`summary` 和旧轮归档 `archive.jsonl`。草稿与 `WorldState` 的姿态、情绪保留在当前进程。`AffectBuffer` 结合 `chat`、`late_night`、`quiet_work`、`rest` 等情境调节心情。`<runtime_directive>` 只注入当前待发消息，持久化时剥离。达到 `85%` 上下文阈值时调用 Jetson `compact` 两轮压回 `40%`，支持权威清空记忆。
- **连接设备**：旁置 `aqua-jetson.json`（仅填 SSH 别名）即可接入 Jetson `v2` 服务（默认 `32768` 上下文 + `--cache-ram 256`，参见[Jetson 文字服务](../../tools/jetson-chat/README.md)）；无设备配置时回退到本地试写态，不会向外部发送内容。
- **编辑布局**：通过右键角色、托盘右键或获得焦点时按 `F2` 进入编辑模式，拖动移动位置并拖拽四角按比例连续缩放（`40%`–`220%`），按 `F` 切换形态，按 `Esc` 或点击「完成」恢复轮廓点透。

## 从源码验证

准备 Windows x64、WebView2、MSVC C++ 工具链、Rust、Node.js 24 与 pnpm 10.28.1。在本目录执行以下命令。使用已授权的本地运行素材目录：`AQUA_RIG_DIR`（包含 `q/png` 与 `mature/png` 各 6 张 PNG，未设置时默认回退至仓库根目录 `.local/rig-assets`），可选通过 `AQUA_SPRITE_DIR` 指定 Q 版 `aqua-sprite-pack` 目录（默认 `.local/sprite-pack/full`）。

```powershell
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm run build:local
Set-Location src-tauri
$env:CARGO_HOME = Join-Path (Get-Location).Path '.cargo-home'
$env:CARGO_TARGET_DIR = Join-Path (Get-Location).Path 'target'
cargo fmt --check
cargo test --locked --offline
cargo clippy --release --locked --offline --all-targets -- -D warnings
cargo build --release --locked --offline
.\target\release\aqua-avatar-p0.exe --verify --pets 1
```

无本地素材时可用 `pnpm run build` 验证类型检查与前端构建；实际打包运行需先用 `build:local` 再编译原生宿主。切勿将私有原画、图层或 `.local/` 图集随产物对外分发。`--verify` 会依次检查 1/2/4 宠的窗口、编辑、轮廓、追视、悬浮栏、双态面板与释放；配置了测试设备时可另行运行 `.\target\release\aqua-avatar-p0.exe --verify-jetson --pets 2` 验证流式推理、增量前缀、记忆、停止、隔离与清空。

[Wave 3/4 实测](../../evaluations/results/aqua-v2-wave4-jetson-ctx.md) · [Q 版精灵包 P1 验收](../../evaluations/results/aqua-q-sprite-p1.md) · [alpha.4 实测](../../evaluations/results/aqua-v2-alpha4.md) · [Agent 权限边界](../../packages/contracts/README.md)
