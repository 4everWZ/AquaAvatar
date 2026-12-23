# 用实际立绘生成、修整并验收 Aqua 的三维候选

**当前造型基准（2026-12-23）：** 以现有立绘和 ImageGen 的十页 `Aqua-body-construction.pdf` 原位迭代。Mature 第 1–4 页、Chibi 第 5–8 页分别维护身体、头部、衣层、骨架；第 9/10 页分别补 Mature / Chibi 头冠。来源与共享体积见[资产映射](../../../../assets/references.json)。两张被否的独立 90° 侧面不使用；侧深看三维转台。头冠补图供层次观察，鳍耳根厚度仍以原画和实网格验证。

从两种形态各自的最新 4K 原画提取真实机位、生成可旋转的候选，再评价布线、材质及绑定。§2–5 保留早期旧图实验的命令和观察，供对照复现。

- **能直接打开的工作流：**[多视图 Pixal3D ComfyUI 图](../../../../tools/art-pipeline/direct3d/workflows/aqua-pixal-multiview.json)。它使用 ComfyUI 官方核心节点，不需社区自定义节点；当前直接打开时仅连接已归一的正面和背面。历史三视可用下方显式参数重建。
- **当前输入：**同形态已选四视 0°、45°、135°、180°；如何区分生成条件与留出验证见下节。结构页用于裙裤、尾孔和配色。
- **怎样判定可用：**先对照原画、固定机位素模、尾叶截面和临时形变。只有造型通过[逐图审查](../../../../tools/art-pipeline/figure-review.md)才进入现有绑定与打包。接着走[美术约束](../../../../docs/mature-art.md)、[动作规范](../../../../docs/pet-animation.md)及本 skill 的 [G1–G5](../SKILL.md#five-alignment-gates)。原始网格、局部对照与桌宠正在使用的资产是三个不同对象。

## 本轮开源 3D 对照：正背输入、斜视留出

使用 ImageGen 当前 `slots.json` 中各形态的 0°、180° 作为 Pixal 的 front/back。固定版本的 [ComfyUI 多视节点源码](https://github.com/Comfy-Org/ComfyUI/blob/ea055412d7c3bc86773d5a12e877d39ea66ac3cb/comfy_extras/nodes_trellis2.py)按前、左、后、右四个方向分配相机；45°、135° 单独留给验证。已退回的 90° 绘图和 3D 推测侧面都不进入条件、拟合或分数。立绘按各自标好的头顶、鞋底、双脚中心归一到同一个身体尺度，并检查实际无遮挡时的自由尾叶。裙裤和被遮处用十页图册理解分层；旋转生成几何，记录真实侧深的不确定性。

```bash
T=tools/art-pipeline/direct3d
# SLOTS 指向已维护的 ImageGen/output/imagegen/aqua-turnaround/slots.json。
for form in chibi mature; do
  "$Q" "$T/scripts/prepare_selected_turnaround.py" --form "$form" --slots "$SLOTS"
  "$Q" "$T/scripts/run_pixal.py" --asset "$form-fullbody" --check-views
done
# 本地 ComfyUI 的「打开工作流」可载入这个双针图；只往 front / back 放对应已归一 PNG。
"$Q" "$T/scripts/build_pixal_workflow.py" --asset chibi-fullbody --condition front-back --ui "$W/aqua-pixal-multiview.json"
# 在既有离线 Comfy 环境，确认单卡空闲后才运行。此命令先只检查输入和已缓存权重。
"$C" "$T/scripts/run_pixal.py" --asset chibi-fullbody --gpu "$GPU" --check-inputs
# 去掉 --check-inputs 才会提交一次采样，已完成的同条件结果不会被覆盖。
```

在生成的私有工作目录读取 `*-result.json`，取其中实际输出的 `subfolder/filename`。用 [四视图审查](../../../../tools/art-pipeline/direct3d/scripts/review_selected_mesh.py)生成 `four-angle-review.png` 和 `review.json`：

```bash
"$Q" "$T/scripts/review_selected_mesh.py" --repo "$PWD" --views "$W/calibration/turnaround-$form" --mesh "$MESH" --result-receipt "$RECEIPT" --scope new-sample --out "$W/reviews/selected-$form"
```

`--views` 内四张 RGB、相应的 `*-alpha.png` 和 `viewbook.json` 可随原配准跨机使用；未接受的 90° 无输入、无分数。真三角面的统一正交投影只用 0°/180° 定比例和位置，45°/135° 不再重配准。按留出角分别读轮廓 IoU 与双向边界误差（除以身体高 H）；深度、衣层、身份与外观仍以实际转台和原画检查。投影裁切或未渲染贴图透明度时，只读几何结果。包含镂空发丝、眼部或衣料 `MASK` / `BLEND` 的自包含 GLB，可在同一命令加 `--material-blender /path/to/blender`：四核 CPU 按原 UV、材质透明度与同一相机实渲染，轮廓以 alpha ≥ 0.5 计，并同列保留纯几何分数。透射/折射材质需另定背景，不能沿用此口径。

先看各形态的 `$W/calibration/turnaround-<form>/registered-views.jpg`，再比同镜头下真实生成网格与两张斜视、已认可的尾根/衣层和形态各自的轮廓。历史有机 Y 网格的同一站立姿势已另作有材质基线：Q 版保留角 45°/135° 的轮廓 IoU 是 0.717/0.738，Mature 是 0.645/0.611。Q 版实际有 23 个 MASK 材质和一个 BLEND，纯三角覆盖把发饰等镂空也填实，导致正后视多算约 1.55 万像素；Mature 的 28 个材质均不透明，材质与几何轮廓在四个角度的 IoU 均超过 0.997。这些对照没有使用新采样。

**2026-12-23 双形态实测：退回全身生成。** 在同一张空闲 RTX 3090 上各运行一次 `colored1024/front-back`，仅用保留的 0°/180° 生成和配准。将真实 GLB 的顶点色、三角面按同一相机投影到从未参与生成或配准的 45°/135°，四个形态/角度均落后于上面的有机 Y 基线。

| 形态 | 输入 0° / 180° IoU | 留出 45° / 135° IoU | 留出边界 P95 / 身高（45° / 135°） | 采样耗时 / 实测整卡峰值 |
| --- | --- | --- | --- | --- |
| Chibi | 0.772 / 0.762 | 0.428 / 0.512 | 0.185 / 0.167 | 77.12 秒 / 11,679 MiB |
| Mature | 0.747 / 0.719 | 0.403 / 0.424 | 0.140 / 0.150 | 46.63 秒 / 10,333 MiB |

正背面都能读出衣服主色，转到斜面，两款的上身都明显向前倾，衣发向后展开，尾叶压成折块；Mature 头饰还有悬散的小块。两份完整网格分别约 882 / 559 万三角，均为单一不透明、无骨骼和独立布层的彩色表面。相机只从正背估计统一尺度和位置，左右画稿不是实测外参，轮廓分数与实际穿衣转面一起判断。两次执行回执、四角原色/掩码/叠图及相机参数保存在私有 `.local/direct3d/reviews/selected-{chibi,mature}`，原始 GLB 留工作站、不重复拷贝。不再重复这套全身正背采样。以已绑定有机 Y 为造型底稿，下一步在已确认的截面、衣层和光纹上逐项修整。下文保留历史三视结果与命令。

## 历史对照：12 月 18 日六张 4K 图与 Chibi 三视生成

此对照使用 12 月 18 日绘制的六张 4K 原画：Chibi 和 Mature 各自使用一套三视转面、五视细节和结构页。[清单](../../../../assets/references.json)登记原生尺寸，[面板表](../../../../tools/art-pipeline/harness/ref_calibration.py)是唯一裁框来源。旧四图留给显式 `legacy-control` 重放。后文历史数值说明旧输入下的得失，不能给新版角色定造型、尺寸或阈值。

**相机与用途。** 站姿正面用五视页的 `front`；左侧与正后用三视转面的 `side`、`rear`。三视页的中间格是后斜，不是侧面或正面。前斜和后斜留出审形。作者另批准了 Chibi 中立低角度补图，登记为 `supplementary / author-approved-generated`，用于侧后下方的双叶腹色、前后缘与尾口衣层观感；它不替换六张作者原画，不计入相机条件或截面测量。面板登记形态、原图、区域、姿势和用途；跨画页按可见头顶至落地边缘归一，不单独缩放双叶。原画是画家转面，不宣称相机外参已实测。

**裙裤、尾口与配色。** 各形态结构页第二排的四个阶段说明外裙后开缝、南瓜裤独立的带布边尾孔、尾根穿过裤孔、外层裙摆/蝴蝶结在尾根前面遮挡。按这个分层建模；尾根从骨盆后方延续，鞋、裙、裤、尾不熔为一块。`tail_hole_macro` 查孔缘与皮肤接触，`lift_bloomer` 是另一抬尾姿势的腹面与衣边参考，`cs_upper/cs_mid` 是柄截面。分别核正后蓝背、侧面浅色过渡和抬尾时可见的双叶腹色。Chibi 获准的补图在低位后斜看见双叶从饱和亮蓝过渡到青蓝，靠远端边缘才变浅，中央分叉仍为蓝色；不要做成整叶白底。原画的侧躯浅腹与补图的低位视角各对各。孔径、两片远侧厚度及运动中的互穿不能从单幅图读取；绑定后才做弯曲、抬落和回中测试。

**CPU 预检与下一次单卡试验。** 从仓库根使用 §1 的 `T/Q/C/W`；`AQUA_ART_REFERENCE_DIR` 指向六张原图同在的私有目录。已配置旧本机索引时可以用它定位上层原画目录，不会把索引里的 v1 文件当作新图。

~~~bash
"$Q" tools/art-pipeline/preflight.py
"$Q" "$T/scripts/prepare_current_views.py" --form chibi
"$Q" "$T/scripts/prepare_current_views.py" --form mature
"$Q" "$T/scripts/run_pixal.py" --art-source sheet-control --asset chibi-fullbody --check-views
~~~

实际 RGB/透明度/灰底、五个完整机位放在 `$W/calibration/current-<form>/current-views-review.jpg`；`current-structure-review.jpg` 按姿态分列十二个结构格，`viewbook.json` 保留原生尺寸、裁框、输入/留出、四阶段顺序。重编码但解码后像素相同仍可重放；把同名的左右、前后或旧 PNG 错拷进来会被拦。缺少同姿的独立尾背/侧/腹图时，当前路由不运行 `*-tail`；立起的浅腹不能冒充中立底视。

**尾巴的姿态。** 尾柄从骨盆自然下垂，转成向后的大 J 弯；Chibi 的转弯处要肥润，Mature 修长但保留体积。收成 S 是可以主动做的姿势。尾巴轻触地面时可作柔软的第三支点，迈步能后伸，转向时配重，也能抬起再拍地。按独立的中立侧面、抬尾、离地/着地三类观察验收；不把静态侧影烘成固定骨轴或永久支架。

**新版 Chibi 全身实测。** 这次用三张中立站姿面板、colored1024、种子 56/42/42/43、FOV 20°，与旧三视去阴影控制保持相同推理图。单卡 RTX 3090 从入队到写出 105.55 秒，整卡每 2 秒采样峰值 11,263 MiB。渲染和原画按头顶至落地的身高及上段头部中心对齐，侧面总宽/身高原画 0.592、旧 0.659、新 0.591；两张未输入的前斜/后斜 IoU 分别由 0.682/0.728 提高到 0.844/0.839。新稿保留为整体比例底稿；Mature 未在新版输入上重跑。

**局部美术。** 中立侧影的尾柄已经沿腿后下垂再向后展开。低机位素模下，两叶宽、棱直、底面像两块平翼；四个露出后叶位置的真实截面均不闭合，肉厚是未知值。脚印和尾叶低层区仍能分辨，勿笼统标作鞋尾粘连。低机位着色接近均匀的蓝紫色；对照作者认可的补图，要保留深蓝至青色、浅色集中在梢缘、中心与两叶夹缝保蓝。耳鳍与侧脸轮廓靠近原画，虹膜则偏青、侧脸线条粗，后腰蝴蝶结缺少清晰的独立轮廓。1164 万三角只有一个顶点色 primitive、零 skin、零 morph；裙后开缝、南瓜裤尾孔、尾柄穿出和外层遮挡还不能按层验证。下一步只取整体底稿作背景，依据当前原画和批准的低角图独立构造封闭双叶、尾根与衣物层；逐截面验厚，变姿验擦碰，再单独验眼动/表情。详见[这轮实测](../../../../tools/art-pipeline/direct3d/evidence/chibi-direct3d.json)的 `owner_4k_neutral_fullbody`；未替换日用模型。

复现 12 月 18 日的六图对照：先执行 `"$C" "$T/scripts/run_pixal.py" --art-source sheet-control --asset chibi-fullbody --gpu "$GPU" --check-inputs`；正式运行同令去掉 `--check-inputs`。固定私有候选目录后，在 CPU 审查环境执行 `"$PY_REVIEW" "$T/scripts/review_chibi_pair.py" --runs "$W/runs/pixal-chibi-shadow-separated" --current-runs "$W/runs/pixal-owner-4k-2026-12-18-chibi-fullbody" --views "$W/calibration/current-chibi" --device-label "RTX 3090 24GiB"`。输出含真实全周着色/素模、−28° 素模与着色、两张留出角、最低层面积、四条远端截面及角色通道统计。

### 当前 Chibi 的闭合尾壳与软接触（CPU）

从新版结构页 `bloomer_tail_in` 取尾根离开裤孔后的后轮廓，按暗色墨线分离相接的地面反光；用 `skeleton_side` 暴露段约束 J 弯，用另一张 `fluke_planform` 后视细节复核中央凹口和两侧尖缘。被衣服挡住的近根仅加临时闭盖。两张柄截面 `cs_upper/cs_mid` 的原图高宽比为 0.6633/0.5158；它们不给左右叶分别提供前后深度。低后方补图仅供检查颜色和观感。裙后开缝、南瓜裤孔缘、尾根穿孔、外层蝴蝶结与裙摆以后独立处理，不在这个纯尾部文件里合并。

`side-envelope-control` 把侧图总包络沿宽度分配；`rounded` 另为每片叶放样连续的椭圆截面，两者共用同一后视轮廓、曲线、顶点拓扑和审查相机。**本轮留作可动粗形，不作美术定稿。** 正后原输入 IoU 0.98736，独立后视细节最大边差从误含反光的 0.2201W 降到 0.0176W；W 为中立整尾的横向展宽。圆叶两个 25/50/75% 局部切面序列均实际闭合，三条测深线各击中两面；中线厚分别为 19.78/18.37/13.37% W 和 19.90/19.10/13.31% W。实际网格有肉，但在低斜素模下近侧叶仍像折起，侧画最差外缘偏差由 3.66% 增至 6.69% 侧图宽，在图高 88% 处伸得过后。圆叶腹色不再零碎，但浅青色占中立向下外叶面积 53.77%，超过原作窄浅色边的观感；蓝色中央夹缝可留。

独立的九骨 Blender 夹具实测八个姿态：中立、后展、抬起、自由左右配重、根下沉轻触、左右配重时有地面。每姿都得到六组有效截面且无非邻面自交。后展两尖约后移 0.066W；抬尾时两尖上移约 0.418/0.420W。自由左右配重相对中立平面最低为 −0.06438/−0.05807W；有地面时由下段与踝段弯曲补偿，17 个连续控制值采样的最大贴地误差为 0.000013W。它说明局部蒙皮可动且这条运动路径可触地，不模拟承重，也未测试鞋、裤或骨盆碰撞。当时叶缘前后分配未定；12 月 23 日起按本页开头的四视和共享体积，从真实转台和衣层复验这一项。闭壳通过只证明该阶段几何。

~~~bash
S="$T/scripts"; O="$W/current-chibi-tail"
# PY_SOURCE: NumPy, SciPy, Pillow, contourpy；Blender 5.3 自带 CDT 和蒙皮；PY_REVIEW: NumPy, SciPy, Pillow + C++17。
for geometry in side-envelope-control rounded; do
  if [ "$geometry" = rounded ]; then P="$O"; else P="$O/$geometry"; fi
  "$PY_SOURCE" "$S/build_current_chibi_tail.py" --blender "$BLENDER_EXE" --out "$P" --geometry "$geometry"
  "$BLENDER_EXE" --background --factory-startup --python-exit-code 1 --python "$S/blender_current_chibi_tail.py" -- "$P"
done
"$PY_REVIEW" "$S/review_current_chibi_tail.py" --out "$O/side-envelope-control"
"$PY_REVIEW" "$S/review_current_chibi_tail.py" --out "$O" --control "$O/side-envelope-control"
~~~

私有目录内的 `current-source-comparison.jpg` 对照原画，`matched-current-candidates.jpg`、`matched-leaves.jpg` 用同一机位与比例展示两种壳；`pose-lineup.jpg` 对照八个实际姿态，`current-chibi-tail.blend` 保留可编辑骨骼和色层。尺寸、归一和动作证据见 `chibi-direct3d.json → current_chibi_caudal_fixture`。

## 1．准备环境与私有工作区

以下是 Linux / WSL 的 Bash 命令，从 AquaAvatar 仓库根目录执行。模型生成在单张 RTX 3090 24 GiB 的 Ubuntu 24.04 上实跑过；几何修整和审查用 CPU。Aqua 在 Orin Nano 上消费将来的运行资产，不需要在 Orin 上执行这条生成流程。

~~~bash
T="$PWD/tools/art-pipeline/direct3d"
export AQUA_3D_WORKSPACE="$PWD/.local/direct3d"   # 也可选择 checkout 以外的私有目录
W="$AQUA_3D_WORKSPACE"
export AQUA_COMFY_DIR="$W/vendor/ComfyUI"
mkdir -p "$W/venvs" "$W/vendor" "$W/refs"
~~~

**几何工具**与**生成环境**分开。前者的精确 CPU 依赖由 [pyproject](../../../../tools/art-pipeline/direct3d/pyproject.toml) 和 [uv.lock](../../../../tools/art-pipeline/direct3d/uv.lock) 管理；需要 Python 3.12、C++17 编译器及 [Blender 5.3.1](https://download.blender.org/release/Blender5.3/)。如果已有对应环境，直接指向解释器与 Blender，无需重装。

~~~bash
UV_PROJECT_ENVIRONMENT="$W/venvs/qa" uv sync --project "$T" --frozen --python 3.12
Q="$W/venvs/qa/bin/python"
export BLENDER_EXE="$(command -v blender)"   # 或填写已安装 Blender 5.3.1 的可执行文件
~~~

**生成环境**使用固定的 [ComfyUI 提交](https://github.com/Comfy-Org/ComfyUI/tree/ea055412d7c3bc86773d5a12e877d39ea66ac3cb)、[原始工作流模板](https://github.com/Comfy-Org/workflow_templates/blob/413543c5d469526da711a17f47ca27565c129525/templates/3d_pixal3d_multi_views.json) 和[公开权重快照](https://huggingface.co/Comfy-Org/Pixal3D/tree/18e1dedea2294d98e81a74897e6e760fb268ac07)。已有对应 Comfy 环境时，只需设置 AQUA_COMFY_DIR、C 和 W；不改共享环境。新建时：

~~~bash
git clone --filter=blob:none https://github.com/Comfy-Org/ComfyUI.git "$AQUA_COMFY_DIR"
git -C "$AQUA_COMFY_DIR" checkout --detach ea055412d7c3bc86773d5a12e877d39ea66ac3cb
python3.12 -m venv "$W/venvs/comfy"
C="$W/venvs/comfy/bin/python"
"$C" -m pip install --index-url https://download.pytorch.org/whl/cu130 torch==2.10.0 torchvision==0.25.0 torchaudio==2.10.0
"$C" "$T/scripts/fetch_pixal_assets.py" --write-constraints "$W/comfy-constraints.txt"
"$C" -m pip install -c "$W/comfy-constraints.txt" -r "$AQUA_COMFY_DIR/requirements.txt"
"$C" "$T/scripts/fetch_pixal_assets.py" --fetch
~~~

四份权重合计 **8,844,075,388 字节**；不加 `--fetch` 只列清单。下载与运行完全分开：生成器只开本机回环服务，检查提交、文件长度及所需节点，保持 Hugging Face 离线。采样使用一张空闲单卡，下面用索引 1 举例；先检查自己机器，没有第二张卡时应选空闲的 0。源代码和模型清单在 [manifest](../../../../tools/art-pipeline/direct3d/manifests/pixal-environment.json)。

**为何没直接选单图 Tripo。** 先用[开源 TripoSR 代码](https://github.com/VAST-AI-Research/TripoSR/tree/107cefdc244c39106fa830359024f6a2f1c78871)和[固定权重](https://huggingface.co/stabilityai/TripoSR/tree/5b521936b01fbe1890f6f9baed0254ab6351c04a)做过低成本单正面对照。192 分辨率得 55,446 个三角面，侧面宽/身高 0.534（画 0.387），背部和尾叶被错误补全。这不是付费 Tripo 产品的测试；目前选择能用真实多视图约束、且可在一张 3090 上复现的 Pixal 链。

## 2．旧图受控复现：Mature 全身与独立尾

先核对整张原始设计页、形态和尾根/叉尖。本节的 Mature 全身坐标只适用于其 1672×941 设定页，独立尾部是 1448×1086 的 Mature 解剖页。Chibi 的真实侧面位于自己的解剖页，从 §5 的独立标定开始。输入变化时重标视图边界、比例、裁切及朝向；同尺寸不是同一张图。原画保留在私有目录。以下文件名是调用者给自己的原图设置的本地引用。

~~~bash
"$Q" "$T/scripts/prepare_views.py" --sheet "$W/refs/mature-design-sheet.png" --out "$W/calibration/mature"
"$Q" "$T/scripts/prepare_tail_views.py" --sheet "$W/refs/mature-anatomy-sheet.png" --out "$W/calibration/mature-tail"
# 无需权重即可生成可审查的 UI 图和 native API 图。
"$Q" "$T/scripts/build_pixal_workflow.py" --asset mature-tail --condition front-left-back --mode colored1024 --ui "$W/tail-workflow.json" --api "$W/tail-api.json"
~~~

全身输入将正、侧、背对齐到同一头顶/鞋底坐标；两张斜视图只用来验收。独立尾部三个原始图的根尖高度是 139、137、139 像素，保留在同一 153 像素方框中再缩放。根朝上，背深腹浅；画家视图不是带标定的扫描，背腹斜下方无真值。换成不同动作或明显不一致的转面时，应停在对齐步骤，而不是编造一个视角。

~~~bash
GPU=1
"$C" "$T/scripts/run_pixal.py" --art-source legacy-control --asset mature-tail --condition front-left-back --mode colored1024 --views "$W/calibration/mature-tail" --gpu "$GPU" --check-inputs
# 选一条实际要做的实验：同样的资产/视角/种子只需运行一次。
"$C" "$T/scripts/run_pixal.py" --art-source legacy-control --asset mature-tail --condition front-left-back --mode colored1024 --views "$W/calibration/mature-tail" --gpu "$GPU"
# 要重做全身视角对照时：mature-fullbody + $W/calibration/mature，分别设 front-only 和 front-left-back。
~~~

模型使用 FOV 20°、1024 级联，结构/基础形状/级联/纹理种子固定为 56/42/42/43，步数分别是 12/20/12/12。单正面与三视图对照只改条件输入；shape512 走不同形状预览链，不能充当 colored1024 的匹配对照。用对应的本地 result.json 查这次真正保存的 GLB 路径，而不是默认总为 _00001。若是全身，使用 review_mesh.py 的 `--up y` 固定相机分别渲染颜色和素模，再用 review_details.py 看脸、耳鳍、尾根、鞋底和两个未作为输入的斜角。

## 3．从独立尾部实际网格到可审查候选

将 RAW 指向上一步**独立标本**生成的原始 GLB，不是全身输出。原始生成表面保持不动。CPU 流程用实际投影的前、后最外层深度清理破损拓扑，产生仅清拓扑的对照，再只在尾梗和原先过高的右叶修形。对有大面积倒扣或多个明显相互遮挡的部件，不应把此双层外壳法用到全身。

~~~bash
RAW="/absolute/private/path/to/the-isolated-tail.glb"
"$Q" "$T/scripts/run_tail_retopo.py" --raw-mesh "$RAW" --views "$W/calibration/mature-tail" --plan
"$Q" "$T/scripts/run_tail_retopo.py" --raw-mesh "$RAW" --views "$W/calibration/mature-tail" --blender "$BLENDER_EXE"
~~~

在 `$W/runs/tail-retopo/` 中先看 retopo-comparison.jpg（设定、原始、只清拓扑、局部修形，三面及斜下方），再看 fixture-comparison.jpg（同机位中立、弯梗、单叶偏转）、tail-candidate-review/under-and-oblique.jpg 和 sections.png。交付给美术查看的是静态 Aqua-Mature-Tail.blend 和 tail-candidate.glb；临时五骨架姿势只用于验证，不写入角色或覆盖现役资产。新复验的数值记录默认写到同一私有输出目录，不改历史实测。

| 实测量（H 是该尾部根尖高度） | 原画 | Pixal 原始 | 修整候选 |
|---|---:|---:|---:|
| 20% 梗部宽 / 深 | 0.296–0.318 / 0.371 | 0.311 / 0.382 | 0.311 / 0.380 |
| 66% 分叉前宽 / 深 | 0.130–0.137 / 0.120 | 0.155 / 0.131 | 0.135 / 0.121 |
| 背面左叶尖到分叉 | 0.0967 | 0.0975 | 0.0976 |
| 背面右叶尖到分叉 | 0.0913 | 0.0548 | 0.0943 |
| 两尖高度差（背面） | 0.0054 | 0.0427 | 0.0033 |
| 背 / 腹显示亮度 | 0.313 / 0.639 | 0.703 / 0.644 | 0.313 / 0.643 |

已记录的完整对照：[全身视角](../../../../tools/art-pipeline/direct3d/evidence/mature-direct3d.json)、[独立尾原始截面](../../../../tools/art-pipeline/direct3d/evidence/mature-tail.json)、[清拓扑、局部修整和变形](../../../../tools/art-pipeline/direct3d/evidence/mature-tail-retopo.json)。全身三视图把侧面宽/身高从 0.618 拉到 0.400（画 0.387），却仍把裙鞋附近的尾叶做成扁片；恢复整体体积不等于恢复鲸尾。独立尾推理耗时 83.18 秒，单 3090 整卡显存约每 2 秒采样一次，最大观测 11,773 MiB。修整候选 3,578 顶点、7,152 三角面、172,756 字节，单一闭合外壳；中立、梗弯及单叶 −12° 三个限定姿态中没有检出非相邻面的自交。没有把这些指标当作用户的美术验收。

**复现时抓到的误差。** 两个同投影、不同颜色和深度的合成三角形揭示了旧外包络程序的符号错误。修正后，同一原始网格的投影需要补的孔从 7,675 像素降到 5 像素；这张表来自修正后的纯 CPU 复跑，不再需要事后给右叶重连三角形。旧候选的测量仍留在同一份实测记录中，未作为新结果。

## 4．腹面、软叶权重和硬切边：分别做对照

同一条 7,152 面的中立尾巴上只改一个因素。H 为尾根至尾尖的高度。[这两轮的实测和取舍](../../../../tools/art-pipeline/direct3d/evidence/mature-tail-finish.json)在同一份记录中。

| 改什么 | 实际差别 | 保留什么 |
|---|---|---|
| 腹面底色 | 从真实腹面图映射浅紫白。腹面 RGB 中位数为原画 186/182/217、旧 134/168/231、新 185/181/217；拟合视角的 CIE76 中位色差 23.34→2.13，独立侧视角 17.71→18.84，背面维持 2.53。 | 保留底色而非抹平细节。所有原顶点、三角形、梗部和叉尖位置不动。侧面边界和原画细纹还没追上。 |
| 同一个右叶 −12° 动作 | 五根骨头的静止位置、角度和机位不变。把向上翘的右外叶按横向跨度分配到本叶，最挤面的面积保留率 48.7%→68.0%；第 1 百分位 68.5%→87.3%；最大拉伸同时从 129.2% 增至 133.8%。对照的右尖最大位移同为 0.10004 H，左叶不动。 | 保留这套局部测试权重。中立、弯梗和右单叶三姿态都为单一闭壳、无自交或相对翻面；连续甩动、迟滞及回弹须另验。 |
| 叉叶沿边削薄 | 两面局部细分至 15,260 面、只改表面深度。面到侧壁的 90 分位夹角却从 70.2° 增到 113.5°。 | 淘汰削薄。保留厚度，不能把法线打光或变薄当作肉感。 |
| 左侧一小条回边 | 一段封边的前后深度跨度为 0.304 H。两端在背腹图投到同一点；原画唯一的侧视角里，被更靠前的表面挡住。按原始 Pixal 网格反向可见的曲面，只替换 10 个侧壁面、不移动任何原顶点。55 个未用于拟合的截面采样点对原网格的侧向误差中位数 0.0216→0.0038 H，但局部夹角 90 分位 86.0°→155.3°，反侧斜看多出一道折痕。 | 也淘汰。新面 7183 在中立、弯梗、右叶 −12° 下都穿过原面 3382、6093；闭合不等于没有穿插。保留此前的原形、腹色和权重，不把这张 7,192 面网格接入角色。 |

**复现。** 先按第 3 节取得纠正后的独立尾结果；下面只跑 CPU，不调用生成模型。默认重放颜色、削薄对照和权重。要同时复核左侧回边，在同一条命令追加 `--include-return --raw-mesh "$RAW"`；`--plan` 只列输入、步骤和预期产物。

~~~bash
"$Q" "$T/scripts/run_tail_finish.py" --baseline "$W/runs/tail-retopo" --views "$W/calibration/mature-tail" --blender "$BLENDER_EXE"
~~~

在 `$W/runs/tail-local-finish/` 打开 `pigment-review.jpg`（原画、旧色、新色）和 `weights-review.jpg`（同姿势四机位）。可以继续修的是 `pigment-only.glb` 或 `pigment-fit/Aqua-Mature-Tail.blend`；后者是没有正式绑定的静态文件。回边的原画标注和同机位素模在 `return-strip/return-registration.png`、`return-strip/return-clay-review.jpg`。三个对照网格各有用途，不要把文件名含 trial 的负例错换到运行时。

**下一次需要的美术证据**：同一中立姿势下，从左叶反侧或斜下方看叉叶前后缘如何相接的一张标注或速写。没有它，先保留尾梗体积、左尖和现有分叉，不再猜着削。随后在同一条摆动里看梗、中、叉、两叶的迟滞与回弹。A1/A3 逐图通过，再拟合骨盆，检查裙摆、手脚、遮挡和桌面端双形态。

## 5．旧 Chibi 图：三视图把肥尾找回来了吗？

Chibi 的 1448×1086 解剖页有同排正、侧、背，侧面鼻尖向画面左。1672×941 整身设定页的中间两格才是前后斜视，不是假定的正侧面。三张真实输入在各自格子保留头顶开口、耳鳍、白围裙、双脚与尾梢，统一头顶到站立面尺度；两张斜视只供审美对照。这五张手绘不等价于校准后的五机位。解剖页下方另有 Chibi 自己的独立尾部背、侧、腹面标本，同脚底附近的尾巴不是同一姿态；它没有被塞入全身模型的相机槽。

~~~bash
"$Q" "$T/scripts/prepare_chibi_views.py" --anatomy-sheet "$W/refs/q-anatomy-sheet.png" --design-sheet "$W/refs/q-design-sheet.png" --out "$W/calibration/chibi"
# 复现历史试验时，两组使用完全相同的这套输入；已有真实收据与 GLB 时直接跳到审查。
GPU=1
for condition in front-only front-left-back; do
  "$C" "$T/scripts/run_pixal.py" --art-source legacy-control --asset chibi-fullbody --mode colored1024 --views "$W/calibration/chibi" --condition "$condition" --gpu "$GPU"
done
"$Q" "$T/scripts/review_chibi_pair.py" --runs "$W/runs/pixal-chibi" --views "$W/calibration/chibi"
~~~

在同种子、步数和 FOV 下，单正面侧视的尾巴缩成向下垂的短块；三视图确实恢复了由腿后向外弯的肉尾，侧向总宽分别为身高的 0.580 和 0.636，原画 0.630。三视图也找回了后侧的深蓝卷发和裙子的钟形，但白色大背蝴蝶结碎成了几团，裙下的尾根未读清；转到脸侧时眼颊被刘海遮得更多。两组都把鞋和尾下方生出了一块实心底盘。去颜色、以 −28° 从下方看，底盘仍在。三视图最低 3% 身高的实际网格横跨 0.528H，前后深度 0.396H，不能当成贴地阴影。**两份全身网格均不进绑定或运行时。** [完整实测、原图对照点和两组耗时/显存](../../../../tools/art-pipeline/direct3d/evidence/chibi-direct3d.json)。

### 对照：只去掉三张立绘上的接触投影

固定上一轮的原画、相机、裁框、尺度、种子与全部生成设置，复用已生成的三视图网格作为对照。三张输入只改 512×512 图的底部（y=448–480）：沿实际鞋底和尾叶边缘，把灰色投影同时从 RGB 和透明层去掉。Comfy 这条图实际接图像输出，只改 alpha 不足以证明模型看到的投影消失。审查时在深浅两种背景下确认白鞋饰、淡色尾腹和两侧叉尖，再对比送入模型的 RGB、alpha 和被移除的部分。两个斜角不作任何修改。

~~~bash
"$Q" "$T/scripts/prepare_chibi_views.py" --anatomy-sheet "$W/refs/q-anatomy-sheet.png" --contact-shadow-from "$W/calibration/chibi" --out "$W/calibration/chibi-shadow-separated"
# 先看上一步写出的 contact-shadow-audit.jpg；原始三视图网格已有，不要重跑。
"$C" "$T/scripts/run_pixal.py" --art-source legacy-control --gpu "$GPU" --asset chibi-fullbody --condition front-left-back --mode colored1024 --matte shadow-separated
"$Q" "$T/scripts/review_chibi_pair.py" --runs "$W/runs/pixal-chibi" --views "$W/calibration/chibi" --shadow-runs "$W/runs/pixal-chibi-shadow-separated" --shadow-views "$W/calibration/chibi-shadow-separated"
~~~

**这次去投影确实去掉了宽底盘。** 实物网格的 −28° 素模里，鞋底和尾下出现独立间隙；不仅是深色变浅。最低 3% 身高在水平面的覆盖面积从 0.08873 降至 0.01672 H²（−81.2%），最大连片从 99.94% 降至 29.21%；最低 5% 的覆盖面积也从 0.15740 降至 0.03090 H²。这是一个种子、同一组设定图的一次匹配对照。新看的不是整张剪影，而是由三角面真实深度栅格得到的最低 1%、2%、3%、5% 落地投影。

**保留去阴影的输入规范，不选这件网格做成品。** 侧面仍有蓝背浅肚和向后翘的胖尾，但总宽 0.659H 比原三视的 0.636H 更偏离原画 0.630H。背面尾梗末端与两片横向尾叶没有读成原画那种柔软分叉，白腰蝴蝶结还藏在乱发和裙边里，侧脸反而被刘海遮得更多。不要再抽同样的种子或继续擦图。于是改用 Chibi 自己的独立尾标本，分开检查粗柄和两片叶；实测见下节。原画正/背在 86–98% 身高处的轮廓中宽分别为 0.543H 和 0.441H，单一网格的相反正交视角则镜像同宽；不能靠强扭三维姿态去消除这个差别。

### Chibi 独立尾：有了胖尾柄，不代表有了两片肉尾叶

Q 解剖页下排标为 **Isolated Tail Specimen (External Views)**，背面、侧面、腹面依次作局部 +Z、+X、−Z；扁平的近端切口朝上。三图原生可见高度 122、121、120 px，用同一 150 px 方框，分别放大到 1024。侧图中深色背侧在左、浅色腹侧在右；不翻转或生成未画的反侧。叉间沾着浅灰纸面投影，背/腹分别只去 25/23 个原生前景像素，保留深色叉线以及两侧真实叉尖；侧图不去色。条件 RGB、alpha 和浅色边界见私有输出 `isolated-input-review.jpg`。

同页的站姿和腰尾侧剖给了另一条证据：胖尾柄从腰背和大白蝴蝶结下方连续伸出，在鞋后上翘，尾巴也允许成为第三个支点。局部标本本身从一个切面开始，不能据此确定骨盆接点、绝对比例或裙下遮挡；不要把站姿当作标本的第四机位，也不要把 Mature 的尾网格缩小来用。

~~~bash
"$Q" "$T/scripts/prepare_chibi_views.py" --isolated-tail --anatomy-sheet "$W/refs/q-anatomy-sheet.png" --out "$W/calibration/chibi-tail"
"$C" "$T/scripts/run_pixal.py" --art-source legacy-control --asset chibi-tail --condition front-left-back --mode colored1024 --gpu "$GPU"
RUN="$W/runs/pixal-chibi-tail"
RAW=$("$Q" -c 'import json,sys; from pathlib import Path; d=Path(sys.argv[1]); j=json.loads((d/"colored1024-result.json").read_text()); assert j["status"]["status_str"]=="success"; o=j["outputs"]["372"]["3d"][0]; print(d/o["subfolder"]/o["filename"])' "$RUN")
"$Q" "$T/scripts/review_tail.py" --mesh "$RAW" --source "$W/calibration/chibi-tail" --out "$RUN/analysis" --registered-source-frame --extra-return-views
"$Q" "$T/scripts/measure_tail_sections.py" --mesh "$RAW" --source "$W/calibration/chibi-tail" --out "$RUN/analysis"
"$Q" "$T/scripts/audit_tail_edges.py" "$RAW" "$RUN/analysis/edge-incidence.json"
~~~

这次只生成一次，转动实际网格，用一套刚性配准审了 12 个相机的贴色和素模。顶部到叉尖的尺度取自背面，8% 柄部的中线由背、侧共同定位，其他角度不再贴图调位置。[同份实测记录](../../../../tools/art-pipeline/direct3d/evidence/chibi-direct3d.json) 的 `isolated_chibi_tail` 与全身试验分开。

| 位置 | 原设能说明什么 | 独立网格实测 |
|---|---|---|
| 粗柄 | 从局部根往下 20%，背宽/侧深为 0.492/0.588H；46% 时收至 0.336/0.405H | 分别为 0.486/0.576H 和 0.350/0.434H。两轴轮廓接近，但实际横截面仍偏方、多层。 |
| 两片尾叶 | 背面有两个单独的尖，中央凹口 0.167H；侧视只给两叶叠到一起的外轮廓 | 凹口 0.158H。84% 处整层前后最大跨度 0.515H，但横向位置 10%、25%、75%、90% 对应的各局部最外表面间距只有 0.032、0.029、0.027、0.037H；中央射线未打到表面。斜下方能看到弯薄板和锐接缝。 |
| 封闭性和颜色 | 整个外表面应连续；深蓝背面、浅紫白腹面必须一眼能分 | −70° 底视实际 alpha 中有一个 2,764 像素的贯通留白。原始索引网格有 80,313 条边界边和 73,562 条超二度边。尾柄背/腹显示亮度差只有 0.019，原画像素为 0.405。 |

**保留粗柄和双叉的外轮廓作参考，不保留原壳做绑定。** 整体宽和深不等于单片叶厚度，也不等于软弹。若做 CPU 闭壳，只复用截面布线的方法：Q 自己的柄宽深、侧弯、叉尖和色块可以约束；多层原壳或重叠的侧视图不能分配左右叶片的前后缘、肉厚和圆角。最有用的一张补图是同一中立标本的后斜下视，两片叶的前后缘和凹口均可见；或者直接标 80–90% 高度左右各自的截面。在厚度未知时不盲目充气，不再用同一设置抽样。

### Chibi 只重建可判定的粗尾柄

这次只取独立标本从近端往下 **8%–56%** 的单柄；两端是为截面和受力测试封的人工切口。56% 附近背宽已从最大值收窄，再往下开始向两片尾叶张开。保留整件标本的高度为 `H`，不把截下的一段重新放大成一整条尾巴。

背、腹两幅独立手绘对同一宽度有小幅出入，取两者之间的值；侧图定弯向和背腹深度。从每个水平位置建立一个椭圆环，沿真实侧弯放样，以约四分之一原生像素的平滑容差控制几何，而不是只抹平渲染法线。截面椭圆是原型的选择，原图并没有规定每个角度的半径。主体背蓝、腹浅和过渡位置取自原画；反侧沿用唯一侧图的配色关系。直接投影的对照把高光印了两遍、素模在腰部出现横纹，这两点不沿用。中段沿网格纵向线的相邻转角 P95 从 8.91° 降到 6.27°，是形体本身变平顺。复现该对照时，在同一建模命令增加 `--projected-control`，输出改用独立的私有目录。

~~~bash
RUN="$W/runs/pixal-chibi-tail"
S="$RUN/shaft-guided"
"$Q" "$T/scripts/build_chibi_shaft.py" --views "$W/calibration/chibi-tail" --out "$S"
"$BLENDER_EXE" -b --factory-startup -t 2 --python-exit-code 9 --python "$T/scripts/blender_chibi_shaft.py" -- "$S"
"$Q" "$T/scripts/review_tail.py" --mesh "$S/chibi-shaft.glb" --source "$W/calibration/chibi-tail" --out "$S/render" --registered-source-frame --shaft-span .08 .56 --raw-review "$RUN/analysis"
for p in sway_left sway_right lift; do
  "$Q" "$T/scripts/review_tail.py" --mesh "$S/shaft-$p.glb" --frame-mesh "$S/chibi-shaft.glb" --source "$W/calibration/chibi-tail" --out "$S/$p" --registered-source-frame --shaft-span .08 .56
done
~~~

`$BLENDER_EXE` 是已装的 Blender 可执行文件；这里实际用 5.3.1，仅 CPU。`registered-shaft-comparison.jpg` 同尺度排原图、旧生成网格、候选色块和素模。在 20% 位置，候选的水平宽/深为 0.486/0.585H；沿弯曲柄部中心线作法截，厚度为 0.481H，原画侧面同方向为 0.481H。32% 法截为 0.433H，原画 0.433H；46% 法截碰到人为端盖，不用它推断下面的厚度。色块确实分出了背和肚：背腹中值亮度差为 0.407，原图 0.404，原生成壳 0.018。侧面仍比原图亮约 0.029；当前是色块，不是带反光的最终材质。

3,138 个顶点、6,272 个三角面的截段闭合，边界边、超二度边和反向共边均为 0。Blender 三骨夹具固定根圈，左右摆和抬起各累计 12°，三姿均无非邻面自交或相对翻面；末端中心移动 0.053/0.053/0.063H，各环截面积至少保留 99.81%。这是局部随动，不验证完整尾叶、骨盆连接或动态软弹。[原始对照、截面、材质与姿态结果](../../../../tools/art-pipeline/direct3d/evidence/chibi-direct3d.json) 在 `bounded_chibi_shaft` 项。

**左右尾叶仍需补哪张图？** 4K 结构页下中的确画出了腹面边缘，但此时尾巴抬起、远侧叶被近叶遮住；站姿五视、母版和尾部摆放图也没有中立标本的同姿斜下视。带中央椎体的横截面画在柄部，不是两片叶各自的截面。84% 站位的单侧轮廓合计约 0.47H，这只能给同方向单片投影深度的上界：窄叶完全被宽叶遮住或两叶深度相近，都能画出同一轮廓。下一步只需同姿**后斜下方**的一张草图，左右尖、中央叉和每片叶的两侧边缘能分开；或者在 80%–90% 位置标两片各自的截面。仅靠 12 月的原设时，保留这段柄，不把缺的叶厚当作已知。

### 旧 Q 验收件能给两片尾叶什么约束？

11 月 24 日用户接受过的 Round Tail C2（归档名 `Aqua_Q版.blend`）比两叶重叠的侧画多提供了一件东西：可以直接从封闭实体切出**每一片叶子**的厚度。它是旧造型偏好的证据，不是 12 月新立绘的隐藏视角。

**先把身高和尾展分开。** 完整站姿在同一侧面、后斜、斜下正交相机下按可见身高归一；旧件用原文件中立姿势，12 月用已去接触阴影的整身网格。旧场景的五个完全透明的材质不参与灰模身高，镂空仍沿用原着色器的 alpha。同一 512 px 侧/后斜图，旧件原材质及中性材质的可见高度都是 441/442 px，12 月为 440/440 px。旧件的柄从蝴蝶结下伸出、垂向脚后，近叶和鞋在后斜下仍各自可辨；生成整身的尾腹、鞋和裙下挤在一起，不从这个融合体硬切左右叶。两个姿势没有重定向为同一副骨架。

再单独看尾：每件用自己的两侧叶梢设横轴、叶根中点到梢中点设局部方向、已知背侧定朝上，按**全尾横展宽 `W`** 拍同一套侧、尖端斜上和尖端斜下近景；不把无身高的独立尾放进站姿比较。旧件实测 `W/H身 = 0.4651`。两片分别从真实叶骨起点量到该侧网格外梢，在自身根梢弦的 25%、50%、75% 作垂直剖面。表内是闭环截面**中弦上的两实表面间距 ÷ 全尾横展宽**，不是叶长的百分比，也不是生物量测。

| 局部叶根→梢站位 | 旧 Q +X 叶 | 旧 Q −X 叶 | 12 月独立 Q 标本 |
|---|---:|---:|---|
| 25% | 19.10% | 19.10% | 两侧均无可认定闭环 |
| 50% | 16.08% | 16.09% | 同上 |
| 75% | 11.01% | 11.02% | 同上 |

旧件六个截面在截面弦宽的 1/4、1/2、3/4 三处都命中两个相对表面；素模斜上两片有各自鼓起的肩部和逐渐收薄的尖，斜下也读得出体积。12 月标本没有骨骼，叶根只能取尾柄 56% 附近两侧外缘为定位代理；六个断面均出现断口或分枝，没有可与旧实心叶对照的外环。后斜可见前后错层的薄片和硬折。**缺测不是厚度为零**，也不任意给表面补边再量值。旧件在程序材质和新件在原始顶点色下分别审图；不跨两种着色方式比较亮度或声称配色已验收。

CPU 复现：`$T` 是本仓 `tools/art-pipeline/direct3d`，`$Q` 是已有 QA Python，`$PRIOR_BLEND` 指向获准使用的旧 Q 本地源件，`$BODY` 和 `$RAW` 分别是本节之前已生成的去阴影整身、独立标本 GLB。不同机器只需在各自有原件的一端执行对应命令，最后在私有审图区汇集 PNG 和截面记录。

~~~bash
N="$W/reviews/chibi-prior/old"; D="$W/reviews/chibi-prior/dec"; S="$T/scripts"
"$BLENDER_EXE" -Y --factory-startup -b -t 4 "$PRIOR_BLEND" --python-exit-code 9 --python "$S/export_chibi_prior.py" -- --out "$N"
"$Q" "$S/measure_chibi_leaf_prior.py" --mesh "$N/old-tail-attribute.glb" --prior-frame "$N/prior-frame.json" --out "$N/sections"
"$BLENDER_EXE" -Y --factory-startup -b -t 4 "$PRIOR_BLEND" --python-exit-code 9 --python "$S/export_chibi_prior.py" -- --out "$N" --render --local-sections "$N/sections/leaf-sections.json"
"$Q" "$S/review_chibi_prior.py" --mesh "$N/old-tail-attribute.glb" --sections "$N/sections/leaf-sections.json" --out "$N/leaf"
"$Q" "$S/review_chibi_prior.py" --mesh "$BODY" --out "$D/body" --pigment
"$Q" "$S/measure_chibi_leaf_prior.py" --mesh "$RAW" --out "$D"
"$Q" "$S/review_chibi_prior.py" --mesh "$RAW" --sections "$D/leaf-sections.json" --out "$D/leaf" --pigment
"$Q" "$S/review_chibi_prior.py" --pair "$N" "$D" --out "$W/reviews/chibi-prior"
~~~

`body-pair.png` 与 `leaf-pair.png` 是两张分尺度审图板；各 `independent-sections.png` 是左右各三次真实切面。[脱敏数值与相机记录](../../../../tools/art-pipeline/direct3d/evidence/chibi-direct3d.json) 见 `accepted_chibi_c2_prior`。这份旧件给出了可检验的“根部圆鼓、到尖逐渐收薄”先验。下面用新 Q 自己的平面轮廓验证，不缝入旧网格，不把旧厚度当作新设硬尺寸。

### Chibi 双叶反事实：尾尖有肉，中立侧面仍然不够饱满

这轮只问一件事：不借旧网格，能否按 12 月背、腹的分叉轮廓和 11 月 Q 的渐薄肉厚，做出新立绘那条侧面饱满、叶梢向前卷的尾巴？**这一件不保留。** 独立标本以根到尖的高度为 `H`，双叶自己的全横展宽为 `W`。只建 56% 以下的两叶与它们中间的连接，不移动上一轮已经闭合的尾柄。

原画背面和腹面在相同固定尺度下量到的尾展分别为 1.056H、0.916H，中央叉的高度为 0.820H、0.841H。没有逐视拉伸，取两幅有符号轮廓的中间形状；在有遮挡的深度方向只押一个假设：中央连接靠向背侧包络，两边往前卷。旧件只提供六个厚度数值。这得到一件新做的 11,442 顶点、22,880 三角面的闭壳，展宽 0.986H、凹口位置 0.834H。正面还能辨出双叉，但两张原画的弯尖横向错开，取中之后两个尖都变短、变钝。

| 单侧根到梢站位 | 新 Q +X / −X 的中弦厚度（÷ W） | 剖面实际上切到了什么 |
|---|---|---|
| 25% | 不报 / 不报 | 两边各切出一个真的闭环，却都跨到对侧叶上。+X 剖面最远到 −0.482H，−X 剖面最远到 +0.491H，不是两处独立根厚。 |
| 50% | 15.91% / 15.89% | 两个独立闭环，各有成对表面。 |
| 75% | 11.71% / 11.78% | 两个独立闭环，向外收薄。 |

**真正否决它的是侧图。** 同一相机里，候选完全落在原画的远端侧影以内，但只覆盖了 69.75%；连着约 48 个原生轴向像素，至少一侧边缘偏差超过 3 个原生像素。在 95% 尾高，画中的侧向跨度为 0.289H，网格只有 0.080H。斜下素模里，圆叶挤成倾斜的窄梭形，还能看见横向起伏。四个外侧截面有肉，并没有填回侧面该有的体积。

用同一闭壳做三次 Blender 实际蒙皮：两叶各向背侧弯 12°、各向腹侧弯 12°、一边向背一边向腹，各以 7° + 5° 分配到两节骨骼。中央固定，三姿都没有非邻面自交或相对中立翻面；向腹弯时局部三角面积最低只保留 60.7%，两个 25% 剖面的跨叶问题也一直存在。侧画覆盖率只比较中立姿势。

~~~bash
S="$T/scripts"; O="$W/runs/pixal-chibi-tail/leaf-hypothesis"
"$Q" "$S/build_chibi_flukes.py" --views "$W/calibration/chibi-tail" --evidence "$T/evidence/chibi-direct3d.json" --out "$O"
"$BLENDER_EXE" -Y --factory-startup -b -t 2 --python-exit-code 9 --python "$S/blender_chibi_flukes.py" -- "$O"
for p in neutral both_dorsal both_ventral opposed; do
  g="flukes-$p"; if [ "$p" = neutral ]; then g=chibi-flukes; fi
  "$Q" "$S/measure_chibi_leaf_prior.py" --mesh "$O/$g.glb" --candidate-landmarks "$O/$p-landmarks.json" --out "$O/sections-$p"
done
"$Q" "$S/review_chibi_flukes.py" --views "$W/calibration/chibi-tail" --out "$O"
~~~

原画、几何和轮廓差在 `flukes-matched.png`，同机位有限姿态在 `flukes-angle-poses.png`；[脱敏记录](../../../../tools/art-pipeline/direct3d/evidence/chibi-direct3d.json) 见 `bounded_chibi_flukes`。**保留原尾柄，停止凭这三张图调双叶深度。** 最少再要一张同一中立标本从后斜下方看去的局部草图，让两叶的前后缘、两个尖和中央凹口能分开读。如果不画透视，分别标出近根处与 80%–90% 尾高两片叶的轮廓截面及前后相对位置也行。

### 进入眼向互动前：旧绑定与新几何分开检查

旧运行资产 `r18_flow` 的 Mature 眼骨对所查脸部材质 9,082 个顶点没有权重；旧 Chibi 的 Iris/Highlight 各有 290 个权重为 1 的顶点。那是既有绑定的差别，不是这里两个新生成网格的评估。修 Mature 时采用独立眼球、虹膜蒙皮，或提供能实际定向等效通道；锁住头和相机，让眼睛按左右/中间目标看，在同姿态图中对照瞳孔相对于眼眶的真实像素位移。不要用摇头代替眼动；骨骼名或非零权重也不代替画面验收。旧 Mature 已有[同姿 WebGL 眼向实测与绑定重放](../../../../evaluations/results/figure-review.md#mature-独立眼动复验)：640×768 的窗沿对照，候选按 RGBA 变化口径为眼内 147 像素、眼外 0；日用模型未替换。

无 GPU 的维护检查：`"$Q" "$T/tests/test_workflow.py" -v`。它覆盖工作流、私有输入和输出、匹配的 Chibi 单/三视图输入与种子、两个尾部重放模式、前后深度遮挡与同一位置的分层光线命中。美术与端侧效果以实际候选和设备为准。
