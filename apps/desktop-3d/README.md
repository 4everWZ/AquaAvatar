# Aqua Desktop 3D 实验宿主

本机运行包位于 `.local/deliveries/<版本>/`。双击 `Aqua.exe`，右键 Windows 托盘图标可退出、隐藏或恢复。运行包只取相邻的 `models/` 和设备设置。第 18 版用于工程联调，美术尚未通过。

源码启动在仓库根目录运行。Windows 构建依赖项目锁文件、本机 WebView2、`src-tauri/icons/icon.ico` 和本地双形态 GLB。开发和打包共用 [模型里程碑](model-milestone.txt)。开发入口在缺少对应文件时依次回退到 `r17_current` 和 v1，也可用 `pnpm run desktop:run -- --legacy-model` 指定 v1。打包缺文件时报错。模型和图标不随代码分发。

```powershell
pnpm run motion:train-navigation
pnpm run motion:evaluate-navigation
pnpm run desktop:run
```

前两条用于首次生成与复验[本地导航网络](../../tools/motion-train/README.md)。已生成 `.local/models/navigation-policy.json` 时可直接执行第三条。缺失或损坏会显示「基础导航」，此时姿态网络仍工作，位移由基础控制器接管。

`src-tauri/build.rs` 将列出的 ES 模块与样式放入忽略的构建目录。实际入口是 [index.html](dist/index.html) 与 [desktop.mjs](src/desktop.mjs)。[App.tsx](src/App.tsx) 仍是 React 试验面板，两个入口共用 [stomach.mjs](src/stomach.mjs)。纯浏览器入口见 [Runtime](../../packages/aqua-avatar-runtime/preview.html)。

## 操作

「动」里的吃点心、坐下、小憩、看书和站立在两种形态中都可直接使用。散步由宿主在可达区域选点，锁定位置后禁用。到达后身体逐渐朝向桌面使用者，眼神仍可看向别处。「邀她休息」交给生活系统判断，可以接受、推迟或拒绝。书、座垫和点心由骨骼锚点定位，准备阅读的画面不会增加书签进度。

- 默认只显示角色。鼠标停在她身上会出现旧版快捷栏。「聊」或双击打开独立气泡，「动」展开动作，「活 / 静」切换活动偏好，「移 / 锁」切换锁定，「详」打开完整面板。托盘可恢复窗口和打开设置。注册成功时 Win+Alt+A 也能打开或收起聊天。
- 拖动角色可接管移动。右键或 F2 进入编辑，拖四角等比缩放，F 切形态，Esc 退出。对话气泡展开后可查看记忆和状态。「状态 → 书架与暂存文件 → 打开」进入桌面与物品面板，可查决策来源和导航方式。
- 底边为地面，上方可空游。相邻显示器的可用区能无重叠、无空洞拼成矩形时允许跨屏，其他布局限当前工作区。按窗口实际尺寸扣除边界。手选目的地或暂停可接管导航，锁定禁用选点与自主位移。
- 切换形态保留同一个运动引擎和个人会话。新模型解析、贴图和首帧成功后才替换画布。浏览器渲染器与 Windows 入口共用真实关节映射。Mature 缺独立鳍耳绑定。
- [Jetson](../../tools/jetson-chat/README.md) 读取可执行文件旁的 `aqua-jetson.json`，仅开发入口在缺少文件时查询 `.local/jetson/aqua-jetson.json`。配置有效时默认启用自主决策。可关闭 Jetson 改用本地策略。勾选「自由探索」让 Aqua 主动选择要去的地方，取消后偏安静。三项开关保存在本机。无设备配置时聊天禁用。
- 可见时由 [Chat 与 Life](../../docs/autonomous-life.md) 评估是否需要新意图。Jetson 可保持、停下、自选位置或改向。窗口位置由宿主回读。前台对话、接管、隐藏和免打扰能撤销旧授权，推理失败时回退本地策略。
- 书架内置一篇读物，可粘贴获准正文赠书。生活与书签保存在宿主自己的应用数据目录。取书、落座和逐段阅读还缺真实的道具、接触和注视回执。页面不会用计时器推进书签。
- 拖入文件只暂存元数据和预览哈希。退回不会移动原件。整理与撤销走宿主策略和账本，默认文件白名单为空。当前实验窗口队列和撤销账本在进程内，重启不保留。此入口尚无整理计划编辑器。

`care_tick` 接受宿主提供的获准观察量。透明区按角色当前轮廓点透。启用 Jetson 且允许自主活动时，宿主可报告指针经过、近处停留或伸展范围边缘等离散信息。指针坐标和射线交点留在本机。新目标可提前提供一次决策机会，受决策间隔限制。Aqua 可继续当前活动、移动或独立调整尾姿。仅有有效追踪意图时才跟踪目标，离开范围、身体遮挡或撤销授权会释放追踪。不会移动或锁定系统指针。未启用桌面内容采集、视频内容识别或完整 AquaSpace 房间。

## 本机回归

```powershell
cargo test --locked --manifest-path apps/desktop-3d/src-tauri/Cargo.toml --features desktop-tauri
node --test "apps/desktop-3d/src/*.test.mjs"
pnpm run desktop:run -- --verify-desktop
```

也可向本机运行包传入相同的验收参数。隐藏 WebView2 使用内存会话检查双形态非空透明画面、往返切换、窗口落地、合成赠书、暂存队列、自主移动中换形和实测回执。默认不调用设备。仅在授权联调时替换最后一个参数。

- `--verify-desktop` 还会注册隐藏托盘图标，用合成指针验证透明处和角色命中、悬停与移出、右键与 Esc、双击气泡、记忆增删和锁定双向更新。不会注册全局快捷键。
- `--verify-poses` 在本机生成双形态姿势对照，包含屈膝、移动、转向、伸直、抬高、绕合成点和回落。查阅 `.local/reviews/runtime/` 最新结果，检查轮廓、折角、接地和遮挡。生成成功仅表示完成采样与侧边裁切检查。
- `--verify-actions` 在内存会话中点击两种形态的七个菜单项，检查生活回执、姿势混合、实际到达和朝向。检查同目录的画面，确认坐姿支撑、手与道具的相对位置。另需在日常窗口检查实际鼠标可达性。
- `--observe-motion` 可选记录实际运行画面。单独使用时仍是日常会话，可与 `--verify-roam` 组合使用内存会话。每个形态对移动、自由尾姿和指针追踪各至多采一组八帧，保存在同一审查目录。只采角色画布，追踪时标出相对指针位置。标准输出包含离散观察、最近一次选择、当前步骤和尾部参数，连续相同的选择记录可能来自同一次决策。默认关闭。
- `--verify-jetson` 使用真实设备和合成白天状态，最多提供六次决策机会，必须观察到设备自主选点、神经导航和到达。调试构建可以追加 `--verify-model=里程碑名` 核对本地候选，不改变日常入口。
- `--verify-roam` 使用真实时钟和设备，最多观察 125 秒，首个目标到达后换形。要求两次来自设备的目标及两次实际到达。停留或入睡可导致未达标。两项验证均不读取个人生活存档，不代表造型、步态观感或长期陪伴通过。

## 从当前提交生成本机版本

使用已验证的模型和导航权重。脚本以当前 Git 短版本号建目录，拒绝覆盖旧包。包内包括设备配置时只供本人本机使用。

```powershell
cargo build --release --locked --manifest-path apps/desktop-3d/src-tauri/Cargo.toml --features desktop-tauri
& ./apps/desktop-3d/package-local.ps1
```
