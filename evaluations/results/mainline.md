# Windows 主线验收 · 2.0.0-alpha.14

2026-12-17，Windows x64 Release。使用 03 正式图集、旁置语音运行时与隔离 WebView2 数据目录。9 组退出码均为 0。Jetson 两组用合成问句，未开麦。其余离线。

| 命令参数 | 实测 |
|---|---|
| `--verify-voice` | 双击打开气泡，未授权的接通请求被拒。确认后 Windows 合成和识别问句，Jetson 返回文字，系统音色实播。读书时渲染 E 口型，视线纵值 −0.44，书留在手中。点打断到两个窗口都确认监听为 54 ms，稍后闭嘴，视线回到书页。挂断后文字历史不变，第二次接通期间 Esc 释放通话。 |
| `--verify-life --pets 1` | Chibi 播放 `read_out → put_book → idle → walk → sit_in → nap_in → nap`，位移 −214 px。读取原生透明层上的支架和书两个像素，核对书在手中、放稳到沙发边、离开隐藏道具三种情况。两形态共用生活进度。Mature 播放 `walk → nap`，位移 +122 px。 |
| `--verify-stride --pets 1` 和 `--verify --pets 1 / 2 / 4` | Chibi 往返 −214 / +214 px，Mature 右移 212 px。原版气泡随行、形态切换、轮廓、编辑、缩放与隐藏恢复通过。 |
| `--verify-jetson --pets 2` | 实际文字服务的流式回复、停止、单实例隔离、清空通过。 |
| `--character drop-demo --verify` 和 `--character drop-demo --verify-life` | 小水滴独立运行，往返 −278 / +278 px，放书后走到床边，无 Aqua 支架与语音入口。 |

接通到首个满足讲话、抬眼、张口的抽样帧为 5.228 秒，含初始化和合成提问。打断计时含 50 ms 轮询，不含声学测量。真麦插话、扬声器回录、声学 P95、专属音色和模型原生双工仍待验证。常驻设备提供 LFM3-VL-2B 文字流。通话结束丢弃临时历史。

[阅读绘制实测](sprite-read.md) · [03 动作与碰撞](../../tools/art-pipeline/reading-03.md) · [试用与本地验证](../../apps/desktop-v2/README.md)

Node 251 项、美术工具 56 项、Jetson 文字协议 10 项、Rust 55 项及独立原生点透 1 项通过。Release Clippy 通过。全仓 Rust 格式检查在六份既有文件上仍有差异。

## 2.0.0-alpha.13 历史记录

2026-12-17，Windows x64 本机 Release，节点 `01018d8`。从[桌宠入口](../../apps/desktop-v2/README.md)构建，保留上一版可执行文件。以下 8 组均以隔离的 WebView2 数据目录和内存存档运行。Jetson 测试使用合成问题，其他 7 组离线。每组退出码为 0。

| 命令参数 | 观察结果 |
|---|---|
| `--character drop-demo --verify` | [小水滴](../../tools/art-pipeline/drop-demo.md)无尾，16 帧交错两张图集。菜单触发后先左移 278 px 再右移 278 px。实际绘制、轮廓和气泡跟随通过。宠物和气泡名称一致，只显示本地试写。拒绝气泡读图、越界文件和切换到 Aqua 的 Mature。 |
| `--character drop-demo --verify-life` | 受控时钟从空闲选中阅读。模拟对话期间保持捧书。合书后显示 `put_book`，完成前书在手，完成后聊天状态和画面回报均指向沙发。接着起身，移动 −278 px，再坐下、入被和睡觉。示例没有持续显示书的道具层。 |
| `--verify-life --pets 1` | Aqua 在两种形态间保持阅读和就寝进度。Chibi 播放 `read_out → idle → walk → sit_in → nap_in → nap`，位移 −214 px。缺少独立放书帧，起身后书的位置未知。Mature 为 `walk → nap`，位移 +122 px。 |
| `--verify-stride --pets 1` | Chibi 往返 −214 / +214 px。Mature 在 80% 缩放下向右 212 px。验证锁定、编辑、隐藏、轮廓和旧版本回报的处理。 |
| `--verify --pets 1`、`2`、`4` | 三组启动、切换、缩放、面板、轮廓、隐藏及恢复通过。多宠验证窗口重叠。没有 Mature 阅读包，房间选项隐藏。 |
| `--verify-jetson --pets 2` | 使用原常驻服务。一次合成算术题首段文字可见 960 ms，完整答对 1230 ms。历史与草稿恢复、停止回复、清空和双宠隔离通过。 |

### 核对边界

- [文字邀请](jetson-invitations.md)在设备临时进程的 30 句开发样例中漏了 3 句邀请，冻结后追加的 12 句全部符合预期。没有部署替换当前服务。上述双宠测试只覆盖现有文字通道。
- [工程全双工](jetson-engineered-voice.md)用 Windows 合成音与板端文字流做了播放和打断测试。发行目录内临时通话脚本能启动，未同意接通时正常退出。尚无真实麦克风、回声及扬声器 P95 结论。
- [Chibi 光照](chibi-light.md)和 [Mature 捧书 A](../../docs/mature-art.md#正头试稿-a)为本机候选。现用包的坐姿新增[眉眼回应](../../plugins/reading-attention/index.mjs)，浏览器实测 0.4 秒后恢复。读书的脸烘在整帧内，当前无法独立抬眼。检视台实测小水滴 24 个动作可选，待机和坐下可切换。
- 严格素材预检、Node 227 项、美术管线 54 项、Jetson 协议 10 项、Rust 54 项和另行运行的原生窗口穿透测试 1 项通过。Release Clippy 通过。`cargo fmt --check` 仍报告 6 个文件的格式差异，在基线 `ca5df38` 同样可复现。

## 2.0.0-alpha.12 对照记录

2026-12-17，本机 Release。使用[桌宠构建入口](../../apps/desktop-v2/README.md)从现用资产重新装配。Mature 使用交叠双手原图、7 张步态图和 1 张睡姿，Chibi 使用完整 Blender 精灵包。

| 检查 | 实测 |
|---|---|
| 站姿复核 | Windows WebView2 实际画布与获选透明图对照，双手、交叠的腿、鞋后尾叶与分叉方向保持一致。检视台 60 Hz 双向追视时，双眼首帧响应，头和躯干无位移。 |
| `--verify-stride --pets 1` | 菜单触发。Chibi 向左 214 px 再向右 214 px，Mature 在 80% 缩放下从左边界向右 212 px。轮廓、气泡跟随、锁定中断、编辑和隐藏检查通过。 |
| `--verify-life --pets 1` | Chibi 实际显示合书、起身、走动、坐床、入被和安睡，位移 −214 px。Mature 实际显示走动和安睡，位移 +122 px。跨形态阅读状态、安睡状态一致。菜单中的坐下和吃点心只在 Chibi 出现。 |
| `--verify --pets 1 / 2 / 4` | 三组通过，检查形态切换、缩放、交互轮廓、面板和隐藏恢复。没有 Mature 阅读包，设置中不显示房间开关。 |
| 自动化 | 全仓 Node 197 项、Jetson 文字协议 7 项，Rust 45 项及独立原生穿透测试 1 项，美术管线 49 项通过。Release Clippy 通过。 |
| 资产输入 | 四张原设定通过本地预检。NB3 完整场景离线预检以本机资产图为参考，未请求生图。单图缺失、尺寸或透明通道不符、动作图缺失和损坏的测试通过。 |

自动散步选择使用合成时钟验证，实际自然触发频率待观察。最新进度见[执行计划](../../docs/wave-5.md)。
