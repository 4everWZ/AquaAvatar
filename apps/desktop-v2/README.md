# Aqua Avatar 2.0 桌宠预览

Windows x64 的 `2.0.0-alpha.10` 使用 Tauri 2、系统 WebView2、React 和 TypeScript。角色正式名称为 **Aqua**（「大肥鱼」为昵称，包 ID 为 `dafeiyu`）。两种形态共用本地生活状态。Chibi 采用 Blender 烘焙动作。Mature 使用[端正站姿和透明阅读小景](../../evaluations/results/mature-nook.md)，另有坐下、吃点心、小憩、散步和就寝的透明差分。

## 在桌面散步

解锁位置，给 Aqua 留出横向空间，悬停后点「动 → 散步」。两种形态都会随脚步移动窗口，走完回到站姿。拖动、进入编辑、锁定位置或切换形态会中止这次散步。没有足够空间时原地停留。安静和活泼模式的[自主散步规则](../../docs/autonomous-life.md)只在满足条件的白天空闲时段生效。

## 查看 Mature 捧书

1. 在桌宠上右键进入编辑，按 F 切到常规版，按 Esc 完成。悬停后点「动 → 看书」。默认显示透明小景，角色、鲸尾、沙发与茶桌完整入画。她可以拿着书抬眼回应。
2. 在「详 → 状态」打开「常规版阅读时显示完整房间」，可切换「全景」与「近景」。设置按每只宠物保存在 `desktop-v2/pets/pet-<id>/room.json`。关闭后立即回到小景，保留阅读进度。普通模式下只有角色和显示的控件接收点击，家具、投影、腿与鲸尾间的空隙可点到下方窗口。
3. 点「家具」临时展开全景。窗边小屋里，点左侧桌上的书邀请继续阅读，点沙发右侧的靠垫邀请休息。旧包保留沙发和床的入口。选中一次、按 Esc、隐藏窗口、进入编辑或离开房间都会退出选择。已有安排可点「动 → 取消邀请」。
4. 离线预览文件 `reading.html` 可独立切换透明小景、近景、全景、全身和特写，演示安静阅读与回应，不连接服务或改动生活进度。

## 试用睡前流程

1. 在任一形态上悬停，点「动 → 看书」。思考和说话期间保留阅读动作。当前 Chibi 阅读片段的表情细节受图包限制。
2. 点「动 → 邀她休息」。白天可能先继续阅读，夜间或疲倦时进入合书、起身、行走、坐床、入被。期间可点「取消邀请」。菜单里的「小憩」仍是直接指定姿态的快捷操作。
3. 阅读中或入睡后按 F2 进入编辑，再按 F 切形态。在「详 → 状态」查看精力、位置和最近记录。Mature 合书时收起阅读房间，后续使用透明差分。位置锁定或可走空间不足时，可跳过窗口位移继续就寝。

两种形态的菜单散步与就寝流程均已通过 [Windows 实机验证](../../evaluations/results/mature-stroll.md)。[V2 的 34 张整图](../../evaluations/results/mature-bedtime-v2.md)单独用于离线连播。

生活记录按宠物存放在应用本地数据目录的 `desktop-v2/pets/pet-<id>/life.json`。新版本与旧版本共用应用数据目录。生活事件与真实聊天分开存放，离线结算规则见[自主生活系统](../../docs/autonomous-life.md)。Jetson v2 提供文字对话，结构化活动意愿尚未接入。

## 用法

- 双击本机便携包的 `AquaAvatar.exe` 启动一只宠物。需要同时显示两只或四只时，在启动命令后加 `--pets 2` 或 `--pets 4`。第一个窗口为 Q 版，其余为成女。
- **追视与交互**。鼠标在 `500 DIP` 范围内驱动追视，静止 2 秒后平滑回中，动作幅度取决于形态和可用图层。未锁定位置时，可用左键拖移位置。轻点或持续抚摸头部触发提示与表情反应。
- **悬停工具栏与双态面板**。鼠标移至角色上方时，工具栏延迟 `250 ms` 显示，移出 `380 ms` 后收起。常用入口有「聊」「动」「静/活」「锁/移」「详」，阅读时增加镜头切换和家具选择。双击角色、点「聊」或按 `Win+Alt+A` 可展开或收起贴身对话窗口 `bubble-{id}`。
- **气泡模式与上下文**支持 `compact`（`340×176` 单行速聊）与 `expanded`（`380×480` 对话、记忆、场景三标签）切换。每只 Aqua 独立保存已完成对话、长期记忆、`epoch`、`summary` 和旧轮归档 `archive.jsonl`。草稿保留在当前进程。生活状态和情绪单独存档。`AffectBuffer` 结合 `chat`、`late_night`、`quiet_work`、`rest` 等情境调节心情。`<runtime_directive>` 只注入当前待发消息，持久化时剥离。达到 `85%` 上下文阈值时调用 Jetson `compact` 两轮压回 `40%`，支持权威清空记忆。
- **连接设备**：旁置 `aqua-jetson.json`（仅填 SSH 别名）即可接入 Jetson `v2` 服务（默认 `32768` 上下文 + `--cache-ram 256`，参见[Jetson 文字服务](../../tools/jetson-chat/README.md)）；无设备配置时回退到本地试写态，不会向外部发送内容。
- **编辑布局**：通过右键角色、托盘右键或获得焦点时按 `F2` 进入编辑模式，拖动移动位置并拖拽四角按比例连续缩放（`40%`–`220%`），按 `F` 切换形态，按 `Esc` 或点击「完成」恢复轮廓点透。

