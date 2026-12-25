# Aqua Desktop 3D 实验宿主

本机当前试用入口是 `.local/deliveries/current/Aqua.exe`（程序源版本 `a008fca`，上一个固定版 `735a924` 保存在相邻的 `rollback/`）。默认启动时 Aqua 会醒来；常规版地坐小憩时轻点露出的左／右袖，她会醒来朝触侧看一眼，再站稳。抓住角色移到屏幕边上不会触发系统贴靠或放大；右键 Windows 托盘图标可退出、隐藏或恢复；保留相邻的 `models/`。这个独立试用版不带私人设备配置。需要原先已交付的对照，可直接用 `.local/deliveries/3886b02-preview/Aqua.exe`。

源码启动在仓库根目录运行。Windows 构建依赖项目锁文件、本机 WebView2、`src-tauri/icons/icon.ico` 和本地双形态 GLB。开发和打包共用 [模型里程碑](model-milestone.txt)。开发入口在缺少对应文件时依次回退到 `r17_current` 和 v1，也可用 `pnpm run desktop:run -- --legacy-model` 指定 v1。打包缺文件时报错。模型和图标不随代码分发。

```powershell
pnpm run motion:train-navigation
pnpm run motion:evaluate-navigation
pnpm run desktop:run
```

前两条用于首次生成与复验[本地导航网络](../../tools/motion-train/README.md)。已生成 `.local/models/navigation-policy.json` 时可直接执行第三条。缺失或损坏会显示「基础导航」，此时姿态网络仍工作，位移由基础控制器接管。

`src-tauri/build.rs` 将列出的 ES 模块与样式放入忽略的构建目录。实际入口是 [index.html](dist/index.html) 与 [desktop.mjs](src/desktop.mjs)。[App.tsx](src/App.tsx) 仍是 React 试验面板，两个入口共用 [stomach.mjs](src/stomach.mjs)。纯浏览器入口见 [Runtime](../../packages/aqua-avatar-runtime/preview.html)。

## 操作

「动 → 放个浮泡」会给她一个能用手拨开的球。她伸手前，你可以直接点露出的球面抢先拨开，也可以从原菜单推开。球移走后，原位置立即恢复透传。复验：`python -B apps/desktop-3d/tests/bubble_geometry_host.py --package .local/deliveries/candidate-preview/Aqua.exe --test-package-air-ball --with-direct-hand-ball --system-renderer`。

