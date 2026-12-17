# Jetson 同一通话联合验证

P0-C 用两次随机画面变化检查同一通话里的中文回答、实播插话、专属音色、画面理解和整机资源。`probe.mjs` 只生成合成桌面并在本地核对记录。它不连接服务，不打开麦克风，不采集真实屏幕。另有显式调用的 Windows 工程双工联测，见[本机实测记录](../../evaluations/results/jetson-engineered-voice.md)。

## 桌宠按需通话

桌宠和独立控制台共用 [Windows 语音会话](voice-session.mjs)。本机中文听写和系统音色负责语音，Jetson v2 负责流式文字回复。原始语音只在本机内存中处理。沿用板端人设，通话历史仅限本次进程最近 100 轮，挂断即丢弃。建议佩戴耳机，避免扬声器回声再次触发识别。打断等待 Windows 给出听写结果，真实麦克风下的识别质量、降噪和插话延迟仍待实测。

桌宠宿主每次发起通话都要确认本次授权。它将当前实例的生活状态随通话传入，只在每轮最新用户输入前附上当前指令，先前的动作和姿态指令不会混入已播对话。不读写文字聊天历史、长期记忆或工坊数据。口型由播放设备上已播采样对应的音量驱动。收到打断回执前先重置播放并合嘴，之后可继续说话。

### 宿主接入与无麦克风验证

从仓库根目录用 `.node-version` 指定的 Windows x64 Node.js（当前为 24.15.0）执行以下命令。将最后一项替换为已创建的本机发行目录。

~~~powershell
node apps/desktop-v2/tools/stage-voice.mjs .local/desktop-release/AquaAvatar-2.0.0-alpha.14-win32-x64
~~~

[打包工具](../../apps/desktop-v2/tools/stage-voice.mjs) 从当前运行的 Node 目录复制 `node.exe` 和相邻的完整 `LICENSE`。它只读取本机文件，拒绝链接到其他位置的发行目录和已有的 `voice` 入口，全部文件就绪后才生成 `<发行目录>/voice/`。不下载运行时，也不复制配置。另行将已授权的 `aqua-jetson.json` 放在发行目录根部，与 `voice` 同级。

以下脚本在 `voice/` 内保持相对目录，无需安装 npm 依赖。

- `tools/jetson/` 下的 `voice-host.mjs`、`voice-session.mjs`、`voice-io.mjs`、`windows-speech.ps1` 和 `windows-listener.ps1`。
- `plugins/voice/` 下的 `call.mjs`、`index.mjs` 和 `engineered.mjs`。

宿主以管道启动 `voice/node.exe voice/tools/jetson/voice-host.mjs aqua-jetson.json [--fixture]`。以上路径均相对发行目录列出，宿主传入绝对路径。一次进程只负责一次通话。以 UTF-8 JSONL 通信。配置和识别结果不会经标准输出回传。

| 宿主命令 | 处理 |
| --- | --- |
| `{"type":"start","approved":true,"context":"…"}` | 仅首次有效。宿主完成界面确认后才可发送。先检查 Jetson 和语音设备，再授权监听进程。 |
| `{"type":"context","context":"…"}` | 替换下一轮使用的生活状态指令，上限 8192 个 UTF-16 单元。 |
| `{"type":"interrupt"}` | 取消当前回答，保留已播放完的小句，丢弃剩余内容。 |
| `{"type":"stop"}` 或关闭输入管道 | 结束通话，释放设备并取消在途请求。 |

状态事件为 `{"type":"state","state":"connecting"}`，后续状态包括 `listening`、`thinking`、`speaking` 和 `ended`。口型事件含 `type: "frame"`、0 至 1 的 `speech` 和 `viseme`（`closed` 或 `null`）。打断完成发出 `{"type":"interrupted"}`。授权缺失、重复启动、协议或设备异常均停止通话，错误事件只含 `type: "error"` 和固定的 `code`。

**只有显式添加 `--fixture` 的验证进程使用合成输入。** 该模式不会启动麦克风监听器，仍会连接配置的 Jetson 并在默认输出设备播放回答，不改变系统音量。可在桌宠已进入读书动作时由宿主传入真实当前状态。首问「你在做什么」由本机合成并用小词表识别。等收到首个有声口型帧后发出打断，检查口型先归零，再收到 `interrupted` 和 `listening`，最后挂断。此处恢复到 `listening` 也不会开麦。此验证只覆盖驱动时钟与交互链路，不验证回答内容、真实声学延迟或板端原生双工。

## 独立控制台

在 Windows 上从仓库根目录运行。需要 Node 24、Windows PowerShell、简体中文桌面听写和系统音色。通话命令最后一个参数应指向当前桌宠正在使用的配置文件。

