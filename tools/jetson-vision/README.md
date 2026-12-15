# Jetson 合成画面单项试验

用两张仅含构建状态和随机编号的模拟桌面测试 GGUF 视觉模型。此试验只测静态读图、耗时和整机内存。它不能证明连续视觉、通话、音色或双工能力。联合验证见 [P0-C](../jetson/README.md)。

## 准备输入

在仓库根目录使用 Node 24 运行。可以复用已生成的试验目录，复测同一模型对照时请保留同一份答案表。

~~~powershell
node --test tools/jetson-vision/*.test.mjs
$trial = (node tools/jetson/probe.mjs prepare | ConvertFrom-Json).folder
node tools/jetson-vision/probe.mjs input $trial | Set-Content -Encoding ascii "$trial/frames.json"
~~~

`input` 从 `plan.json` 中提取两组受限字段，用[共享生成器](../jetson/challenge.mjs)重新绘制图片。输出是给 [isolated.py](isolated.py) 标准输入的两个 Base64 PNG 字符串组成的 JSON 数组。容器无需读取试验目录、答案表、屏幕或麦克风。

## 在已授权的离线试验板上运行

把 `frames.json` 和 `isolated.py` 放进板上本次专用的空目录。使用已在板上的 Linux ARM64 镜像、兼容 CUDA 的 llama-server、Python 3 和匹配的 GGUF 主模型及视觉投影器。只使用独立的试验权重，脚本会对这两份文件提示内核释放文件缓存，避免影响其他工作负载。

在该目录使用 Bash，提前设置以下本地环境变量。

| 变量 | 内容 |
|---|---|
| `AQUA_VISION_IMAGE` | 已核验的本地镜像标识 |
| `AQUA_VISION_MODEL` | 板上试验主权重文件的绝对路径 |
| `AQUA_VISION_PROJECTOR` | 同模型匹配的视觉投影文件的绝对路径 |
| `AQUA_LLAMA_SERVER` | 可选，镜像内可执行文件的位置 |

~~~bash
(
  set -euC
  test -f "${AQUA_VISION_MODEL:?}"
  test -f "${AQUA_VISION_PROJECTOR:?}"
  test -s frames.json
  test -f isolated.py
  docker run --rm -i --pull=never --network=none --runtime=nvidia \
    --mount "type=bind,src=$PWD/isolated.py,dst=/probe.py,readonly" \
    --mount "type=bind,src=$AQUA_VISION_MODEL,dst=/model.gguf,readonly" \
    --mount "type=bind,src=$AQUA_VISION_PROJECTOR,dst=/projector.gguf,readonly" \
    --env "AQUA_LLAMA_SERVER=${AQUA_LLAMA_SERVER:-/opt/llama/bin/llama-server}" \
    --entrypoint python3 "${AQUA_VISION_IMAGE:?}" /probe.py \
    <frames.json >vision.json
)
~~~

命令不拉取镜像，不发布端口，只在隔离容器内通过回环请求模型。只挂载三份只读文件。已有 `vision.json` 时重定向会失败，为每个试验使用新目录。若容器失败，保留本地错误记录诊断，不把部分输出当作结果。

## 核对实测记录

将 `vision.json` 放回生成这批输入的本地 `$trial` 目录，保留原始记录。原始日志与设备标识不进入 Git。

~~~powershell
node tools/jetson-vision/probe.mjs check $trial
~~~

工具按顺序检查两项回答，去除首尾空白后必须恰为状态、一个空格和四位编号。会输出匹配数量、每轮请求时间、引擎就绪用时、最低可用内存和系统计数差。缺失或损坏的记录、回答不符或新增 OOM 事件会返回非零退出码。请另核对原始 `offload` 是否确实启用 GPU，并结合系统负载判断换页和延迟。

`coldMs` 计至引擎健康检查成功，`elapsedMs` 覆盖发起单次读图请求至收到完整响应。系统内存每约 250 毫秒取样，可能漏掉瞬时峰值。两次静态请求无法说明长期稳定性，也不能用于计算通话首音延迟。
