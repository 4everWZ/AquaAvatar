# Aqua Avatar 2.0 桌宠预览

Windows x64 的 `2.0.0-alpha.12` 使用 Tauri 2、系统 WebView2、React 和 TypeScript。角色正式名称为 **Aqua**（「大肥鱼」为昵称，包 ID 为 `dafeiyu`）。两种形态共用本地生活状态。Chibi 采用 Blender 烘焙动作。Mature 使用独立立绘和局部动画。见[本机验证](../../evaluations/results/mainline.md)。

## 在桌面散步

解锁位置，给 Aqua 留出横向空间，悬停后点「动 → 散步」。两种形态都会随脚步移动窗口，走完回到站姿。拖动、进入编辑、锁定位置或切换形态会中止这次散步。没有足够空间时原地停留。安静和活泼模式的[自主散步规则](../../docs/autonomous-life.md)只在满足条件的白天空闲时段生效。

## 当前动作

- Chibi 可在「动 → 看书」后选择「邀她休息」，包括合书、起身、走到床边、坐下、盖被与安睡。白天邀请可能延后或被婉拒。
- Mature 的站姿是用户认可的交叠双手原图，保留原来的偏头和鲸尾位置。可散步和安睡。「邀她休息」使用短版，走到新位置后进入睡姿。当前本机包没有 Mature 阅读图，常规版隐藏看书和房间入口。
- 右键或按 F2 进入编辑，F 切形态，Esc 退出。切换形态保留生活事实。从 Chibi 的阅读、坐下或点心动作切到 Mature 时显示交叠双手站姿。
- 两种形态都可用「小憩」直接进入睡姿。

生活记录按宠物存放在应用本地数据目录的 `desktop-v2/pets/pet-<id>/life.json`。新版本与旧版本共用应用数据目录。生活事件与真实聊天分开存放，离线结算规则见[自主生活系统](../../docs/autonomous-life.md)。Jetson v2 提供文字对话，结构化活动意愿尚未接入。

## 用法

- 双击本机便携包的 `AquaAvatar.exe` 启动一只宠物。需要同时显示两只或四只时，在启动命令后加 `--pets 2` 或 `--pets 4`。第一个窗口为 Q 版，其余为成女。
- **追视与交互**。鼠标在 `500 DIP` 范围内驱动追视，静止 2 秒后平滑回中，动作幅度取决于形态和可用图层。未锁定位置时，可用左键拖移位置。轻点或持续抚摸头部触发提示与表情反应。
- **悬停工具栏与双态面板**。鼠标移至角色上方时，工具栏延迟 `250 ms` 显示，移出 `380 ms` 后收起。常用入口有「聊」「动」「静/活」「锁/移」「详」，装配完整阅读包后增加镜头切换和家具选择。双击角色、点「聊」或按 `Win+Alt+A` 可展开或收起贴身对话窗口 `bubble-{id}`。
- **气泡模式与上下文**支持 `compact`（`340×176` 单行速聊）与 `expanded`（`380×480` 对话、记忆、场景三标签）切换。每只 Aqua 独立保存已完成对话、长期记忆、`epoch`、`summary` 和旧轮归档 `archive.jsonl`。草稿保留在当前进程。生活状态和情绪单独存档。`AffectBuffer` 结合 `chat`、`late_night`、`quiet_work`、`rest` 等情境调节心情。`<runtime_directive>` 只注入当前待发消息，持久化时剥离。达到 `85%` 上下文阈值时调用 Jetson `compact` 两轮压回 `40%`，支持权威清空记忆。
- **连接设备**：旁置 `aqua-jetson.json`（仅填 SSH 别名）即可接入 Jetson `v2` 服务（默认 `32768` 上下文 + `--cache-ram 256`，参见[Jetson 文字服务](../../tools/jetson-chat/README.md)）；无设备配置时回退到本地试写态，不会向外部发送内容。
- **编辑布局**：通过右键角色、托盘右键或获得焦点时按 `F2` 进入编辑模式，拖动移动位置并拖拽四角按比例连续缩放（`40%`–`220%`），按 `F` 切换形态，按 `Esc` 或点击「完成」恢复轮廓点透。

## 从源码验证

准备 Windows x64、WebView2、MSVC C++ 工具链、Rust、Node.js 24 与 pnpm 10.28.1。在本目录执行以下命令。`AQUA_RIG_DIR` 指向包含 `q/png` 六张图层和 `mature/png/folded.png` 单张透明立绘 的目录，默认 `.local/rig-assets`。`AQUA_SPRITE_DIR` 默认为 `.local/sprite-pack/full`，两种形态可独立提供 `<form>/sprite/manifest.json` 及图集。两包都会先校验，错放或损坏会中止装配。

Mature 站姿使用 424 × 956 透明 PNG，双眼局部追视。动作图随 `AQUA_RIG_DIR/mature/motion` 装配，文件取自[角色姿态](../../characters/dafeiyu/poses.mjs)和[步态](../../characters/dafeiyu/locomotion.mjs)。本机动作包包含 7 张步态和 1 张睡姿。Chibi 步态来自完整精灵包的 `walk.webp`。

```powershell
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm run build:local
Set-Location src-tauri
$env:CARGO_HOME = Join-Path (Get-Location).Path '.cargo-home'
$env:CARGO_TARGET_DIR = Join-Path (Get-Location).Path 'target'
cargo fmt --check
cargo test --locked --offline
cargo test --locked --offline native_layered_room -- --ignored
cargo clippy --release --locked --offline --all-targets -- -D warnings
cargo build --release --locked --offline
.\target\release\aqua-avatar-p0.exe --verify --pets 1
.\target\release\aqua-avatar-p0.exe --verify-life --pets 1
.\target\release\aqua-avatar-p0.exe --verify-stride --pets 1
```

无本地素材时可用 `pnpm run build` 验证类型检查与前端构建。实际打包运行需先用 `build:local` 再编译原生宿主。切勿将私有原画、图层或 `.local/` 图集随产物对外分发。

后续阅读包单独验收。`AQUA_READING_DIR` 缺省跟随 `AQUA_RIG_DIR`，读取 `mature/reading/manifest.json` 和登记的图层。配齐阅读包后可运行 `node tools/export-reading.mjs` 和 `--verify-room --pets 1`。

`--verify` 分别传入 `--pets 1`、`2`、`4` 检查窗口、编辑、轮廓、追视、悬浮栏、双态面板与释放。`--verify-life` 使用内存存档、模拟对话阶段和真实 WebView2 检查跨形态状态及就寝动作，当前分别验证 Chibi 完整就寝和 Mature 行走后安睡。`--verify-stride` 检查从菜单触发散步、窗口实际位移和锁定。报告位于可执行文件旁的 `verification/life-1.json` 和 `verification/stride-1.json`。这些检查均离线运行。设置环境变量 `AQUA_VERIFY_PORTRAIT=1` 时，`--verify` 还会在本地报告的 `portrait` 字段写入切到 Mature 时角色画布的 PNG 数据网址，供原图对照。

配置了测试设备时可另行运行 `.\target\release\aqua-avatar-p0.exe --verify-jetson --pets 2` 验证流式推理、增量前缀、记忆、停止、隔离与清空。

[Wave 3/4 实测](../../evaluations/results/aqua-v2-wave4-jetson-ctx.md) · [Q 版精灵包 P1 验收](../../evaluations/results/aqua-q-sprite-p1.md) · [alpha.4 实测](../../evaluations/results/aqua-v2-alpha4.md) · [Agent 权限边界](../../packages/contracts/README.md)