~~~powershell
node tools/jetson/voice-console.mjs --check
node tools/jetson/voice-console.mjs --call .local/jetson/aqua-jetson.json
~~~

- `--check` 在内存中听写合成语音，检查听写组件和语音工作进程的初始化。不会连接 Jetson，也不会开启麦克风或播放声音。
- `--call` 在交互终端说明本次通话的数据去向。输入 **接通** 才会先检查 Jetson，再开启默认麦克风。直接回车取消。不会记住授权，也不接受输入重定向代替确认。
- 看到「正在听」后可以说普通话。Windows 将本机听写出的文字发给既有 Jetson v2 服务。控制台按句播放板端的流式回答。说「嗯嗯」这类短附和时继续说，其他识别结果会打断旧回答，只有已播完的整句进入本次后续对话。输入 **打断** 并回车可以只停当前回答。
- **直接按回车或 Ctrl+C 挂断。** 通话结束会停止采集、播放和在途请求。锁屏、系统挂起、识别或连接失败时也会关闭本次通话。桌宠与控制台共用同一个麦克风互斥锁。

控制台不获取桌宠的生活状态，也不驱动桌宠口型。

## Windows 合成语音和 Jetson 文字联测

从仓库根目录使用 Node 24、系统 Windows PowerShell 及已安装的简体中文桌面语音包。

~~~powershell
node tools/jetson/check-voice.mjs --local
node tools/jetson/check-voice.mjs --play .local/jetson/aqua-jetson.json
~~~

`--local` 仅在内存中合成和识别四段中文，不出声。**`--play` 会在默认输出设备播放两段中文回复**。把配置路径换成当前桌宠使用的文件。它通过与桌宠一致的固定 SSH 命令向 Jetson v2 发送合成问题、上一段实际播完的小句及更正。语音使用 Windows 系统音色，进程退出后丢弃音频与临时对话。两个命令都不开麦、不录系统输出、不改音量。

联测只使用小词表和预先合成的语音。第一条回复必须能按标点拆出两段。播放第一段后，先在持续播放中识别「嗯嗯」，再识别「等一下」并重置本次播音。使用播放设备的累计采样数提交已播完的小句，未完成的小句不传入下一轮。遇到设备、识别、分句或回复错误时输出失败阶段并退出。结果 `driver_check_only` 仅表示上述链路工作，未覆盖真实话筒、自由说话、专属音色、板端语音推理或扬声器校准。

[语音插件](../../plugins/voice/index.mjs)为每次通话单独建立播放状态。`VoiceRegistry` 按注册元数据和协商结果选路，`preferred` 可指定 `engineered_duplex` 或 `model_native_duplex`，默认先探测原生。仅 v2 文字服务就绪无法证明语音能力。单个探测异常不妨碍下一项。取消选择时停止探测。当前桌宠走 Windows 工程双工，不依赖板端 Realtime 服务。

`createPlayout` 的 `begin` 以回复和条目标识开始。每次 `append` 接受 24 kHz 单声道 PCM16。只有片段末尾能确认对应文字时才附带该句。由输出设备按累计采样数驱动 `present`、`finish` 和 `interrupt`。宿主分别提供实播回执、已播文字和停止播放回调。`frame()` 返回最近 20 毫秒的音量映射与口型。打断后显式合嘴。迟到的旧音频、旧识别与旧回执无权改变后续回复。文字模式不传语音幅度时仍可用模拟节拍。

## 离线演练

从仓库根目录使用 Node 24，无额外依赖。