抓着站立读书的角色横向拖动时，头和后发束会轻微跟随，双手仍贴书。复验：`python -B apps/desktop-3d/tests/bubble_geometry_host.py --package .local/deliveries/candidate-preview/Aqua.exe --test-package-editor --with-held-drag-response --system-renderer`。[实机范围与画格](../../evaluations/results/desktop-autonomy.md#拖动持书角色，保持手与书)。

桌面形态下，鼠标移到 Aqua 身上，点「动作 → 放两颗玩具珠」。她空闲时会选较近的一颗，从来时的一侧停下，短暂低头看珠子。点击她会打断这一眼；点珠子可把它拨到新位置，让她重新选；同一菜单里的「收起玩具」随时结束，免打扰也会收起。活泼模式且允许自主移动时，若她正常睡醒、精力充足、最近没散过步，也可能自己找颗珠子玩。到位后先看它一会儿，精力好的时候会顺手吹一个泡泡。摸摸她，她就把注意力让给你，玩具仍留在原处。免打扰、位置锁定、安静模式或专注情境会停止她自发的一轮；解除后不补播。整个过程离线运行，不占聊天轮次。另可点「动作 → 吹个泡泡」：泡泡从尾叶旁飘过，碰到叶面才会破。尾巴躲开，泡泡就继续飞；再次点击可收起。见[三维碰撞对照](../../evaluations/results/desktop-autonomy.md#三维泡泡与尾叶)和[实机验收](../../evaluations/results/desktop-autonomy.md#角色窗里的两颗虚拟玩具)。

波形按钮可选一段 0.1–12 秒的 WAV。点「试听」在本地听这一段，点「×」可丢弃。要交给模型时再选下面的操作：

- **转成文字**：LFM3 识别普通话，把结果追加在当前输入框末尾并选中；原草稿不被覆盖。可以修改识别内容，点「撤销转写」恢复原草稿，或点原来的发送键加入这段对话。转写本身不发送消息、不自动生成回答，也不播放声音。
- **发送语音**：直接让 Aqua 回原声；输入框里尚未发出的文字留在草稿中。Aqua 用本机配置的 Omni 模型听取并生成原声回复。点「停止」会取消等待或立即中止播放，没播完的词不会作为已说的话存入对话。LFM3 同时生成原声和独立的文字答复。声音播完且文字显示到当前气泡后，文字答复才进入这段对话；它不是原声的逐字稿。中途停止只留下实际播放时长，不保存未展示的文字。原声路径不把输入录音转写成用户文字。本轮不会留存录音、打开麦克风或使用系统朗读。

聊天气泡发送键旁的图片按钮可选一张 PNG、JPEG 或 WebP。选好只显示预览，点 × 可移除；点发送后，Aqua 才会收到这张图和本轮文字。原图路径、文件名、图像字节都不进聊天记录，下一轮仍可根据上一句回答追问。未探测到视觉输入的连接只提供文字，不会把漏掉图片的提问当作已发送。

「动」里的吃点心、坐下、小憩、看书和站立在两种形态中都可直接使用。散步由宿主在可达区域选点，锁定位置后禁用。带已验收步态的隔离包沿最后的行进方向停稳，之后可另行看向使用者；原日用版本沿用到点回正。「邀她休息」交给生活系统判断，可以接受、推迟或拒绝。地坐和小憩直接由地面支撑，不画座垫；书和点心跟随手上的骨骼锚点。准备阅读的画面不会增加书签进度。

- 默认只显示角色。鼠标停在她身上会出现快捷栏。「聊」或双击打开独立气泡，「动」展开动作，「活 / 静」切换活动偏好，「移 / 锁」切换锁定，「详」打开完整面板。托盘可恢复窗口和打开设置。注册成功时 Win+Alt+A 也能打开或收起聊天。
- 使用已修复 Q 表情绑定的隔离试用包时，等她在底边站稳，点「动 → 小桌边歇会儿」。她会把两臂先后轻搭在蓝金小桌上。再点「收起小桌」、触碰、拖动或打开聊天都会中断。小桌有自己的桌脚，角色窗口和对话气泡保持原位；切到常规版后不再显示此项。
- 拖动角色可接管移动。右键或 F2 进入编辑，拖四角等比缩放，F 切形态，Esc 退出。对话气泡展开后可查看记忆和状态。「状态 → 书架与暂存文件 → 打开」进入桌面与物品面板，可查决策来源和导航方式。
- 底边为地面，上方可空游。相邻显示器的可用区能无重叠、无空洞拼成矩形时允许跨屏，其他布局限当前工作区。按窗口实际尺寸扣除边界。手选目的地或暂停可接管导航，锁定禁用选点与自主位移。
- 切换形态保留同一个运动引擎和个人会话。新模型解析、贴图和首帧成功后才替换画布。浏览器渲染器与 Windows 入口共用真实关节映射。Mature 缺独立鳍耳绑定。
- [Jetson](../../tools/jetson-chat/README.md) 读取可执行文件旁的 `aqua-jetson.json`，仅开发入口在缺少文件时查询 `.local/jetson/aqua-jetson.json`。配置有效时默认启用自主决策。可关闭 Jetson 改用本地策略。勾选「自由探索」让 Aqua 主动选择要去的地方，取消后偏安静。三项开关保存在本机。无设备配置时聊天禁用。
- 可见时由 [Chat 与 Life](../../docs/autonomous-life.md) 评估是否需要新意图。Jetson 可保持、停下、自选位置或改向。窗口位置由宿主回读。前台对话、接管、隐藏和免打扰能撤销旧授权，推理失败时回退本地策略。
- 书架内置一篇读物，可粘贴获准正文赠书。生活与书签保存在宿主自己的应用数据目录。取书、落座和逐段阅读还缺真实的道具、接触和注视回执。页面不会用计时器推进书签。
- 拖入文件只暂存元数据和预览哈希。退回不会移动原件。整理与撤销走宿主策略和账本，默认文件白名单为空。当前实验窗口队列和撤销账本在进程内，重启不保留。此入口尚无整理计划编辑器。

`care_tick` 接受宿主提供的获准观察量。透明区按角色当前轮廓点透。启用 Jetson 且允许自主活动时，宿主可报告指针经过、近处停留或伸展范围边缘等离散信息。指针坐标和射线交点留在本机。新目标可提前提供一次决策机会，受决策间隔限制。Aqua 可继续当前活动、移动或独立调整尾姿。仅有有效追踪意图时才跟踪目标，离开范围、身体遮挡或撤销授权会释放追踪。不会移动或锁定系统指针。未启用桌面内容采集、视频内容识别或完整 AquaSpace 房间。

助手文字回复有独立的「系统朗读」按钮：快捷气泡读最近一句；展开聊天后可选某一条。Windows 使用本机已安装的普通话系统音色，并非 Aqua 的 Omni 原声。不会自动播报，用户消息、草稿和未完成的回复没有这个入口。再次点击、关窗、切换形态或进入免打扰会停止，不会给对话多添一条记录。

在展开对话的「状态 → 感知此对话窗的边缘」点「允许 5 分钟」，可在同一处看到窗框是否停稳，或随时停止；在聊天页也可直接点顶部的「窗框感知 · 停止」。只测量当前 Aqua 对话窗自身的位置、大小和显示状态，不读取标题、画面或其他应用。收起或关闭气泡、切换形态、隐藏、免打扰、进入房间模式或到时会终止本次授权；再次展开不续权。此控件不触发聊天、模型调用或身体动作。

## 本机回归

`--verify-chat-readback` 在隐藏原气泡中使用固定的两轮示例对话、实际 Windows 中文合成和离线 Web Audio 接收器，核对编辑／私密内容不可被选读以及停止与撤权。无需 SSH、模型、麦克风或扬声器。

`--verify-chat-transcription-live` 使用与下述原声测试相同的独立测试机和中继，仅需本机 Huihui 合成音。验证原气泡添加普通话、原草稿保留、撤销、修改再发送和可见文字回答。转写能力须单独协商成功；没有这个能力时不显示「转成文字」。

调试验收 `--verify-chat-voice-live` 使用同一台专用测试机的独立 `aqua-companion-omni-pilot` 中继容器，要求 Node 提供原生 WebSocket、`AQUA_LLAMA_PORT` 指向该机的本地测试服务。验收机须有带 flite 的 ffmpeg 和 Windows 本地 Huihui 普通话语音。以 `AQUA_OMNI_CHECK_SSH` 指定测试机后，验证窗口用合成提问、离线 Web Audio 接收与中途停止核对实际送达样点；不使用真实麦克风和扬声器。正式设备仅在能力探测同时确认匹配的 Omni 模型、音频输入和中继运行环境时显示可用。

短录音工作流另有原生合成输入验证。调试构建启用 `desktop-tauri` 后，运行 `python -B apps/desktop-3d/tests/bubble_geometry_host.py --short-recording`。310×154／380×480 的真实 WebView2 都可点「录一段」和「停止录音」、本地试听并丢弃；固定音源经 MediaRecorder 编解码、16 kHz PCM 和离线试听实测约 442 Hz。12 秒自动停止、切换标签和取消都会关闭源；确认前对话保持不变。这里不访问真实设备，日用版仍不显示麦克风入口。正式开放前，应在当前气泡的本地来源和明确录音手势上请求一次设备许可，保留用户同意或拒绝的系统步骤，并验证取消、重开和重启都不会沿用上次授权。WebView2 的[单次请求不写入配置](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2permissionrequestedeventargs3)只解决持久化；仅按权限种类放行达不到这个要求。

开发构建的 `--verify-chat-image-live` 使用隐藏 WebView 和内存会话。将 `AQUA_OMNI_CHECK_SSH` 设为专用测试机的 SSH 别名，先在该机回环地址 18082 启动支持视觉输入的测试模型，再运行 `pnpm run desktop:run -- --verify-chat-image-live`。验收从气泡中选择、移除、重选同一张合成蓝图，检查真实模型看图和不再附图的文字追问，默认设备配置不会更改。

```powershell
cargo test --locked --manifest-path apps/desktop-3d/src-tauri/Cargo.toml --features desktop-tauri
node --test "apps/desktop-3d/src/*.test.mjs"
pnpm run desktop:run -- --verify-desktop
```

也可向本机运行包传入相同的验收参数。隐藏 WebView2 使用内存会话检查双形态非空透明画面、往返切换、窗口落地、合成赠书、暂存队列、自主移动中换形和实测回执。默认不调用设备。仅在授权联调时替换最后一个参数。

- 单窗授权走原状态控件：先在仓库根目录运行 `cargo build --offline --locked --manifest-path apps/desktop-3d/src-tauri/Cargo.toml --features desktop-tauri`，再运行 `python -B apps/desktop-3d/tests/bubble_geometry_host.py`。它在不切换到的独立 Windows 桌面显示自己的真实气泡，核验授权、移动后停稳、撤销和重开；直接在日用桌面传此测试开关不会显示窗口。
- `--verify-window-edge` 在实际隐藏桌面入口中，把当前 Chibi 的渲染轮廓尺寸传给非输入 Windows 桌面上的自建窗口。它检查：同终点的谁靠近谁、稳定 500 ms、授权后双眼短暂转向、遮挡和过期时恢复、切形与免打扰撤权，以及原书签与行走路线不中断。只读测试窗口的有限几何和可见性，不读日常窗口；截图写入 `.local/reviews/runtime/window-edge-reading.png`。从仓库根目录也可运行 `cargo run --offline --locked --manifest-path apps/desktop-3d/src-tauri/Cargo.toml --features desktop-tauri -- --verify-window-edge`。
- 从同一正式宿主复验窗沿选择：`--verify-window-edge-decisions`（无后端）、`--verify-window-edge-decisions-timing`（合成的延迟/撤权对照）、`--verify-window-edge-decisions-live`（真实本地模型）。真机和无模型用相同的空闲→阅读→阅读→空闲顺序；模型不收原始几何或书本内容，只可选忽略或短暂注视。`-live` 需设置 `AQUA_OMNI_CHECK_SSH` 并在核准的专用测试机 `127.0.0.1:18082` 启动 LFM3-Omni-2B；不会回退到日常 Orin 或付费服务。该验收在创建自有窗口前建立一次限时 SSH 中继，仅确认模型已就绪；看到确实移近、停稳的窗沿后才询问。运行结束关闭通道，取消、错序和传输超时不会重新发送。实测见[窗沿选择的两次 ABBA 对照](../../evaluations/results/desktop-autonomy.md#受控窗沿真实模型是否来得及决定)。
- 比较相同读姿下的触碰线索：在 `--verify-window-edge-decisions` 后追加 `--with-window-contact`。它按「点到当前角色、点空、点空、点到」从真实渲染和原生触碰收据建立输入，输出接触到移窗/机会的时间、书签与读姿。复验真实选择时，确认工作站 GPU0 及专用服务可用，沿用上条中继，从同一调试宿主运行 `aqua-desktop-3d.exe --verify-window-edge-decisions-live --with-window-contact`；每次用独立的临时 `WEBVIEW2_USER_DATA_FOLDER`。无后端时只验证输入链，不能记作模型忽略。
- `--verify-desktop` 还会注册隐藏托盘图标，用合成指针验证透明处和角色命中、悬停与移出、右键与 Esc、双击气泡、记忆增删和锁定双向更新。不会注册全局快捷键。
- `--verify-poses` 在本机生成双形态姿势对照，包含屈膝、移动、转向、伸直、抬高、绕合成点和回落。查阅 `.local/reviews/runtime/` 最新结果，检查轮廓、折角、接地和遮挡。生成成功仅表示完成采样与侧边裁切检查。
- `--verify-actions` 在内存会话中点击两种形态的七个菜单项，检查生活回执、姿势混合、实际到达和朝向。检查同目录画面中的坐姿支撑、手与道具位置以及眼部特写。最后两行依次为平视、左右看、上下看、斜视、半闭和闭眼。另需在日常窗口检查鼠标可达性。
- `--observe-motion` 可选记录实际运行画面。单独使用时仍是日常会话，可与 `--verify-roam` 组合使用内存会话。每个形态对移动、自由尾姿和指针追踪各至多采一组八帧，保存在同一审查目录。只采角色画布，追踪时标出相对指针位置。标准输出包含离散观察、最近一次选择、当前步骤和尾部参数，连续相同的选择记录可能来自同一次决策。默认关闭。
- `--verify-jetson` 使用真实设备和合成白天状态，最多提供六次决策机会，必须观察到设备自主选点、神经导航和到达。调试构建可以追加 `--verify-model=里程碑名` 核对本地候选，不改变日常入口。
- `--verify-roam` 使用真实时钟和设备，最多观察 125 秒，首个目标到达后换形。要求两次来自设备的目标及两次实际到达。停留或入睡可导致未达标。两项验证均不读取个人生活存档，不代表造型、步态观感或长期陪伴通过。

- 文件投喂在松手时按当前可见蒙皮或已展开的专用投喂区判定。透明留白、遮挡道具和普通 UI 不登记文件，聊天图片继续按单轮预览。`python -B apps/desktop-3d/tests/bubble_geometry_host.py --stomach-drop` 在真实私有 WebView2、144 DPI 下用一份合成文件复验两形态、阻止区和原件保留；原生事件在测试中注入，物理系统拖放另测。
- `python -B apps/desktop-3d/tests/bubble_geometry_host.py --support` 在非输入桌面用独立 Aqua 测试窗沿验证蒙皮鞋底承重、触碰打断和关窗回执；实测图写入 `.local/reviews/runtime/ledge-support.png`。
- `python apps/desktop-3d/tests/bubble_geometry_host.py --contact` 复验双形态的可见尾/鞋/脸遮挡、阅读时的局部回弹及重复触碰冷却，以及动作菜单里的三维泡泡，生成 `.local/reviews/runtime/skinned-touch.png` 与 `fluke-bubble.png`。需要先重编调试宿主，全程只接触测试自己创建的窗口。

## 从当前提交生成本机版本

正式的圆梢配对包自普通 Q 来访策略接通后，新增 `courtesy-visit` 一项验收：在同一程序里，先用自有子窗无按键移动触发行礼和持书接管，再用零参数启动检验 Q → 常规 → Q 的动作归属与静默。`488b459` 是首个通过这项检查的固定试用版，总计 19 项。旧版保留当时的验收收据。

**研发验证先用唯一候选。** 在原实验分支运行 ./apps/desktop-3d/package-local.ps1 -IsolatedPreview -ReviewedCombinedChibi -TrialOnly，生成或安全替换 .local/deliveries/candidate-preview/Aqua.exe。TrialOnly 不可晋级；可用 python apps/desktop-3d/tests/native_walk_host.py --exe .local/deliveries/candidate-preview/Aqua.exe --form chibi --mode scale --system-renderer 在非输入桌面触发真实菜单散步（两形态与 baseline/scale/body 对照同前）。原生证据保留在 .local/reviews，不复制成每提交一份包。

**双形态静息档。** 固定试用程序的圆梢常规模型使用 `qm-quiet-30hz-mature-rounded`；宿主核对两件实际模型和 Q 后冠图，才让各自的清醒安静状态降低绘制频率。两款都保留发束骨链与输入唤醒，Q 有原鳍骨；常规版不取得 Q 小桌权限。`--full-rate` 只撤销降频，不换动作、模型或材质。旧 Q 专档仍只适用于 Q。实际提交周期、整窗开销及全速回滚见[同窗资源验收](../../evaluations/results/desktop-autonomy.md#同一真实绘制下的-q-后发与安静开销)。

清醒地坐的研发观测复用这套许可和全速回退：只有前一帧已实际画出本人、同一活动与模型、双脚和地面支撑均稳定，才可降低节拍。起坐、睡眠、阅读、触碰和撤权仍走即时绘制。在同一隔离候选运行 `python -B apps/desktop-3d/tests/bubble_geometry_host.py --package .local/deliveries/candidate-preview/Aqua.exe --system-renderer --test-package-idle-profile active --expect-rear-hair-idle-trial --expect-rounded-dual-idle-profile --with-awake-sit --with-floor-sit --expect-mature-floor-rest`，再把 `active` 换为 `rollback`；两次只读实际生效的普通策略和真实窗口资源。用 `python -B apps/desktop-3d/tests/rear_hair_review.py ACTIVE_REPORT.json ROLLBACK_REPORT.json` 配对两条记录；它检查同一候选、模型、渲染设置、支撑世代、触碰和进程组 CPU。不带该组合的原地坐检验继续独立核对全速落座过渡。

**接触步态的研发对照。** 原生宿主在同一程序读取当前模型与导航配置后选择普通步态：已有 `r18-flow-ground-walk` 是对照，`r18-contact-phase` 候选按照两种实际骨架的接触相位走。构建时不选 `-RoundedMatureContact` 仍可得到原对照；目前固定试用程序使用 `r18-contact-phase-mature-rounded`。两次 `native_walk_host.py --mode package --raf-mode legacy --system-renderer` 取相同形态、同一路线（左行另加 `--mirror`）；用 `python -B apps/desktop-3d/tests/compose_native_walk.py <old-run> <candidate-run> <empty-output> --axis sourceSteps` 对齐自己的角色画面和窗口坐标，标注取样缺口。默认只写影片与时序清单。见[本机三路结果](../../evaluations/results/desktop-autonomy.md#中性全身动作给-q-的步态参照)。

实际用户入口布局与任意位置散步复验（隔离包零参数）：`python -B apps/desktop-3d/tests/ordinary_presence_host.py --package .local/deliveries/candidate-preview/Aqua.exe --output .local/reviews/runtime/ordinary-window-layout --observe-seconds 5 --with-window-layout --with-local-stroll`。若是独立真鞋包加 `--expect-mature-heel-support`。两形在真实不同非底边位置用普通按钮，实际可见框、真实窗口物理回执和成功绘制/按时序采样视频独立保留。再按已存在 `bubble_geometry_host.py --package .local/deliveries/candidate-preview/Aqua.exe --test-package-editor --system-renderer` 核对真实拖动和不透明/透明输入。非输入桌面不能验证DWM实际合成黑边，透明截图本身不是底层点击证据。 独立普通本地功能纵切可用同一 `ordinary_presence_host.py --package .local/deliveries/candidate-preview/Aqua.exe --output .local/reviews/runtime/ordinary-local-functions --observe-seconds 5 --with-local-functions`，使用新空私有证据目录、真实浏览器输入和原生回执；覆盖实际气泡/长草稿/本地发送/撤销清空/未开放媒体/锁定与生活状态/未配与坏家园/关闭重开草稿及合成短书赠书。0bb9390 的真实普通窗已完成全部上述12阶段。本地试写明示只保留用户文字、不产生模型回复，图片／语音与录音原样提示或拒绝；未调用外部设备或浏览器。[实际收据及原画格](../../.local/reviews/runtime/ordinary-local-functions-local-contract/ordinary-local-functions.json)。不是全部功能验收。普通阅读与玩具另用同一入口 `--with-local-play`：真实持书画面、生活阶段、书签、珠与泡泡分开记录；仅观察完成不能代替读过内容或实体碰撞，实际用户物理输入/外部媒体仍另验。

普通两形态的原地站/坐/小憩及点心另用 `python -B apps/desktop-3d/tests/ordinary_presence_host.py --package .local/deliveries/candidate-preview/Aqua.exe --output .local/reviews/runtime/ordinary-local-rest --observe-seconds 35 --with-local-rest`，从普通零参数启动以各自非底边支点观看有支撑的实际画格、清醒眨眼和小憩闭眼、菜单恢复及物件出现/移除；非输入桌面隐藏菜单走原 DOM handler。此纵切未代替原生发版门；物理触醒、进食与最终桌面合成仍独立。[本次证据](../../evaluations/results/desktop-autonomy.md#普通双形态休息及点心)。

完整鞋材的后跟接触研究只在上述隔离实际常规版散步、`--form mature --mode package --raf-mode legacy`（或 commit）中显式设进程环境 `AQUA_VERIFY_SHOE_MATERIAL=1`。新增收据以同一成功绘制提交的真实矩阵和鞋材源点、实际画布、原生匹配位置绑定；旧纵向端区注册及日用行为不改。新作者鞋跟只由 `-ReviewedMatureHeelSupport` 配套既有隔离圆梢、地坐、双形态散步和静息组合选入，walking v4 / idle v5 验证独立精确资产；`-VerifyCandidate` 同一19门中双向常规版走路使用实际普通 RAF 和完整鞋材见证（`--expect-contact-phase heel-support-mature --with-shoe-material --raf-mode legacy`），不继承旧模型验收。旧模型与回滚路径保持原身份。读取真实实际提交和后续 ACK 的身份一致部分，缺失、混帧、鞋特有替代变形即拒绝。检查完整鞋材及两实际后跟底圈；逻辑 plant 不当承重。[证据格式与已跑 CPU 实源对照](../../.local/reviews/ground-walk/ordinary-raf/mature-sole-diagnostic/native-shoe-material-witness.md)。

**固定本机入口，三个独立命令。** 构建：./apps/desktop-3d/package-local.ps1 -WithoutDeviceConfig -IsolatedPreview -ReviewedCombinedChibi -ReviewedWalkingProfile -ReviewedQuietIdle -ReviewedRearHair。新一轮圆梢常规版加上 `-RoundedMatureContact`：原 Q 搭配圆梢常规模型、按脚底支撑换步和两形态的静息降频。另加 `-ReviewedMatureFloorRest` 可为同一常规模型装入独立后衬裁片，让两款普通醒坐都不显示凳子；构建缺少匹配裁片即失败，运行时未获准或模型不匹配则维持旧姿态。此组合的完整验收还会检查落座中途撤销、原位恢复衣面及普通鼠标停留与轻揉。旧组合仍用原模型与已有配置。验收：同脚本 `-VerifyCandidate`。执行中断后可用同一命令续验；只有候选清单、实际包内容和已提交的验收代码都未变时，才沿用已成功退出的项目。现有 native-package 门在同一已封候选上先跑七项动作、再实际零参数验证两形态布局；圆梢、独立鞋跟等已具接触相位图的组合还须实际完成同一普通入口的双形态非底边走停。随后执行上述实际本地功能纵切。具备该接触相位能力的组合还需普通 Q 赠书、实际站读/收书/同书恢复、珠到达/清理、吹泡泡自然及主动退场和独立常规版站读回归（同一候选下分别以 `ordinary_presence_host.py --with-local-play` 及追加 `--mature-reading-only` 运行），读书准备确认并实际脚部支撑；读取内容进度和尾叶真正击破仍独立验收。该组实际命令任一失败不封存部分成功、重跑整个门，原19门与已确认的回滚封签不变。完整发布还须实际可见、普通全功能入口和外部能力状态复验，不能由这19项收据替代。 形态装载失败时只尝试一次真实重载先前已发布形态，一次新代装载/真实绘制/原布局回收，旧移动许可不复活；双失败保旧可见画面并停止自动恢复。`ordinary_presence_host.py --with-form-recovery` 只允许明确的隔离 TrialOnly 候选临时移走并原位恢复其独有 Mature 文件，通过正常编辑/切换/退出编辑输入实测，不改生产或直接变更current/rollback。普通发布缺口集中检查：语义菜单（含吹泡泡、玩具珠和赠书续读）、设置锁定／静息／暂停、真实气泡草稿及取消、文件投喂退回与原文件保留、家园合法配置及打开、Explorer 托盘、真实透明合成与用户指针。普通后端 unavailable 时应明确拒绝图片／语音，不把私有录音、模拟模型或受控服务用例当线上能力；当前宿主未提供普通录音许可。仅在实际授权的后端和真实麦克风可用时验证联网及录音；设备和外部服务不可用记作未开放。静息降频、全速回滚和比较须在同一次成对完成。全部原生项目通过后才记录完整收据，仍不换入口。明确晋级：同脚本 -PromoteCandidate，仅可晋级内容未变且验收完整的非研究候选。成功后固定 .local/deliveries/current/Aqua.exe，保持相邻 models 文件夹，使用 Windows 现有 WebView2。停止生成新 ZIP，不需上传或解压。Aqua.exe --classic-paint 还原 Q 配色；--full-rate 恢复全速绘制。独立本地会话、无全局热键及私人设备连接不变。

对明确审查过的局部交互修订，可随实际新包的受影响原生收据保留上一完整验收的未改项目。它要求同一原模型配置与明确源码差异，晋级时重新核对本次日志和实际标记值（JSON 字段排列不改变能力）；不从范围验收再递推沿用，也不把沿用项记成新测试。普通 `-VerifyCandidate` 始终执行完整门。见[本次唤醒的范围验收](../../evaluations/results/desktop-autonomy.md#退出编辑后立即选动作站定后再睡)。

普通零参数小憩触碰的研究采集可用现有[增量证据协议](../../.local/reviews/motion-acquisition/wake-side-ordinary/q-accepted-wake/durable-acquisition.md)。一场真实采集完成后，用 `python -B apps/desktop-3d/tests/review_ordinary_wake.py TAKE_A CASE_A TAKE_B CASE_B REVIEW_DIR` 生成安睡、初睁眼、起身（若实际取得）、站稳等原物理像素的匿名画板和单独的映射键；默认要求同一实际密封包、同形态及左右两侧均有真实接受回执；只有明确的版本对照才加 `--ablation`。核对真实完成记录与原图，不将半截日志、离线格式测试或稀疏采样当连续原生影像。本机启动观察器仍为私有研究，未替代完整原生交付门。分块传输、证据审片器和完整鞋材见证的纯 CPU 回归由默认 `pnpm test` 中的 `pnpm run test:desktop-observation` 执行；私有实源档缺失则只跳过相应实源夹具，不启动窗口。

使用已验证模型和权重。非隔离原有构建仍按 Git 短号保留，不影响原日用。只体验本地动作可传 -WithoutDeviceConfig；含设备配置的包只供本人本机使用。候选的私有原生验收使用 --package .local/deliveries/candidate-preview/Aqua.exe，不拿运行中的 current 或 rollback 作试验输入。通知栏图标仍须在含系统托盘的桌面单独验收。

读书时轻点她露出的一侧袖身，Q 会转头，常规会从书上抬头向那边看，双手继续托书。双击打开既有聊天。隔离包另用 `--test-package-body --system-renderer` 复验松手后的可见反应、双手持书、单次记账和换动作后的迟到事件。

**回退与安全清理。** 同脚本 -Rollback 显式交换已验收的 current 和 rollback（首次尚无固定入口时，旧实际交付仍原位，第二次晋级才有固定 rollback）。构建、验收、晋级互斥；运行中、被占用、路径异常、包内容变化均拒绝换包。采用同卷目录改名；普通失败还原原入口，断电或异常恢复失败保留事务现场，用 -RecoverPreview 恢复/完成原事务，不手工删槽。仅同一受管候选和被替代的已核验回滚可进回收站；回收未完成保留一个恢复槽并阻止继续堆版本。旧版命名的已交付包、旧 ZIP、日用安装和 QA 不自动删除；固定入口迁移后 retire-preview.ps1 不再依据旧 ZIP 清理。试验、独立审片及既有示范片留原证据路径。

```powershell
cargo build --release --locked --manifest-path apps/desktop-3d/src-tauri/Cargo.toml --features desktop-tauri
& ./apps/desktop-3d/package-local.ps1
```

隔离试用包可显式选择 `Aqua.exe --figure-finish=skin-contact` 观察普通版的柔和肤色和两形态的足底接地软影。普通启动保留原画风，并对已站稳或清醒坐稳的身体按需绘制。当前研究分支在已经认可的圆梢/真鞋双形配对中，同画质可沿用原地静息调度；附加 `--full-rate` 仅回退节奏，保留相同画质与普通互动。旧资格未扩围。`Aqua.exe` 无画质参数仍为原画风。软影只依赖角色真实鞋底与虚拟地面，不读取桌面内容；编辑器同姿的深度ID遮罩保留衣发尾及道具遮挡，但明确不把普通道具本身、软影或被遮挡身体算作可拖动的角色像素。实际Windows[同画质静息对照](../../evaluations/results/desktop-autonomy.md#同一真实绘制下的-q-后发与安静开销)见结果。
