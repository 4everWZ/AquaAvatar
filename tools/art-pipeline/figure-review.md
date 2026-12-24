# Aqua 双形态逐图审查

适用于独立版 Chibi 与 Mature 的造型和动作迭代。以[要求 A1–A5](../../docs/requirements.md#3-aqua-的形象和受力)、[角色立绘](../../docs/pet-animation.md#双形态立绘对照)和[美术规范](../../docs/mature-art.md)为准。每个形态有[同一套 25 项清单](blender/art_review.py)。所有观察、取舍与未验证的范围随版号保存。

## 每一版怎么做

1. **先读完整原图。** [当前资产映射](../../assets/references.json)列出作者确定的现有立绘、十页身体结构图册与下列 4K 对照图：每种形态各看完整五视、侧／后斜／正后三视、结构页，再放大局部。站姿尾根到双叶以三视为准；结构页第二排四步核衣层，抬尾腹面另列动作，不能补作中立仰视。Chibi 另有作者批准的中立低位后斜补图，用来核蓝青腹色与衣层遮挡，不作标定。旧四图及历史试稿只在对应重放中使用。把冲突写进记录。不要把旧模型、拒稿或局部变体升成新标准。
2. **等高排全身。** 同一模型、同一站姿、同一焦距输出正面、前斜侧、正侧、后斜侧、背面。另出俯看及三个腰后特写。当前五视把原画和模型按各自可见上下缘等高排布，保留呆毛、鞋跟和叶尖；这只是轮廓对照。再按真实鞋底、头顶、下颌及外裙缘单独量头身和裙长。手绘和模型的姿势不同，头身与截面尺寸必须回到 Blender 量。若头发、相机或原设变化，先重标[对齐点](blender/figure_lineup.py)。
3. **逐项看局部。** 打开审查页，按顺序看头脸、头发、衣饰、手脚、腰后、尾部和材质。局部图供辨认形状，用全图看比例。每项写明在哪一视角看到什么、与哪处参照有何差异、具体改动或保留意见。被头发、手或衣服挡住时换机位或临时隐藏遮挡层补看，再恢复穿着姿态。缺少证据填待补证。
4. **单查尾部。** 从骨盆到腰结、尾柄体量与收颈、背腹分界、叶肩、中央缺口、两片尾叶、接地弧与外尖逐段追踪。对照 45°、90°、135°、180° 同尺度图，再看斜后俯角及动作镜头。正侧遮挡可能合理，换角确认其成因。不要为露出远侧叶给站姿尾根、尾柄或分叉加固定偏转。翻面、拧结、额外叶片错觉或贴地段整块截平都应返修。附碰撞和接地数据，单列视觉结论。
5. **复核动作和实际显示。** 静态过关后再补动作。原尺寸、桌面实际缩放、明暗背景、正常速度与逐帧分别看。检查头发、金线、鞋、手与道具、接触影、承重与尾鳍滞后，标记问题帧和相邻帧，检查回环。只抽看少量帧或仅做了网格检查，动作项仍待补证。
6. **独立复核并回写。** 由另一名子代理对照原设和整组图复核。先纠正误判，再回到具体模型部位返工。下一版重新出图和填写，不能继承通过状态。审查未通过的图与审查页留在本机。用户主动要求看返工稿时再展示，并标清失败机位。

### 围裙的整段留出

从仓库根运行 `node tools/art-pipeline/direct3d/scripts/capture_garment_sequence.mjs . <私有审查目录内不存在的输出子目录> <Q模型.glb> --scenario=holdout-read-turn`，保存完整的打断入坐、反向走、持书和起身动作。输出包含分开记录的坐具和书本实际绘制三角面、骨架矩阵、角色移动轨迹及动作时刻。落盘后的 `split.excludedFromTraining` 必须为真；整个序列一起保留，不能把相邻帧拆回训练。默认不传 `--scenario` 时保留 621 步的开发动作。[实测条件与衣料验收标准](../../evaluations/results/figure-review.md#把-q-围裙接入任意动作)。

## 四视体积与服装截面复验

本机装配使用每形态的四视体积工作包和原始 r18 骨架。共享体积的坐标顺序为横向、离地高度、从鞋跟向后的深度，单位为角色身高。保留盆骨侧原尾根，移植实测下尾，比较多组连接长度，先排除新增静态穿插再比较过渡处曲率。不要直接把体积上盖当骨盆挂点。按渲染器相同的蒙皮矩阵与四通道权重在 CPU 复算原始网格，衣料、孔下留布和真实坐垫须分别验收；两张独立 90° 废稿不参与任何环节。

从仓库根目录运行，`$blender` 指向已有 Blender，`$guides` 指向带两份 `*-caudal-volume.obj`、`*-fit.json` 的四视导引目录。

```powershell
$s = 'tools/art-pipeline/direct3d/scripts'
foreach ($f in 'chibi','mature') {
    $src = ".local/models/${f}_milestones/r18_flow/aqua_${f}_r18_flow.blend"
    & $blender --background --disable-autoexec $src --threads 2 --python-exit-code 1 --python "$s/blender_shared_volume.py" -- --form $f --guides $guides
    & $blender --background --factory-startup --disable-autoexec --threads 4 --python-exit-code 1 --python "$s/review_shared_volume.py" -- --form $f
}
node "$s/runtime_waist_poses.mjs"
foreach ($f in 'chibi','mature') {
    & $blender --background --factory-startup --disable-autoexec --threads 4 --python-exit-code 1 --python "$s/blender_waist_check.py" -- --form $f
}
python "$s/shared_volume_sheets.py" surface
python "$s/shared_volume_sheets.py" waist
python tools/art-pipeline/direct3d/tests/test_waist_geometry.py
```

来源 GLB、工作 GLB 与日用安装分开。接触面数比较使用不变的衣料三角 ID；记录新增和清除的面，合计相同也可能只是穿插位置移动了。隔离绘制的中立、坐姿和真实抬尾半程只测三个姿势。[本轮实测及下一步](../../evaluations/results/figure-review.md#四视共享体积与实际衣层2026-12-23)。

### 腰后装配：在同一裤孔试不同接法

先完成上面的共享体积和姿态输出。从同一闭合裤孔与包边取得截面，选接法时同时看裤料实际穿插、孔外弯折应变、裙衬与包边。完整测试会给每种形态试十组成对候选。坐垫必须按独立支撑物记录。

```powershell
foreach ($f in 'chibi','mature') {
    & $blender --background --factory-startup --disable-autoexec --threads 3 --python-exit-code 1 --python "$s/fit_waist_socket.py" -- --form $f
}
node "$s/runtime_waist_poses.mjs" --socket
foreach ($f in 'chibi','mature') {
    & $blender --background --factory-startup --disable-autoexec --threads 4 --python-exit-code 1 --python "$s/blender_waist_check.py" -- --form $f --socket
}
python "$s/socket_kinematics.py"
python "$s/shared_volume_sheets.py" socket
```

`waist-fit/waist/` 内三行依次为站、坐和半程抬起，三列依次为全衣、仅隐藏外裙和真实剖面。对照上层同名 `waist/` 目录核查体量、间隙及夹痕；模型文件和完整结果留在本机。

### 孔外骨位与完整抬放

在完成真实裤口装配之后，试不同的孔外骨位、局部补量和保边条件。每次修改圆环或滤除法线时，既要看下尾中立形状，也要看未修改面着色法线。仅凭截面看不出暗部属于哪件衣服；加 `--layer-ids` 可输出同机位每像素第一块真实三角面的对象与材质（不采样贴图透明度）。

```powershell
foreach ($f in 'chibi','mature') {
    & $blender --background --factory-startup --disable-autoexec --threads 3 --python-exit-code 1 --python "$s/study_outer_pivot.py" -- --form $f
    & $blender --background --factory-startup --disable-autoexec --threads 3 --python-exit-code 1 --python "$s/outer_sweep.py" -- --form $f
    & $blender --background --factory-startup --disable-autoexec --threads 4 --python-exit-code 1 --python "$s/blender_waist_check.py" -- --form $f --outer --layer-ids
}
python "$s/shared_volume_sheets.py" outer
```

`outer-flex/study.json` 列出包含退回原因的逐项比较，`continuous-motion.json` 记录一整次 193 帧抬放逐帧的真实衣料相交、尾柄应变及尾叶行程；图在 `outer-flex/waist/`。固定步长记录不外推到其它极端动作。

### 后衬开口、三姿与正常速度对照

两件后衬分别裁：Chibi 在有厚度的布壳上开槽并封好新切边；Mature 沿原单层裙布的三角边裁出连续槽，不加假背面。槽形取自中立和坐姿真实相交线，留出目标 4 mm 缝量，保留两侧和孔下的原布与纹理。半抬和完整抬放作为独立检查；保留实际坐垫接触，单独数碰到尾柄的衣料。

```powershell
foreach ($f in 'chibi','mature') {
    & $blender --background --factory-startup --disable-autoexec --threads 3 --python-exit-code 1 --python "$s/tailor_rear_lining.py" -- --form $f
    & $blender --background --factory-startup --disable-autoexec --threads 3 --python-exit-code 1 --python "$s/outer_sweep.py" -- --form $f --lining
    & $blender --background --factory-startup --disable-autoexec --threads 4 --python-exit-code 1 --python "$s/blender_waist_check.py" -- --form $f --lining --layer-ids
}
python "$s/shared_volume_sheets.py" lining
$videos='.local/reviews/volume-graft/motion-review'
New-Item -Type Directory -Force $videos | Out-Null
node "$s/render_motion_review.mjs" . "$videos/lining-final" 139 lining-fit
```

视频渲染需要本机的 Chrome/Edge 和 FFmpeg（也可以指定 `CHROME`、`FFMPEG`、`FFPROBE`）。从同一运动控制器逐帧绘制两套真实 GLB，60 Hz 更新、30 fps 采样；每一帧保留整个人物，并记录两叶间中心的行程。左为原腰部绑定，右为孔外起弯且重裁的后衬。只关注开口本身时，用 `lining-fit/waist/` 与 `outer-flex/waist/` 比对相同衣层与机位。录像输出目录须为空缺，已有录像保持原位。

### 把已选绘图的双叶亮丝转到真实蒙皮

从仓库根目录运行 Blender 5.3。将 `$reference` 指向 ImageGen 已选 `output/imagegen/aqua-assets/mature/new-back.png`；两款各用自己的 `lining-fit/Aqua.glb`。命令只生成本地隔离的 `water-silk` 评审件。

```powershell
foreach ($form in 'chibi','mature') {
    blender -b --factory-startup --disable-autoexec --python-exit-code 1 --python tools/art-pipeline/direct3d/scripts/bake_caudal_pigment.py -- --form $form --silk-reference $reference
    blender -b --factory-startup --disable-autoexec --python-exit-code 1 --python tools/art-pipeline/direct3d/scripts/outer_sweep.py -- --form $form --water-silk
}
```

单个 GLB 内含原关节与权重、两个叶面各自的原画映射和标准 1024² 漫反射图。用着衣同机位看站、坐、转身与日常动作，分别对比上下表面、分叉和末端亮点；固定机位关闭单一材质描边，可辨别反壳黑线与真实穿插。

### 常规版尾叶梢部修形

从固定 r18 的 `mature.glb` 重建已评过的双叶外缘；输入皮肤、权重、UV 和材质不变。把 `$source` 指向含该原件的目录，`$empty` 指向新建或空的本地输出目录，`$blender` 指向 Blender 5.3。脚本分别保住叶肉厚度、内凹分叉和原腰腹轮廓；在最终导出前局部分开翼梢上下表面的两对相交三角形。命令核对具体原件和重建产物，不替换当前应用模型。

```powershell
& tools/art-pipeline/direct3d/scripts/rebuild_mature_fluke.ps1 -SourceModels $source -Output $empty -Blender $blender
```

在 90° 侧面观察锐缘、135° 后斜观察翼梢与后缘、180° 正后核中央缺口，并与已选原画对比。两份被退回的 90° 画稿不作目标。几何复验及实际动作覆盖写在[造型评审](../../evaluations/results/figure-review.md)。

### 脚尖、膝盖与厚尾的默认动作

分别用两形态的真正日用骨架和穿鞋、着衣网格，正面、斜前和后面看安静站立、坐下、起身、换向、刹步。用当前骨盆朝向校准镜头；正面看不到的膝盖用关节/遮挡物移除诊断另标。量髋到踝连线上的有符号膝偏移、实际鞋面后跟指向鞋尖的角和着地滑动，保留左右差。外旋鞋子不应掩盖仍在内扣的膝。观察者隐藏前后身份，先记正常播放偏好、具体时刻与无法判定项再揭盲。

静息另留至少 30–60 秒，不因模型心情一直是高兴便反复摆尾。两叶外端各从正后、后斜按本形态原画复核圆钝收体；安静、受触、步态与承重分开录，叶身运动幅度和材料局部变形各自判断。

## 命令和产物

已换过网格或贴图的私有候选，检查是否还带着旧二进制块：运行 `python tools/art-pipeline/direct3d/scripts/compact_review_glb.py 源.glb 新位置.glb`。工具仅重排仍有引用的缓冲和索引；重叠区、对齐、蒙皮、形态和图像字节保留。它接受单一内置二进制和已知的核心字段，有外部资源或未识别扩展时停止。原文件没有可清理的数据时不产生新文件。用 `node tools/art-pipeline/direct3d/scripts/compare_compact_glb.mjs . 源.glb 新位置.glb chibi`（或 `mature`）复核正式加载器和动作，两款仍作为私有工程候选。

本次 Q 已选配色从 46,374,872 缩至 29,856,120 字节，常规有机尾从 22,977,796 缩至 13,952,072 字节；原 r18 Q 无需重写。两款的全身待机、坐姿、阅读各在四个方向做 640×520 WebView2 软件渲染，24 对原始 RGBA 均逐像素一致。按单模型普通 ZIP 分别节省 9,417,260 和 4,715,848 字节。这个结果针对文件和传输体积；日用包保持原样。图和重放命令随现有私有 `chibi/opposed-paint/preview-color-transfer.zip/lossless-working-export/` 保存。

在仓库根目录使用项目固定的 pnpm 和 uv 锁。用新的两位版号替换下方的 NN，保留已有审查结果。先按[工作流](../../.agents/skills/aqua-modeling-harness/references/image-to-rigged-aqua.md#当前原画与下一次有判别力的生成)准备两组 `current-<form>` 真实面板，再备好已有候选的五个全身机位。记录明确绑定原画组；旧记录只能对照。初始化只创建缺少的记录。

```powershell
pnpm run art:review NN --init
pnpm run art:review NN
pnpm run art:review NN --accept
```

- 图片放在 `.local/reviews/tail-NN/{mature,chibi}/`。基础文件为 `front.png`、`angle.png`、`side.png`、`back-angle.png`、`rear.png`、`hero.png`、`root-side.png`、`root-angle.png`、`root-rear.png`。现有动作序列取 Mature 回望 `motion/01…75.png` 和 Chibi 步行 `motion/00…29.png`。更换动作时同步调整[证据映射和抽帧](blender/figure_review.py)。
- 本机打开 `.local/reviews/tail-NN/audit/index.html`，切换形态或点清单定位条目。可打开完整原图与机位图。五视图、尾部四机位图、局部和动作帧只在本机使用，审查页含本机素材链接，不提交。
- 填写 `evaluations/results/figure-NN/{mature,chibi}.json` 后重跑生成命令。各项的 `decision` 为 `pass`、`revise` 或 `unseen`，分别表示符合、返工或待补证。用 `observation` 记录可见证据，`action` 记录处理。只提交脱敏文字。修改图片后重做受影响项及其关联项。
- 普通生成仅供内部对照。正式检查 `--accept` 会对两形态查缺项、版号、返工、待补证、缺图、动作序列、初始化占位文字和晚于记录的证据文件，有问题返回非零。修改时间只用于提醒过期，复制文件也可能触发。程序不能判断“画得像不像”，也不能证明有人逐帧看完。最终结论须有真实观察、独立复核和用户反馈支持。

每版结论与对应清单存入[造型复核记录](../../evaluations/results/figure-review.md)。
### 实时软体与衣料对照片

从同一真实模型与同一物理输入录取 60 Hz 全程：安静站定、低幅抬尾、释放着地、局部触碰、转步、刹停、落座。三个固定镜头分别覆盖全身日用尺寸、正侧面腰至地面、后三分之四裙摆和双叶。参考片取可复现的提交；候选用同一原仓库的实验分支。局部放慢后仍保留每秒 30 个不同的物理样本。不移动镜头来放大一边的变化。

```powershell
node tools/art-pipeline/direct3d/scripts/render_daily_motion_review.mjs . .local/reviews/volume-graft/motion-review/control-chibi --soft-review=chibi --source=<对照提交>
node tools/art-pipeline/direct3d/scripts/render_daily_motion_review.mjs . .local/reviews/volume-graft/motion-review/candidate-chibi --soft-review=chibi --asset=<私有候选目录>
python tools/art-pipeline/direct3d/scripts/compare_material_motion.py <对照目录> <候选目录> <盲审视频.mp4> --control-on right
```

Mature 独立重复。本地随机决定对照在左或右，完整视频交独立审查者，判定前不揭晓。记录侧别、时刻、视角和一条可见差异：尾柄延迟、单片尾叶弓度、裙撑和自由边停止时的相对运动。若只能从数值或像素差辨别，视觉项仍待修。对硬件和帧率另记设备与工况。