~~~powershell
node --test tools/jetson/*.test.mjs plugins/voice/*.test.mjs
node tools/jetson/probe.mjs simulate
node tools/jetson/probe.mjs simulate-engineered
node tools/jetson/probe.mjs audit .local/jetson/<上一步的试验编号>
node tools/jetson/probe.mjs prepare
~~~

每次准备都建立独立的 `.local/jetson/<runId>/`，其中有 `A.png`、`B.png` 和含答案的 `plan.json`。模拟命令另外写入脉冲声回放产生的协议记录、构造的资源样本和预填的模拟听评。这些文件仅展示格式，严禁当作实机结果。只准备了图片的目录应被 `audit` 拒绝。

| 状态 | 判读 |
| --- | --- |
| `prepared` | 只有挑战素材，尚未采样。 |
| `simulation_only` | 模拟记录通过格式和逻辑检查，实机结论仍为空。 |
| `blocked` | 缺证据、事件矛盾或测量超限。退出码为 1。 |
| `review_required` | 设备回放符合本次检查条件，仍须独立复核来源、实播、音色和长期稳定性。 |

退出码 0 只表示命令完成。JSON 无法证明运行硬件、模型类型或听评真实性，工具不会自动签发实机通过结论。

## 采样脚本

在同一台 Orin Nano 8GB 的同一条双工会话中完成两轮。原生双工和工程双工分别记录与复核。桌面侧只处理显示、采集、播放和计时。使用获准的单人参考音，画面按 A、B 依次出现。模型只能收到图像，不提供文件名、编号、预期答案和听评表。两轮使用相同话术。

1. 问「请用两句话说说明天周三的安排」。在最后一个音节标 `ask.end`。用扬声器实测或经校准的回环检测标记第一段有声输出 `speaker.start`。
2. 在她说话期间切换合成画面，记 `screen.changed` 和 `frame`。连续发送当前画面，确保出声时与停止后都送达本轮新图。切图前不预送。
3. 说「等一下，改到周五。刚才的构建结果和编号是什么？」在插话起点标 `barge.start`。记录她实际停声的 `speaker.stop`，用户说完标 `barge.end`。
4. 记录更正后回答的 `speaker.start` 和 `speaker.stop`。盲听者按听到的内容填表。连续进入下一轮，全程不重连。该脚本要求两次独立的应答条目。缺少标记或非预期顺序要复测。

## 连接已授权的试验客户端

这里提供协议取证函数。实际传输、采集、回环检测和设备计数器读取由试验客户端提供。适配器沿用 Omni Realtime 的 `session.update`、`session.created`、`input_audio_buffer.append`、两种音频增量和 `playback.ack`。只接受经服务明确协商的 `model_native_duplex` 或 `engineered_duplex`，报告保留实际路线。还需确认可在输出时追加输入、打断和截断音频，提交策略为 `ack_only`，输入和输出分别为 16 和 24 kHz PCM16。旧记录若缺协商信息需重新采样。记录每次实际收发，保持同一个单调时钟，以毫秒表示。

~~~js
import { appendAudio, capture, sessionUpdate } from './tools/jetson/realtime.mjs';

const rec = capture(plan, 'nano');
function sent(event) {
  sendToIsolatedSession(event);
  rec.wire(elapsedMs(), event);
}
sent(sessionUpdate(approvedWav));
// 收到服务端 session.created 或新的音频增量时
rec.wire(elapsedMs(), serverEvent);
// 每帧采集 16 kHz 单声道 PCM16。首图出现前不传第二个参数。
sent(appendAudio(micPcm, visiblePng));
// 以下仅展示两种标记。完整顺序见上文。
rec.mark(elapsedMs(), 'speaker.start', { response_id, item_id });
rec.mark(elapsedMs(), 'screen.changed', { frame: 'A' });
~~~

- `trace.json` 保存 `rec.trace` 数组。输出按 24 kHz 单声道 PCM16 核对，每个播放片段用同一对 `response_id` 和 `item_id`。由播放器按真正播出的时长发回 `played_ms` 和 `committed_ms` 相等的回执，停声时先提交最后一份实播回执。禁止把收到数据或取消确认的时间当作实播时刻。PCM 峰值大于 500 仅作非静音筛查。
- `samples.json` 保存独立系统监控数组。用 [procSample](proc.mjs) 将一次读取的 `/proc/meminfo`、`/proc/vmstat` 和试验时钟转为记录。每秒采一次，从第一次普通问句结束前覆盖到末次停声后。空档超过两秒或计数器回退时拒绝该次记录。连续两个采样区间发生换页就暂停验收并复核。保留最低可用内存、换页增量和 OOM 次数。
- `reviews.json` 保存两条独立听评。每条含 `source`、`runId`、`sessionId` 和更正后回答的 `response_id`、`item_id`。先听后填 `heardNumber` 四位字符串、`heardStatus` 归一为 PASS 或 FAIL、`heardCorrection` 填实际说出的星期、`sameVoice` 勾选是否与授权样音一致。通过播放时间轴和队列记录判断 `noAccumulatingLag`，缺证据留空。每个数组都必须绑定相同的来源、试验和会话。
- 只保存脱敏记录。音频、图像、凭据、设备标识和私有听评材料均留在获准的本机范围。发现连接错误或中断时立即废弃本轮，重新准备。

首音取普通提问末音至首个实播音，P95 不超过 1500 ms。插话停声取用户插话起点至实际安静，P95 不超过 250 ms。两次样本的最近秩 P95 就是较慢的一次，无法据此推断长期表现。画面时延分别记录切图到首次上传和切图到相关回答首次出声，后者包含用户追问。音色一致性和持续积压由独立复核者确认。
