# Aqua Desktop 3D 实验宿主

在仓库根目录运行。Windows 构建依赖项目锁文件、本机 WebView2、`src-tauri/icons/icon.ico` 和本地双形态 v1 GLB。模型和图标不随代码分发。

```powershell
cargo run --locked --manifest-path apps/desktop-3d/src-tauri/Cargo.toml --features desktop-tauri
```

`src-tauri/build.rs` 将列出的 ES 模块与样式放入忽略的构建目录。实际入口是 [index.html](dist/index.html) 与 [desktop.mjs](src/desktop.mjs)。[App.tsx](src/App.tsx) 仍是 React 试验面板，两个入口共用 [stomach.mjs](src/stomach.mjs)。纯浏览器入口见 [Runtime](../../packages/aqua-avatar-runtime/preview.html)。

## 操作

- 拖动 Aqua 标题接管位置。通过「互动」中的目的地区指定当前显示器工作区内的位置，底边代表地面。窗口不会跨屏、越出工作区或自动寻找其他窗口的边缘。手动拖动和暂停会中止当前导航。
- 切换形态保留同一个运动引擎和个人会话。新模型解析、贴图和首帧成功后才替换画布。浏览器渲染器与 Windows 入口共用真实关节映射。Mature 缺独立鳍耳绑定。
- 可见时由 `Chat::desktop_poll` 推进生活。自主散步由生活状态发起，默认本地选择邻近地面。勾选授权且可执行文件旁已配置 `aqua-jetson.json` 时，每次新散步向本地 Jetson 请求一次目标。只传粗略位置、精力档位、心情和时段。模型可返回空，非法结果丢弃。用户发言可抢占未完成提议。无模型时聊天按钮禁用。
- 书架内置一篇读物，可粘贴获准正文赠书。生活与书签保存在宿主自己的应用数据目录。取书、落座和逐段阅读还缺真实的道具、接触和注视回执。页面不会用计时器推进书签。
- 拖入文件只暂存元数据和预览哈希。退回不会移动原件。整理与撤销走宿主策略和账本，默认文件白名单为空。当前实验窗口队列和撤销账本在进程内，重启不保留。此入口尚无整理计划编辑器。

`care_tick` 接受宿主提供的获准观察量。实验窗口未启用桌面采集、视频内容识别、透明区逐像素穿透或完整 AquaSpace 房间。

## 本机回归

```powershell
cargo test --locked --manifest-path apps/desktop-3d/src-tauri/Cargo.toml --features desktop-tauri
node --test "apps/desktop-3d/src/*.test.mjs"
cargo run --locked --manifest-path apps/desktop-3d/src-tauri/Cargo.toml --features desktop-tauri -- --verify-desktop
```

最后一条仅适用于调试构建。它使用隐藏的真实 WebView2 和内存会话，读取本机两套 GLB，检查透明画面、跨形态切回、窗口位移与落地、合成赠书和暂存队列查询。不会访问生产推理或个人存档。通过条件不包含造型、步态观感或长期陪伴验收。
