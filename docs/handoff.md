# 当前交接

## 本机联调

两款新尾形已在各自实测骨长、双叶厚宽与腰高下限速。见[整段日常实测及尚存穿模](../evaluations/results/figure-review.md#真实体型下的日常动作及碰撞)。打开 `.local/reviews/volume-graft/motion-review/supported-daily/Aqua-daily-motion.mp4` 可对照双脚和尾叶贴地、受触松支点、转步与落座。当前实验 GLB 与日用安装分开；长时间安静不会强制摆尾。

当前本机隔离试用：稳定压缩包 `.local/deliveries/Aqua-Desktop-Preview.zip`，当前直接入口 `.local/deliveries/d367d54-preview/Aqua.exe`（此前交付的 `442a97e-preview` 和 `6f6a717-preview` 仍可打开）。该包已在 RTX 3060 / WebView2 实测两款、两手共四次触球，以及拨开、聊天与过期撤销。双击角色会聚焦同一个聊天气泡并保留长草稿；已核实 840 字中英文草稿与回看位置、两形态编辑边界、常规版独立默认尺寸和静息停留。它使用隔离资料、原日用模型，不注册全局快捷键或连接私人设备。

保留的旧身份离线回滚：`.local/deliveries/def99d1/Aqua.exe`，可试阅读时碰尾、「动作 → 吹个泡泡」，或在白天活泼模式下选一次小憩，等她醒来自己玩；到位或泡泡飞过时摸她，观察两种让路。此包包含[自主玩耍记录](../evaluations/results/desktop-autonomy.md#到位后三种结果)和[快速摆尾漏碰修复](../evaluations/results/desktop-autonomy.md#快摆尾两次显示之间的接触)。双形态、七项动作、移动与朝向已从这个打包可执行文件复验。原日用 `5192dee` 保留原位，没有切换设备服务或替换安装。[桌面宿主说明](../apps/desktop-3d/README.md)维护构建、配置、交互与复验命令。2026-12-22 本机严格 P0 核验通过，四张 v1 设定图均可定位。当前使用临时双形态绑定，美术和长时间陪伴仍待验收。

研发分支已有新的[对话、注视与桌面输入连续性验收](../evaluations/results/desktop-autonomy.md#对话注视与桌面输入连续性)，源码 `f803ee3` 通过隐藏双 WebView 复验；`8059b46` 的 LFM3-Omni-2B GGUF 在工作站完成合成文字、图片、语音与带声视频对照，[设备说明](../tools/jetson-chat/README.md)记录复验及资源边界。原 Orin VL 服务和日用桌宠未切换。统一对话入口已通过单次显式图片、录音与控制朗读的宿主验证，中文双工与 Orin 共驻仍需单测。研发分支的两款原始绑定已经能[从实际皮肤表面区分摸头、碰尾和碰鞋](../evaluations/results/desktop-autonomy.md#鼠标实际碰到哪一部分)，并在被道具遮挡时拒绝误触。读书时碰尾只引起局部回弹，手掌和书签保留。还可从动作菜单[吹出三维泡泡](../evaluations/results/desktop-autonomy.md#三维泡泡与尾叶)：真实叶面碰到才破，抬尾避开就飞过。造型仍需多视角候选及双形态验收。

研发分支已验证[双形态在独立原生测试窗沿落脚](../evaluations/results/desktop-autonomy.md#自有原生窗沿一只鞋先承重)。约一秒呼吸中鞋底距边 1.00 / 0.33 DIP，触碰、移窗及关窗会让出支撑。本项未启用私人工作窗口，也未装入上方日用包。

隔离模型已完成[腰后实穿与 193 帧复验](../evaluations/results/figure-review.md#后衬裁口与成衣复验)。双形态的尾柄穿过南瓜裤、包边和外裙；两片后衬已各自裁口，孔下保留连续布桥。打开 `.local/reviews/volume-graft/motion-review/lining-final/Aqua-motion.mp4` 看同机位正常速度对照；`{chibi,mature}/lining-fit/waist/` 内有三姿成衣、隐藏外裙与剖面。后续的日常动作与 Mature 坐垫校准见本页开头；剩余的是转步鞋底与坐垫局部接触。日用资产未替换。

## 先复验两项用户反馈

原[编辑框与自主活动反馈](../evaluations/results/desktop-autonomy.md#5192dee-用户回测)现已拆开。隔离试用包已按实际角色框复验透明留白、底窗点击穿透、形态切换、缩放锚点与单击/双击/拖动。日常自主行为仍需较长实机观察，编辑退出、锁定和免扰分别考察；不通过强制摇尾增加活动次数。

## 当前接入范围

| 工作线 | 已接通 | 仍待验证 |
|---|---|---|
| 角色与判断 | [静态角色核心](../tools/jetson-chat/persona.txt)可独立复用。环境变化、沉默和已送达内容分开处理。 | 工坊装载同一版本，隔离授权、关系和生活档。用未见情境验证选择加入、忽略、离开和继续原活动。 |
| 桌面 | [Windows 本机入口和验证命令](../apps/desktop-3d/README.md)。Jetson 自选目标和注意力，本地[导航与姿态网络](../tools/motion-train/README.md)连续预测速度、朝向、步态和骨架。约束层处理支撑与着陆，宿主校验实测位置。缺少导航权重时显式降级。 | 长时间观察活动分布，验证全屏共看和聊天、攀跳和跨窗支撑、边缘藏身、异形多屏、真实接触与遮挡。 |
| 阅读和文件 | 内置读物与授权赠书。两形态共享一本书及句内落点。取书、落座、阅读和中断有修订号校验。文件暂存、退回、整理和撤销有各自回执。 | 先补取书和坐姿接触及视线，随后联调真实已读证据与推测修正。文件行为选择和对应表演另验。 |
| 造型 | [第 18 版](../evaluations/results/figure-review.md)更新尾柄弧度与蒙皮，双形态联调可伸直、抬起、转向和局部环绕。 | 修正展开后的腹侧凸起、正侧双尖重叠和后斜轮廓。补 Mature 鳍耳蒙皮，验证随机可达目标和完整过渡。 |

交付条件见[路线图](embodied-roadmap.md)。
