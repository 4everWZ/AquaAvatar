# Aqua 本地模型：LFM3-Omni-2B / Jetson 中继

Windows 桌宠和语音工具通过系统 OpenSSH 调用容器中的 Python。桌宠编译时嵌入本目录的 `stream.py` 与 `persona.txt`，语音工具启动时读取同一份文件。命令只含受版本管理的中继和静态身份，请求数据只走标准输入。模型仍只监听容器回环地址，容器内的旧角色卡与场景文件不再覆盖当前身份。修改角色定义后需重建桌宠。

## 首选模型：LFM3-Omni-2B GGUF

使用[Liquid AI 官方 GGUF](https://huggingface.co/LiquidAI/LFM3-Omni-2B-GGUF/tree/d508b88f08a5b4286f2d2805a6a8d69a0ff44c72)：`LFM3-Omni-2B-Q4_K_M.gguf`（1,099,630,080 字节）和同模型的 `mmproj-LFM3-Omni-2B-Q8_0.gguf`（506,842,528 字节）。[llama.cpp b11960](https://github.com/ggml-org/llama.cpp/releases/tag/b11960) 起支持此模型；不复用旧 VL 投影器。权重不入库。模型文本输出用贪心解码，音频按模型预设。

**在工作站启动独立试验。** 从本目录运行下列命令，先将三个变量指向实际的本地文件。不会停止现有服务、改桌宠配置或切换开机启动。没有相应 CUDA 动态库时，从同一 llama.cpp 发布中取与引擎匹配的 cudart 并将目录加至 `LD_LIBRARY_PATH`；需要输入视频时，给服务进程的 `PATH` 配置 `ffmpeg` 和 `ffprobe`。

```sh
export AQUA_LLAMA_BIN=/absolute/path/to/llama-bin
export AQUA_VISION_MODEL=/absolute/path/to/LFM3-Omni-2B-Q4_K_M.gguf
export AQUA_VISION_PROJECTOR=/absolute/path/to/mmproj-LFM3-Omni-2B-Q8_0.gguf
CUDA_VISIBLE_DEVICES=0 AQUA_SERVER_MODE=foreground AQUA_LLAMA_PORT=18082 \
  AQUA_CTX_SIZE=4096 AQUA_BATCH_SIZE=256 AQUA_UBATCH_SIZE=64 AQUA_CACHE_RAM=0 sh start.sh
```

第二个终端运行 `python3 -B check_omni.py --port 18082 --video`（造素材的本地 ffmpeg 须支持 `lavfi/flite`），再运行 `node ../jetson/check-omni-realtime.mjs 18082`（Node 24）。前者经过 Aqua 的 v2 中继测文字、图像、语音，并单独测引擎原生带声视频；后者用合成语音拨一轮，收到第一个非静音音频包立刻撤销，再发不同问题。均不采集麦克风、摄像头或屏幕。

**本轮实测。** 单卡 RTX 3090、b11960、W=4096、batch=256、ubatch=64：文字算术、两张互换颜色的 PNG、两段不同词的独立合成 WAV 均答对；两段 MP4 交换颜色顺序和口播数字，答案为“红→蓝、7”和“蓝→红、5”。同机复跑首字分别为文字 55 ms、图片 59/60 ms、音频 59/60 ms、带声视频 227/226 ms。这里只列逐例观测，网络到桌面和实际播放另测。该组合一次覆盖 HTTP 和语音的记录有 20 个进程 GPU 显存样点，范围 2,552–2,582 MiB；服务进程本轮 `VmHWM` 为 1,474,352 KiB。独显和主机数据不能直接相加作为 Orin 的统一内存需求。

**实时通话是可打断的轮次，不是模型原生全双工。** [b11960 协议](https://github.com/ggml-org/llama.cpp/blob/b11960/tools/server/README.md#realtime-conversation)对音频显式提交后生成回答。实测同机从提交到首个非静音 PCM 包 130 ms；撤销后服务端 13 ms 返回 cancelled，仍有 4,320 个旧样点到达。接收端按 response id 丢弃，旧样点进入测试播放端为 0，下一轮独立问题正确。跨 SSH 另一次发送 cancel 后入站回调仍交付了 202,080 个旧样点（以 24 kHz 计是 8.42 秒内容）。它不是实际多播时间。窗口宿主还需要接回[即时清空播放队列](../jetson/omni-realtime.mjs)以及实际设备播放回执，不能把服务端结束等同于用户听到。没有把测试入口当作已完成桌面语音或图片手势。

**Orin Nano 8GB 的切换条件。** 正在使用的 VL 服务独立保留；不将两个模型挤进同一块板。维护窗口内先记录原容器名、挂载、启动/重启策略并保留原容器，准备能在本机 JetPack/CUDA 上加载此模型的 aarch64 引擎。在停旧服务后，用专用容器 `AQUA_CONTAINER=aqua-companion-omni-pilot`、W=4096、batch=128、ubatch=32、单 slot、无 RAM 前缀缓存起试；测单模型最低 MemAvailable、swap 的增量、正确性、30 分钟交互温度与掉音。若可用内存不足 1 GiB、换页持续增加或声音失效则停止试验容器、恢复原容器；不在 RTX 工作站记录上推断板端能跑，也不借机改正式桌宠指向。

### 原声上下文：满库仍可发一段话

桌面显式发送一段 0.1–12 秒 PCM，先保留静态角色、本轮身体上下文、音频时长及 192 个输出 token。近期已完成的问答按整轮从近到远装配，摘要与确认卡按完整记录加入；没有查询文字时，超出预算的记忆库不任意抽卡。Node 中继读取 `/props` 的实际槽长，在发送语音和引用的文字之前检查估算。只作普通话转写时没有历史和记忆。可运行 `node --test tools/jetson/omni-voice-budget.test.mjs` 核对请求边界，真实语音对照见[桌面实验记录](../../evaluations/results/desktop-autonomy.md#模型越过压缩边界后还记得什么)。

### 原声质量：同一问题，只切换输出模式

在 RTX 3090、上述 Q4_K_M + Q8 投影器、llama.cpp b11960 上复测 3.39 秒的合成语音：“What is two plus four? Answer only with the number.” 先用官方实时 ASR 转写，再让模型对同一录音只答文字：提示词未给答案，转写完整，文字答案为 `6`。接着每次开新会话，固定这段 PCM、Aqua 人设、引用的上轮对话、4096 上下文、192 输出 token 上限，按 A→B→B→A 顺序测试。唯一变量是 `session.update.session.output_modalities`。从仓库根目录运行 `node tools/jetson/check-omni-quality.mjs 18082`；可在端口之后追加一个已有的私有目录，用于保存合成 WAV 和 JSON。默认不保存音频。本轮在容器中只合成一次并复用同一 PCM；之前 Windows 桌面验收的 flite 用了同一句话但波形不同，不跨批比较。

| 模式 | 输出 token / 192 | 生成的音频 | 首个 PCM 到达 / 回复结束 | 模型并行生成的文本（非听写） |
| --- | --- | --- | --- | --- |
| A：`["audio"]`，两次 | 192、192 | 15.36、15.36 秒 | 1.50 / 7.98 秒；1.50 / 7.98 秒 | 无 |
| B：`["text","audio"]`，两次 | 40、51 | 2.48、3.36 秒 | 1.62 / 2.69 秒；1.63 / 3.07 秒 | 两次均为 “The answer is 6.” |

B 两轮都在上限前结束，A 两轮均打满上限。b11960 的 [WebSocket 实现](https://github.com/ggml-org/llama.cpp/blob/b11960/tools/server/server-realtime.cpp) 将非取消的结束统一报告为 `completed`，不能单凭事件名推断自然停句。时间从本地测试客户端提交输入算起，不含扬声器播放；B 的首个 PCM 没有更早，但整句更快生成。按 20 ms 窗口、RMS 高于 −40 dBFS 计，A 两轮分别为 10.92 / 3.00 秒，B 为 1.26 / 1.50 秒；它们是能量统计，不是语音时间戳。

把实际输出 PCM 回灌同一模型的 ASR，B 两个波形在英文和中文语言提示下都返回了带 six 或 6 的同一句话，A 两个波形的听写则彼此不一致。独立的 Windows en-US 自由听写正确还原了已知输入，对 B 的两次输出分别听成 “The answer is six” 和 “The answer is sex”；A 两次均未还原目标答案。交错输出的文本是模型同时生成的答复，不是与播放进度逐字对齐的转写。两次 B 的文本语义都答对，但第二次发音未获独立确认；两次都多说了 “The answer is”，没有严格做到只报数字。因此显式语音片段采用 B；中文回答和真实麦克风对谈分别验收。

[官方模型卡](https://huggingface.co/LiquidAI/LFM3-Omni-2B#voice-chat-speech-and-text-responses)推荐语音聊天使用交错模式。此次投影器实读的声学参数为 temperature 0.4、repetition penalty 1.2、窗口 64；b11960 的[投影器加载](https://github.com/ggml-org/llama.cpp/blob/b11960/tools/mtmd/clip.cpp)和[声学生成器](https://github.com/ggml-org/llama.cpp/blob/b11960/tools/mtmd/mtmd-helper-gen.cpp)与此匹配。服务 `/props` 的通用 temperature=0、top_k=1 是另外一层，不能据此说声学生成被设成了贪心。

### 桌面气泡：文字与原声分别交付

桌宠发送短 WAV 时，桥接器先核实服务接受 `["text","audio"]`，再发送本轮录音。Aqua 同时生成原声与文字；文字不是逐字听写。接收端确认所有声音样点已经播放，并将文字呈现在同一气泡的聊天界面后，Chat 才把这条文字答复保存进个人会话。中途停止只记实际播放时长，不将其余声音或未显示的文字当作已交付。写盘失败会报告本轮未能保存，旧记录不变，迟到回执不能补写；输入与回复的音频均不落盘。

`--verify-chat-voice-live` 从原 Windows 气泡发出两种语言的合成录音，使用真实工作站单卡 RTX 3090 及离线 Web Audio 接收器（没有动用麦克风或扬声器）。同一次会话中：
- 英文算术得到了文字 “The answer is 6.”；接收器完整呈现 59,520 个样点（2.48 秒，40/192 输出 token），同一句文字出现在快捷气泡与聊天记录中。
- 再发同一段英文时生成了 76,800 个样点（3.20 秒，49/192 token），停止后只呈现 38,400 个（1.60 秒）；记录中只有停止回执，没有完整的并行文字答复。
- Windows 本地 Huihui 合成「我去泡茶，你想喝什么？」。模型的文字回复原样重复了「我去泡茶，你想喝什么？」。收到的原声为 105,600 个样点（4.40 秒，67/192 token），没有独立转写。**中文这一例接通但没答题**，不是到达输出上限。随后回到同一文字输入框，模型正确记得之前的钥匙名 `Marzipan`。

### 中文复读，出在哪一段？

[Liquid 官方模型卡](https://huggingface.co/LiquidAI/LFM3-Omni-2B#model-details)明确把中文列入文字及语音支持；其多语种 ASR 报告包含中文，TTS 质量分数测的是英文，并非中文对话验收。对桌面泡茶这个失败样例，用同款 Huihui 在内存中新合成**一次**「我去泡茶，你想喝什么？」（16 kHz 单声道、53,600 个 PCM16 样点，3.35 秒），所有声学条件使用其中同一份数据。不将其视为上一轮的原始录音。本次从原生 WebSocket 入手，固定上述模型/投影器、上下文长度、192 输出上限、Aqua 人设、合成生活状态及带角色名的历史。

| 条件 | 实际结果 |
| --- | --- |
| 官方转写会话，语言 `zh` | 806 ms；完整还原「我去泡茶，你想喝什么？」 |
| 同音频要求回答，只开文字输出 | 原样复读，10/192 token |
| A：同音频，Aqua 上下文，交错文字+原声 | 文字原样复读；4.48 秒音频，68/192 token |
| B：只在 A 的系统消息末尾追加厂商文档的交错模式指令 | 文字仍原样复读；4.48 秒音频，68/192 token |
| 触发后的唯一对照：与“只开文字输出”相同，把新输入从音频换成 ASR 正确转出的原句 | 「我想喝一杯清冷的绿茶，听起来很舒服。」18/192 token |

[b11960 的 WebSocket](https://github.com/ggml-org/llama.cpp/blob/b11960/tools/server/server-realtime.cpp) 区分专用转写和回答会话。模型自己的回听只还原了与中文谐音的英语片段，Windows 普通话听写连已知输入也漏掉。随后用独立的 CPU 多语种 faster-whisper-small 对同一次实验的输入和两份原声作匿名复核，固定自动语言、强制中文两组条件，均不给提示词。两组都准确还原「我去泡茶，你想喝什么？」，均未从两份答复稳定还原出完整中文，其中一份只辨出「泡茶」。这例在原声直答时复读了输入的文字，输出的语音也难以识别；走普通话转写、再发文字时能回答想喝绿茶。三份原始音频、盲序和识别结果保存在本机 `.local/reviews/runtime/lfm3-voice-budget.zip` 的 `prior-zh-tea/`。

复验：按桌面 [`zh-tea` 合成样本](../../apps/desktop-3d/src-tauri/src/bubble.rs)的固定文本、Huihui 音色及格式保存一份合成 PCM（非麦克风录音），运行 `node tools/jetson/check-omni-quality.mjs 18082 --zh-tea <synthetic.pcm> [已有的私有输出目录]`。只有当输入转写准确、两个 mixed 和语音→文字三个回答都逐字复读时，脚本才运行最后的文字对照。不要靠重抽改善记录。

### 已接入原气泡：中文转写、人工修改、文字回复

同一模型、同一段聊天；语音识别和发消息是两个操作。`--verify-chat-transcription-live` 从原 Windows 气泡读取 3.35 秒的合成普通话。固定 SSH 中继在隔离 RTX 3090 上只把本轮 PCM 发给 LFM3 的 `type:transcription, language:zh` 会话，按本次已提交的音频项 ID 接受完成事件。它不附聊天历史，也不请求语音或文字回答。

| 用户操作 | 实际结果 |
| --- | --- |
| 原草稿为「顺便问一句：」，选择 WAV「我去泡茶，你想喝什么？」再点「转成文字」 | 逐字识别，将新文字追加并选中；原草稿仍在宿主，未确认的预览不进入历史。 |
| 中途取消转写，或预览后点「撤销转写」 | 都没有新增消息，原草稿保持不变。 |
| 把转写改为「我去泡茶，你想喝绿茶还是红茶？」再点原发送键 | 旧聊天保留，只有含原草稿和修改内容的文字进入本轮。LFM3 的实际文字回答为「我去泡茶，我想喝绿茶。」它选了绿茶，但也复述了用户的动作。 |

该入口不留存音频，不驱动扬声器。下一步可单独验证[本机合成器](../../evaluations/results/jetson-engineered-voice.md)显式朗读已显示的答复及中断，系统音色应与 LFM3 原声清楚区分。

### 桌面自主决策

对话和身体决策共用 [persona.txt](persona.txt)。[Jetson 适配器](../../packages/companion/src/jetson.rs) 在同一容器内运行一次性自主决策客户端，向模型请求受 JSON Schema 限制的结果。不会更新远端服务。开发态配置查找顺序与开关见[桌面说明](../../apps/desktop-3d/README.md)。

输入限当前活动、情绪和精力档位、时段、形态、获准的粗粒度环境、工作区位置及最近运动回执，不附文件内容或屏幕图像。位置与独立视线使用 0 至 100 整数格，宿主归一化后校验。只有完整结束的流和合法动作可进入生活调度。取消或过期时丢弃，服务失败可降级为本地选择。设备不接收逐帧请求。

## 准备与部署

在 Jetson 的独立版本目录中放置本目录的 `start.sh`、`stream.py`、`persona.txt`、`compact.txt` 与 `scenes/`（含 `chat.txt`、`late_night.txt`、`quiet_work.txt`、`rest.txt`）。预先准备本地 NVIDIA 容器环境、Python 3、支持相应模型架构的 llama.cpp GPU 构建、GGUF 权重与匹配的视觉投影器。已测试 LFM3-VL-2B Q4_K_M 与 F16 投影器。

在设备上设置四个必填环境变量（以及可选上下文参数）。不要把真实值提交到 Git。

| 变量 | 内容 |
|---|---|
| `AQUA_VISION_IMAGE` | 已有兼容的本地容器镜像，包含 Python 3 和 CUDA 运行库 |
| `AQUA_LLAMA_BIN` | 包含 `llama-server` 和匹配动态库的绝对目录 |
| `AQUA_VISION_MODEL` | 模型 GGUF 绝对路径 |
| `AQUA_VISION_PROJECTOR` | 投影器 GGUF 绝对路径 |
| `AQUA_CTX_SIZE` | 可选，上下文长度，默认 `32768` |
| `AQUA_BATCH_SIZE` | 可选，批大小，默认 `512` |
| `AQUA_UBATCH_SIZE` | 可选，微批大小，默认 `128` |
| `AQUA_CACHE_RAM` | 可选，前缀提示缓存上限（MiB），默认 `256` |
| `AQUA_KV_TYPE` | 可选，KV cache 量化类型（非空时同时传 `--cache-type-k/v`） |
| `AQUA_FLASH_ATTN` | 可选，设为 `on` 时附加 `-fa on` |

```sh
sh start.sh
# 检查服务与上下文配置，返回 {"ready": 2, "ctx_size": 32768, "persona_tokens": ...}
echo '{"version":2,"op":"probe"}' | docker exec -i aqua-companion python3 -u /opt/aqua/stream.py
# 需要随设备启动时，在健康检查通过后启用
docker update --restart unless-stopped aqua-companion
```

脚本不会拉取镜像、清空已有同名容器或停止其它服务。权重、引擎目录与静态人设/场景文件（`stream.py`、`persona.txt`、`compact.txt`、`scenes/*.txt`）均只读挂载。`persona.txt` 是版本化的 Aqua 静态角色核心，工坊可只读复用。记忆、关系、授权和运行状态由各宿主独立提供。四份 `scenes/*.txt` 按 `scene` 枚举在会话内切换。

Windows 先确保所选 SSH 别名已验证主机密钥、支持非交互认证且可执行该容器命令。将 `{"host":"example-device"}` 保存到程序旁的 `aqua-jetson.json`，替换成已验证的别名并重新启动。设备配置、主机密钥和登录凭据不进入 WebView。

## 协议 v2 与生命周期

- 一个请求占一条 SSH 通道，标准输入首行读取上限 1 MiB（HTTP 生成超时 `120s`，健康检查 `4s`）。收到 `"version": 1` 时返回 `{"error": "upgrade"}`。
- `op: "probe"`（或 `"messages": []`）：查询 `/health` 与可选 `/props`，返回 `ctx_size`；引擎声明时还返回 `input_modalities.{vision,audio,video}`，匹配部署别名时返回 `profile:"lfm3-omni-2b"`。已配置的 Omni 模型另以不带音频的 WebSocket 协商普通话转写，成功才返回 `mandarin_asr:true`。能力声明不代表声音已经播放或已授权采集。
- `op:"media"`：沿用 `messages` 和文本回复流，另给 `attachment:{"mime":"image/png"|"audio/wav","data":"..."}`。仅当前用户这一条附一份显式选中的内容；不接受 URL 或路径，不触发生活邀请，不写记忆、不复用此次请求的提示缓存。PNG 每边最多 1536 像素；WAV 为单声道 PCM16、8–48 kHz、最多 15 秒；各自都须在 512 KiB 内，整体请求仍限 1 MiB。宿主应先缩图/裁音并由用户明确发送。未支持的模态直接回 `unsupported_modality`；无效附件回 `invalid_attachment`，不会伪装成看过或听过。录像输入仍属于引擎试验，不是此桌宠附件接口。
- 桌面宿主在首次发送前探测模型窗口。探测无有效窗口时保留本地生活，待服务恢复。传输仍受 1 MiB 请求体上限约束。
- `op: "chat"`：接受 按模型窗口预算编排的非空、奇数条交替 `user`/`assistant` 消息（单条 `<= 16384` 字符）、可选 `scene`（白名单 `chat` / `late_night` / `quiet_work` / `rest`）、可选 `memories`（`<= 30` 条、每条 `<= 256` 字符）与 `summary`（`<= 8192` 字符），按 `persona -> [当前场景] -> [已确认的长期记忆] -> [前情摘要]` 严格顺序装配单一 `system` 前缀以复用 `cache_prompt`（`reset_cache: true` 时显式关闭）。`max_tokens` 钳位至 `64..4096`（默认 `1024`）。流式输出 `{"delta": ...}`，忽略 `reasoning_content`，仅在收到 `finish_reason == "stop"` 与 `[DONE]` 时返回 `{"done": true, "prompt_tokens"?, "cached_tokens"?}`；截断或异常结束返回 `limit` / `incomplete` / `unavailable`（不透传服务端原文）。
- `op: "compact"`：接受 `prior_summary`（`<= 8192` 字符）与 按同一窗口预算编排的一组或多组 `{user, assistant}` 对话（使用 `compact.txt` 指令，`temperature=0.2`、`cache_prompt=false`、`max_tokens <= 1536`），仅在完整结束时返回 `{"summary": ...}`。

### 可选的生活邀请

新桌宠在 `op: "chat"` 请求中附带 `life_invites: 1`。本目录新版脚本只在正常结束的 `done` 末包中回传同一标记。旧客户端不请求能力，旧脚本忽略字段，双方仍能按原协议聊天。桌宠先完成本轮文字，再通过相同的固定 SSH 命令发起独立的 `{"version":2,"op":"invite","text":"早点睡吧"}`。分类限当前用户这一句，至多 4,000 字，使用同一个容器内模型与约束输出，超时或失败不重试。不会读取助手正文、对话历史或长期记忆。

基础动作回包为 `nap`、`read` 或 `none`，例如 `{"invite":"read"}`。在研究协议中，当宿主给已验收的后端另外报告本轮小桌能力 `desk_state: "ready" | "active"` 时，分类器也能提议 `desk_start` 或 `desk_stop`；这些提议分别要求当前可召桌、已有任务。小桌任务、渲染帧和几何不发送给模型。明确否定、推迟或引用等情况可提前弃权。只有模型判为向角色发出的当下请求、目标受支持且当前状态匹配，才可能向[本地生活调度器](../../docs/autonomous-life.md)提议。实例、版本、有效期和动作进度都由桌宠负责。新前台请求会取消未完成的分类。

从仓库根目录运行 `uv run --project tools/art-pipeline --locked python -B -m unittest discover -s tools/jetson-chat` 检查协议。
