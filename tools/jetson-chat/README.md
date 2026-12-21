# Aqua 的 Jetson 文字服务

Windows 桌宠使用系统 OpenSSH，通过固定的 `docker exec -i aqua-companion python3 -u /opt/aqua/stream.py` 与设备通信。设备内的模型只监听容器回环地址。无需映射 HTTP 端口、复制私钥、启动桌面代理或依赖 Tuber Studio 进程。

### 桌面自主决策

对话继续使用设备现有的文字服务。桌面自主移动另由 [Jetson 适配器](../../packages/companion/src/jetson.rs) 通过固定 SSH 命令在同一容器内运行一次性 Python 客户端，向回环地址的模型请求受 JSON Schema 限制的结果。角色定义从本仓库的 [persona.txt](persona.txt) 编入宿主。此路径不更新远端对话服务。开发态配置查找顺序与开关见[桌面说明](../../apps/desktop-3d/README.md)。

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
- `op: "probe"`（或 `"messages": []`）：仅查询 `/health` 与可选 `/props`（`n_ctx`），估算 `persona_tokens`，绝不触发生成。
- 新宿主在首发前探测模型窗口。探测无有效窗口时保留本地生活，待服务恢复。传输仍受 1 MiB 请求体上限约束。
- `op: "chat"`：接受 按模型窗口预算编排的非空、奇数条交替 `user`/`assistant` 消息（单条 `<= 16384` 字符）、可选 `scene`（白名单 `chat` / `late_night` / `quiet_work` / `rest`）、可选 `memories`（`<= 30` 条、每条 `<= 256` 字符）与 `summary`（`<= 8192` 字符），按 `persona -> [当前场景] -> [已确认的长期记忆] -> [前情摘要]` 严格顺序装配单一 `system` 前缀以复用 `cache_prompt`（`reset_cache: true` 时显式关闭）。`max_tokens` 钳位至 `64..4096`（默认 `1024`）。流式输出 `{"delta": ...}`，忽略 `reasoning_content`，仅在收到 `finish_reason == "stop"` 与 `[DONE]` 时返回 `{"done": true, "prompt_tokens"?, "cached_tokens"?}`；截断或异常结束返回 `limit` / `incomplete` / `unavailable`（不透传服务端原文）。
- `op: "compact"`：接受 `prior_summary`（`<= 8192` 字符）与 按同一窗口预算编排的一组或多组 `{user, assistant}` 对话（使用 `compact.txt` 指令，`temperature=0.2`、`cache_prompt=false`、`max_tokens <= 1536`），仅在完整结束时返回 `{"summary": ...}`。

### 可选的读书与休息邀请

新桌宠在 `op: "chat"` 请求中附带 `life_invites: 1`。本目录新版脚本只在正常结束的 `done` 末包中回传同一标记。旧客户端不请求能力，旧脚本忽略字段，双方仍能按原协议聊天。桌宠先完成本轮文字，再通过相同的固定 SSH 命令发起独立的 `{"version":2,"op":"invite","text":"早点睡吧"}`。分类限当前用户这一句，至多 4,000 字，使用同一个容器内模型与约束输出，超时或失败不重试。不会读取助手正文、对话历史或长期记忆。

回包仅有 `{"invite":"nap"}`、`{"invite":"read"}` 或 `{"invite":"none"}`。明确否定、推迟或引用等情况可提前弃权。只有模型同时判为向角色发出的当下邀请且目标受支持，才可能向[本地生活调度器](../../docs/autonomous-life.md)提议。实例、版本、有效期和动作进度都由桌宠负责。新前台请求会取消未完成的分类。

从仓库根目录运行 `uv run --project tools/art-pipeline --locked python -B -m unittest discover -s tools/jetson-chat` 检查协议。
