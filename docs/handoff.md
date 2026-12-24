# 当前交接

## 本机联调

本轮普通 Windows 试用以用户已试过的 `3886b02-preview/Aqua.exe` 为回滚对照，日用安装未更换。后续本机只给一个可直接启动的已验收 EXE；不再上传 ZIP。常规版站姿双鞋的投影高度差已从 8.34 降至 0.24 物理像素，两形态普通坐姿均能从真实眨眼/小睡重新睁眼；常规版眼裂视觉仍偏窄。 两形态的原生鼠标分区/拒绝/恢复已通过 36 项，同一轻揉在 30/1000 Hz 与合并事件下反应一致；正常大小下腕袖和脸部可辨，躯干/尾叶局部反馈仍需提高。步态平移感、Q 走动时下摆的垂坠、无假凳的地面坐姿、两形态尾叶轮廓及分区真实触碰仍是更新前的验收门。[原生坐姿与双鞋证据](../evaluations/results/desktop-autonomy.md#清醒坐姿与常规版双鞋)与[耳鳍和发束的局部证据](../evaluations/results/figure-review.md#鳍耳机械可动与日常可读性)分别维护。


当前私有 Q 整身试衣件在 `.local/reviews/volume-graft/chibi/combined-body/Aqua.glb`，可从原图对应的既有几何、配色差分与裙格[一条命令复建](../evaluations/results/figure-review.md#q可重建的整身试衣件)。真实走动、读书和起身的连续回放已核过；坐读时前裙翻起和白围裙折到腰部仍可见，合并款已进入隔离试用包，日用安装未换。同一整身已在原生宿主验证读书轻触、双击开聊和透明留白穿透；[新 Q 小桌实录](../evaluations/results/desktop-autonomy.md#隔离试用包内的落地小桌)已由普通试用包自己的动作菜单验收。

Q 版有机双叶候选读书时，轻点实际露出的哪侧尾叶，她就向那侧短暂回眸再继续读。同一套原生点击、权威触碰回执与常规版既有阅读动作已[在非输入测试桌面复验](../evaluations/results/desktop-autonomy.md#读书途中轻碰外露的尾巴)；原日用包未替换。

两款新的[有机双叶候选](../evaluations/results/figure-review.md#可重建的双叶与腰后接合)按确认的立绘与结构图册继续建模。早期八秒片能查脚、尾和坐垫接触，衣裙和尾叶的柔软观感没有通过；该片保留作同输入对照。已复核的进步包括常规尾尖的硬凸点修型和 Q 裙的局部接缝，日常尺寸下的尾叶局部软压、裙衬收势及坐起时前裙跨膝仍按各自的[材质与裁片记录](../evaluations/results/figure-review.md)推进。隔离试用只采用上文可复建的 Q 合并件；其余尾形、衣料实验和原日用安装各自保留。

当前 Windows 隔离试用为 **a87971d**：解压同一份 `.local/deliveries/Aqua-Desktop-Preview.zip`，双击 `Aqua.exe`。点「动 → 散步」看 Q 迈步时裙摆盖膝、常规版前后脚交替；两款到达后保留行进朝向。转到背面看 Q 后冠两束柔光。站稳且没有交互时 Q 减少重绘，鼠标靠近即恢复。Q 的小桌、双形态的气泡与点击已在同一包复验。原日用安装、用户试过的 `3886b02` 和已交付的本机入口保留。详见[实际步态回放](../evaluations/results/desktop-autonomy.md#常规版按实际腿长决定下一脚)、[同一程序的画质与静息成本](../evaluations/results/desktop-autonomy.md#同一真实绘制下的-q-后发与安静开销)及[下一道重量交接门](embodied-roadmap.md#当前交付走出一步的重量立绘的材质和常驻开销)。

保留的旧身份离线回滚：`.local/deliveries/def99d1/Aqua.exe`，可试阅读时碰尾、「动作 → 吹个泡泡」，或在白天活泼模式下选一次小憩，等她醒来自己玩；到位或泡泡飞过时摸她，观察两种让路。此包包含[自主玩耍记录](../evaluations/results/desktop-autonomy.md#到位后三种结果)和[快速摆尾漏碰修复](../evaluations/results/desktop-autonomy.md#快摆尾两次显示之间的接触)。双形态、七项动作、移动与朝向已从这个打包可执行文件复验。原日用 `5192dee` 保留原位，没有切换设备服务或替换安装。[桌面宿主说明](../apps/desktop-3d/README.md)维护构建、配置、交互与复验命令。2026-12-22 本机严格 P0 核验通过，四张 v1 设定图均可定位。当前使用临时双形态绑定，美术和长时间陪伴仍待验收。

研发分支已有新的[对话、注视与桌面输入连续性验收](../evaluations/results/desktop-autonomy.md#对话注视与桌面输入连续性)，源码 `f803ee3` 通过隐藏双 WebView 复验；`8059b46` 的 LFM3-Omni-2B GGUF 在工作站完成合成文字、图片、语音与带声视频对照，[设备说明](../tools/jetson-chat/README.md)记录复验及资源边界。原 Orin VL 服务和日用桌宠未切换。统一对话入口支持单次显式图片、短 WAV 及朗读；新增的[本地短录音链路](../apps/desktop-3d/README.md#操作)在真实 WebView2 的紧凑与展开窗口均以合成音源实测录制、试听和取消。生产麦克风入口未开启，中文双工与 Orin 共驻仍待实测。研发分支的两款原始绑定已经能[从实际皮肤表面区分摸头、碰尾和碰鞋](../evaluations/results/desktop-autonomy.md#鼠标实际碰到哪一部分)，并在被道具遮挡时拒绝误触。读书时碰尾只引起局部回弹，手掌和书签保留。还可从动作菜单[吹出三维泡泡](../evaluations/results/desktop-autonomy.md#三维泡泡与尾叶)：真实叶面碰到才破，抬尾避开就飞过。造型仍需多视角候选及双形态验收。

Q 在已修过手部表情的隔离包里有一个可操作的[小桌入口与实际录像](../evaluations/results/desktop-autonomy.md#隔离试用包内的落地小桌)：落地站稳时从「动」选「小桌边歇会儿」，先搭近臂再搭远臂，能收起、触碰打断、拖离、继续聊天。场景只增加一张有桌脚的自有低桌。Q 也能在隔离桌面[轻搭自己的真实聊天窗](../evaluations/results/desktop-autonomy.md#q-轻搭自己的聊天气泡)：正常并排时够不到便不动，获准且确实可达时才接触；窗移动但仍存在时先撤袖再下降，关闭则不再追逐旧边。两形态已分别在[原生测试窗沿验证足底支点](../evaluations/results/desktop-autonomy.md#自有原生窗沿一只鞋先承重)。常规版在单独的 Windows 原生试验中从菜单召出按自身尺寸搭设的小桌，单臂轻搭后收回；第二次接近中被碰触，未搭住就收手。见[实际主画面与接触记录](../evaluations/results/desktop-autonomy.md#常规版在原生试验中单臂轻搭)。普通试用包仍只提供 Q 的入口。原日用安装未替换，没有感知私人工作窗口。

隔离模型已完成[腰后实穿与 193 帧复验](../evaluations/results/figure-review.md#后衬裁口与成衣复验)。双形态的尾柄穿过南瓜裤、包边和外裙；两片后衬已各自裁口，孔下保留连续布桥。打开 `.local/reviews/volume-graft/motion-review/lining-final/Aqua-motion.mp4` 看同机位正常速度对照；`{chibi,mature}/lining-fit/waist/` 内有三姿成衣、隐藏外裙与剖面。后续的日常动作与 Mature 坐垫校准见本页开头；剩余的是转步鞋底与坐垫局部接触。日用资产未替换。

## 先复验两项用户反馈

原[编辑框与自主活动反馈](../evaluations/results/desktop-autonomy.md#5192dee-用户回测)现已拆开。隔离试用包已按实际角色框复验透明留白、底窗点击穿透、形态切换、缩放锚点与单击/双击/拖动。日常自主行为仍需较长实机观察，编辑退出、锁定和免扰分别考察；不通过强制摇尾增加活动次数。

## 当前接入范围

| 工作线 | 已接通 | 仍待验证 |
|---|---|---|
| 角色与判断 | [静态角色核心](../tools/jetson-chat/persona.txt)可独立复用。环境变化、沉默和已送达内容分开处理。 | 工坊装载同一版本，隔离授权、关系和生活档。用未见情境验证选择加入、忽略、离开和继续原活动。 |
| 桌面 | [Windows 本机入口和验证命令](../apps/desktop-3d/README.md)。Jetson 自选目标和注意力，本地[导航与姿态网络](../tools/motion-train/README.md)连续预测速度、朝向、步态和骨架。约束层处理支撑与着陆，宿主校验实测位置。缺少导航权重时显式降级。[Orin Nano 8GB](../tools/motion-train/README.md#jetson-orin-nano-cpu-motion-loop) 已单独跑过真实动作网络和两款原模型的骨骼前处理。 | 验证板上实际成像与 Omni 共驻。长时间观察活动分布，验证全屏共看和聊天、攀跳和跨窗支撑、边缘藏身、异形多屏、真实接触与遮挡。 |
| 阅读和文件 | 内置读物与授权赠书。两形态共享一本书及句内落点。取书、落座、阅读和中断有修订号校验。文件暂存、退回、整理和撤销有各自回执。 | 先补取书和坐姿接触及视线，随后联调真实已读证据与推测修正。文件行为选择和对应表演另验。 |
| 造型 | [第 18 版](../evaluations/results/figure-review.md)更新尾柄弧度与蒙皮，双形态联调可伸直、抬起、转向和局部环绕。 | 修正展开后的腹侧凸起、正侧双尖重叠和后斜轮廓。Mature 已试做[独立鳍耳绑定](../evaluations/results/figure-review.md#鳍耳机械可动与日常可读性)，原尺寸盲审未过，保留现行角色。另验随机可达目标和完整过渡。 |

交付条件见[路线图](embodied-roadmap.md)。
