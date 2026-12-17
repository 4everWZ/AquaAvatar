# Aqua Avatar 2.0 桌宠预览

Windows x64 的 `2.0.0-alpha.15` 使用 Tauri 2、系统 WebView2、React 和 TypeScript。角色正式名称为 **Aqua**（「大肥鱼」为昵称，包 ID 为 `dafeiyu`）。两种形态共用本地生活状态。Chibi 采用 Blender 烘焙动作。Mature 使用独立立绘和局部动画。见[本机验证](../../evaluations/results/mainline.md)。

## 在桌面散步

解锁位置，给 Aqua 留出横向空间，悬停后点「动 → 散步」。两种形态都会随脚步移动窗口，走完回到站姿。拖动、进入编辑、锁定位置或切换形态会中止这次散步。没有足够空间时原地停留。安静和活泼模式的[自主散步规则](../../docs/autonomous-life.md)只在满足条件的白天空闲时段生效。

双击打开单句气泡。上方有空间时尖角朝下，靠近屏幕上沿时向侧边排。点右上角对话图标展开记录、记忆和设置。已打开的对话在散步和停步时保持原位，手动拖动后重新跟随。

## 当前动作

- Chibi 可在「动 → 看书」后选择「邀她休息」，03 包在透明舞台上显示小书架。合书、放稳、脱手、转回正面后再走到床边，坐下、盖被和安睡。白天邀请可能延后或被婉拒。
- Mature 的站姿是用户认可的交叠双手原图，保留原来的偏头和鲸尾位置。可散步和安睡。「邀她休息」使用短版，走到新位置后进入睡姿。当前本机包没有 Mature 阅读图，常规版隐藏看书和房间入口。
- 右键或按 F2 进入编辑，F 切形态，Esc 退出。切换形态保留生活事实。从 Chibi 的阅读、坐下或点心动作切到 Mature 时显示交叠双手站姿。
- 两种形态都可用「小憩」直接进入睡姿。

生活记录按宠物存放在应用本地数据目录的 `desktop-v2/pets/pet-<id>/life.json`。新版本与旧版本共用应用数据目录。生活事件与真实聊天分开存放，离线结算规则见[自主生活系统](../../docs/autonomous-life.md)。Jetson v2 已有文字对话，只有服务声明支持时才会协商[结构化邀请](../../evaluations/results/jetson-invitations.md)。当前常驻设备仍用旧版服务。

## 试用新角色和语音

在本机发行目录运行下列命令。双击本机包中的「小水滴.cmd」也可以启动示例。退出后普通启动即可回到 Aqua。

```powershell
.\AquaAvatar.exe --character drop-demo
.\AquaAvatar.exe --character drop-demo --verify
.\AquaAvatar.exe --character drop-demo --verify-life
```