## 从源码验证

准备 Windows x64、WebView2、MSVC C++ 工具链、Rust、Node.js 24 与 pnpm 10.28.1。在本目录执行以下命令。`AQUA_RIG_DIR` 指向包含 `q/png`、`mature/png` 各六张授权 PNG 的目录，默认 `.local/rig-assets`。`AQUA_SPRITE_DIR` 默认为 `.local/sprite-pack/full`，两种形态可独立提供 `<form>/sprite/manifest.json` 及图集。两包都会先校验，错放或损坏会中止装配。

可选的 `AQUA_READING_DIR` 默认指向 `.local/reading`。按[美术规范](../../docs/mature-art.md)准备 `mature/reading/manifest.json`、清单内 PNG 和 `mature/reading/room.png`。同目录的 `nook.png` 与房间图等大且含透明通道。缺少小景时默认只显示透明角色。`mature/png/01.reading.json` 标记原位配准的六层站姿包，须与六张 PNG 一起更新。预览导出和 `--verify-room` 需要阅读包，其他构建可省略该包。

在同一 `AQUA_READING_DIR` 下准备 `mature/motion/`。该目录可省略，提供时须按[运行图清单](../../characters/dafeiyu/locomotion.mjs)配齐 18 张透明 PNG。Chibi 走路沿用完整精灵包中 `walk.webp` 的 12 帧。双形态实测需同时装配阅读包、Mature 动作包和完整 Chibi 包，出图与落脚点见[动画制作规范](../../docs/pet-animation.md)。

```powershell
pnpm install --frozen-lockfile --ignore-scripts
pnpm test
pnpm run build:local
node tools/export-reading.mjs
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
.\target\release\aqua-avatar-p0.exe --verify-room --pets 1
```

无本地素材时可用 `pnpm run build` 验证类型检查与前端构建。实际打包运行需先用 `build:local` 再编译原生宿主。切勿将私有原画、图层或 `.local/` 图集随产物对外分发。

`--verify-room` 使用交互 Windows 会话和受控的底层窗口，检查两个镜头、尾巴与轮廓空隙、原位回答、工具栏、临时家具、缩放移动、隐藏恢复和退出。报告见 `verification/room-1.json`。`node tools/export-reading.mjs` 将已装配的阅读资源导出为 `AQUA_READING_DIR` 下的 `reading.html`，默认路径为 `.local/reading/reading.html`。构建与导出请使用同一目录。

`--verify` 分别传入 `--pets 1`、`2`、`4` 检查窗口、编辑、轮廓、追视、悬浮栏、双态面板与释放。`--verify-life` 使用内存存档、模拟对话阶段和真实 WebView2 检查跨形态状态及就寝动作，装配 Mature 动作包后也检查常规版就寝。`--verify-stride` 检查从菜单触发散步、窗口实际位移和锁定。报告位于可执行文件旁的 `verification/life-1.json` 和 `verification/stride-1.json`。这些检查均离线运行。

配置了测试设备时可另行运行 `.\target\release\aqua-avatar-p0.exe --verify-jetson --pets 2` 验证流式推理、增量前缀、记忆、停止、隔离与清空。

[Wave 3/4 实测](../../evaluations/results/aqua-v2-wave4-jetson-ctx.md) · [Q 版精灵包 P1 验收](../../evaluations/results/aqua-q-sprite-p1.md) · [alpha.4 实测](../../evaluations/results/aqua-v2-alpha4.md) · [Agent 权限边界](../../packages/contracts/README.md)
