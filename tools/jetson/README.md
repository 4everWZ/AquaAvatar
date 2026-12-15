# Jetson 同一通话联合验证

P0-C 用两次随机画面变化检查同一通话里的中文回答、实播插话、专属音色、画面理解和整机资源。工具只生成合成桌面并在本地核对记录。它不连接任何服务，不打开麦克风，不采集真实屏幕。

## 离线演练

从仓库根目录使用 Node 24，无额外依赖。

~~~powershell
node --test tools/jetson/*.test.mjs
node tools/jetson/probe.mjs simulate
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

在同一台 Orin Nano 8GB 的同一条原生双工会话中完成两轮。桌面侧只处理显示、采集、播放和计时。使用获准的单人参考音，画面按 A、B 依次出现。模型只能收到图像，不提供文件名、编号、预期答案和听评表。两轮使用相同话术。

1. 问「请用两句话说说明天周三的安排」。在最后一个音节标 `ask.end`。用扬声器实测或经校准的回环检测标记第一段有声输出 `speaker.start`。
2. 在她说话期间切换合成画面，记 `screen.changed` 和 `frame`。连续发送当前画面，确保出声时与停止后都送达本轮新图。切图前不预送。
3. 说「等一下，改到周五。刚才的构建结果和编号是什么？」在插话起点标 `barge.start`。记录她实际停声的 `speaker.stop`，用户说完标 `barge.end`。
4. 记录更正后回答的 `speaker.start` 和 `speaker.stop`。盲听者按听到的内容填表。连续进入下一轮，全程不重连。该脚本要求两次独立的应答条目。缺少标记或非预期顺序要复测。

## 连接已授权的试验客户端

这里提供协议取证函数。实际传输、采集、回环检测和设备计数器读取由试验客户端提供。适配器沿用 Omni Realtime 的 `session.update`、`session.created`、`input_audio_buffer.append`、两种音频增量和 `playback.ack`。仅协商到 `model_native_duplex` 才能继续评审。记录每次实际收发，保持同一个单调时钟，以毫秒表示。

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
