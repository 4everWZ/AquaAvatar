# Aqua 的 Jetson 文字服务

Windows 桌宠使用系统 OpenSSH，通过固定的 `docker exec -i aqua-companion python3 -u /opt/aqua/stream.py` 与设备通信。设备内的模型只监听容器回环地址。无需映射 HTTP 端口、复制私钥、启动桌面代理或依赖 Tuber Studio 进程。

## 准备与部署

在 Jetson 的独立版本目录中放置本目录的 `start.sh`、`stream.py` 和 `persona.txt`。预先准备本地 NVIDIA 容器环境、Python 3、支持相应模型架构的 llama.cpp GPU 构建、GGUF 权重与匹配的视觉投影器。已测试 LFM3-VL-2B Q4_K_M 与 F16 投影器。旧二进制可能无法识别该架构。

在设备上设置四个本地环境变量。不要把真实值提交到 Git。

| 变量 | 内容 |
|---|---|
| `AQUA_VISION_IMAGE` | 已有兼容的本地容器镜像，包含 Python 3 和 CUDA 运行库 |
| `AQUA_LLAMA_BIN` | 包含 llama-server 和匹配动态库的绝对目录 |
| `AQUA_VISION_MODEL` | 模型 GGUF 绝对路径 |
| `AQUA_VISION_PROJECTOR` | 投影器 GGUF 绝对路径 |

```sh
sh start.sh
# 待模型就绪后检查，成功返回 {"ready": 1}
echo '{"version":1,"messages":[]}' | docker exec -i aqua-companion python3 -u /opt/aqua/stream.py
# 需要随设备启动时，在健康检查通过后启用
docker update --restart unless-stopped aqua-companion
```

脚本不会拉取镜像、清空已有同名容器或停止其它服务。权重、引擎目录和两份应用文件只读挂载。用 `docker stop aqua-companion` 暂停，用 `docker start aqua-companion` 恢复。更新挂载文件或换版后从对应版本目录重新创建专用容器，保留旧版目录供回退。

Windows 先确保所选 SSH 别名已验证主机密钥、支持非交互认证且可执行该容器命令。将 `{"host":"example-device"}` 保存到程序旁的 `aqua-jetson.json`，替换成已验证的别名并重新启动。配置只接受一个别名。设备配置、主机密钥和登录凭据不进入 WebView。SSH 账号权限由设备管理，桌宠程序只执行上面的固定命令。

## 消息与生命周期

- 一个请求占一条 SSH 通道。标准输入首行是版本 1 的 JSON，`messages` 为空时仅检查健康状态。对话按 user、assistant 交替，最后一条为 user。每条只取 `role` 和 `text`。角色说明在板上读取。
- 桌宠发送 `watch: true` 并保持输入管道。通道断开时关闭本次 HTTP 连接。输出逐行返回 `delta`，只有正文非空、停止原因是 stop 且收到结束帧才返回 `done: true`。推理内容、凭据与设备报错原文不转发到气泡。
- 窗口之间只共享设备状态与一个推理槽。断线不重放，回复截断不计入后续上下文。模型上下文 4096 tokens，每次最多生成 256 tokens。关闭 WebUI、容器日志和服务端提示缓存复用，不写对话文件。此处不提供录音、截屏、工具调用或其他 Agent 调度。

从仓库根目录运行 `uv run --project tools/art-pipeline --locked python -B -m unittest discover -s tools/jetson-chat` 检查协议。真实链路跑[桌宠验收](../../apps/desktop-v2/README.md)中的 `--verify-jetson --pets 2`。