把[独立角色包](../../tools/art-pipeline/drop-demo.md)放入可执行文件旁的 `characters/<id>/`。清单名为 `manifest.json`，身份为 `character.id` 和 `character.displayName`。当前支持单宠、单形态的 `q/full` 精灵。清单须含[共用分镜](../../packages/contracts/bedtime.json)必需动作、吃点心、坐下和[可镜像步态](../../docs/pet-animation.md#可执行的移动规范-v1)。独立 `put_book` 可选。Lite 可在[检视台](../viewer/README.md)检查，不能启动为桌宠。

宿主只读取登记的本机 PNG 与 WebP，每个文件至多 8 MiB，清单至多 1 MiB，图集至多 64 张，全包至多 64 MiB。禁止链接、跨目录和保留标识。启动时读取快照。未通过文件检查的包退出码为 2，后续图集解码或动作校验失败会显示加载错误。不会修改原来的包。按 `desktop-v2/characters/<id>/pets/pet-1` 隔离存档，不继承 Aqua 的人设、Jetson 接口和对话。运行中切换暂未开放。

双击 Aqua，点输入栏旁的电话，再点「接通」才开启本次麦克风。戴耳机可减少扬声器回录。Windows 在本机听写与合成，Jetson v2 接收识别文字、当前活动和本次对话上下文。可以插话改口，听写结果返回时才判定。可随时按「打断」，点「挂断」或按 Esc 结束。锁屏、隐藏角色、关闭气泡都会撤销本次通话。通话不写入文字聊天或记忆，原始音频不上传。不同实例共用一个麦克风名额。详见[语音会话](../../tools/jetson/README.md)。

需要旁置 `aqua-jetson.json`、Windows 中文听写和系统音色。打包时从仓库根目录运行 `node apps/desktop-v2/tools/stage-voice.mjs <发行目录>`，它会建立独立的 `voice` 目录，带上固定版本的 Node 与许可证。目标已有该目录时拒绝覆盖。未安装组件时隐藏语音入口。

在该发行目录单独运行 `AquaAvatar.exe --verify-voice`。此项会用合成问句连接 Jetson，在默认音频设备播放回答，再从气泡点击打断。它检查实际阅读眼神和口型、恢复、挂断、Esc 和文字记录隔离，将结果写入 `verification/voice-1.json`，全程不开麦。

## 用法

- 双击本机便携包的 `AquaAvatar.exe` 启动一只宠物。需要同时显示两只或四只时，在启动命令后加 `--pets 2` 或 `--pets 4`。第一个窗口为 Q 版，其余为成女。
- **追视与交互**。鼠标在 `500 DIP` 范围内驱动追视，静止 2 秒后平滑回中，动作幅度取决于形态和可用图层。未锁定位置时，可用左键拖移位置。轻点或持续抚摸头部触发提示与表情反应。
- **悬停工具栏与双态面板**。鼠标移至角色上方时，工具栏延迟 `250 ms` 显示，移出 `380 ms` 后收起。常用入口有「聊」「动」「静/活」「锁/移」「详」，装配完整阅读包后增加镜头切换和家具选择。双击角色、点「聊」或按 `Win+Alt+A` 可展开或收起贴身对话窗口 `bubble-{id}`。
- **气泡模式与上下文**支持 `compact`（`310×154` 单句气泡和一行输入）与 `expanded`（`380×480` 对话、记忆、场景三标签）切换。每只 Aqua 独立保存已完成对话、长期记忆、`epoch`、`summary` 和旧轮归档 `archive.jsonl`。草稿保留在当前进程。生活状态和情绪单独存档。`AffectBuffer` 结合 `chat`、`late_night`、`quiet_work`、`rest` 等情境调节心情。`<runtime_directive>` 只注入当前待发消息，持久化时剥离。达到 `85%` 上下文阈值时调用 Jetson `compact` 两轮压回 `40%`，支持权威清空记忆。
- **连接设备**：旁置 `aqua-jetson.json`（仅填 SSH 别名）即可接入 Jetson `v2` 服务（默认 `32768` 上下文 + `--cache-ram 256`，参见[Jetson 文字服务](../../tools/jetson-chat/README.md)）；无设备配置时回退到本地试写态，不会向外部发送内容。
- **编辑布局**：通过右键角色、托盘右键或获得焦点时按 `F2` 进入编辑模式，拖动移动位置并拖拽四角按比例连续缩放（`40%`–`220%`），按 `F` 切换形态，按 `Esc` 或点击「完成」恢复轮廓点透。

## 从源码验证

准备 Windows x64、WebView2、MSVC C++ 工具链、Rust、Node.js 24 与 pnpm 10.28.1。在本目录执行以下命令。`AQUA_RIG_DIR` 指向包含 `q/png` 六张图层和 `mature/png/folded.png` 单张透明立绘 的目录，默认 `.local/rig-assets`。`AQUA_SPRITE_DIR` 默认为 `.local/sprite-pack-03/full`，小支架默认取同级 `props` 子目录，可用 `AQUA_PROP_DIR` 指定，两种形态可独立提供 `<form>/sprite/manifest.json` 及图集。两包都会先校验，错放或损坏会中止装配。

Mature 站姿使用 424 × 956 透明 PNG，双眼局部追视。动作图随 `AQUA_RIG_DIR/mature/motion` 装配，文件取自[角色姿态](../../characters/dafeiyu/poses.mjs)和[步态](../../characters/dafeiyu/locomotion.mjs)。本机动作包包含 7 张步态和 1 张睡姿。Chibi 从精灵清单的 `clips.walk` 读取图集、帧时长和支撑脚。03 使用[每秒 30 个独立姿势](../../tools/art-pipeline/walk-03.md)。Windows 单独合成走路层，位置与预乘透明像素一起提交。WebView 保留点选轮廓和控件。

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

日常复测优先用[隔离桌面验收](tools/isolated-qa/README.md)。例如在仓库根执行 `node apps/desktop-v2/tools/isolated-qa/run.mjs alpha.15 --verify-stride --pets 1`。测试在独立 Win32 桌面启动发行包副本，结束后保留本机报告。上方直接运行验收程序会在当前桌面显示窗口。

无本地素材时可用 `pnpm run build` 验证类型检查与前端构建。实际打包运行需先用 `build:local` 再编译原生宿主。切勿将私有原画、图层或 `.local/` 图集随产物对外分发。

后续阅读包单独验收。`AQUA_READING_DIR` 缺省跟随 `AQUA_RIG_DIR`，读取 `mature/reading/manifest.json` 和登记的图层。配齐阅读包后可运行 `node tools/export-reading.mjs` 和 `--verify-room --pets 1`。

`--verify` 分别传入 `--pets 1`、`2`、`4` 检查窗口、编辑、轮廓、追视、悬浮栏、双态面板与释放。`--verify-life` 使用内存存档、模拟对话阶段和真实 WebView2 检查跨形态状态及就寝动作，检查 03 的独立放书帧、原生支架像素和书本位置。旧包缺少放书动作时标为未知。Mature 行走后安睡。外部示例另生成 `verification/character-1.json` 和 `verification/character-life-1.json`。`--verify-stride` 检查菜单触发散步、原生动作层、回执帧间隔、位移、聊天定位与锁定。验收实例在独立桌面也可运行，保留托盘回调检查，跳过真实托盘图标与全局热键。报告位于可执行文件旁的 `verification/life-1.json` 和 `verification/stride-1.json`。这些检查均离线运行。设置环境变量 `AQUA_VERIFY_PORTRAIT=1` 时，`--verify` 还会在本地报告的 `portrait` 字段写入切到 Mature 时角色画布的 PNG 数据网址，供原图对照。

配置了测试设备时可另行运行 `.\target\release\aqua-avatar-p0.exe --verify-jetson --pets 2` 验证流式推理、增量前缀、记忆、停止、隔离与清空。

[Wave 3/4 实测](../../evaluations/results/aqua-v2-wave4-jetson-ctx.md) · [Q 版精灵包 P1 验收](../../evaluations/results/aqua-q-sprite-p1.md) · [alpha.4 实测](../../evaluations/results/aqua-v2-alpha4.md) · [Agent 权限边界](../../packages/contracts/README.md)
