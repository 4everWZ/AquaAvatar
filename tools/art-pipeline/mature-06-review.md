# Mature 06 机位与尾部检查

[制作脚本](blender/mature_06.py)在独立后台进程中打开本机母版，沿用 [05](mature-detail-05.md) 的角色细节，将[新尾巴](blender/mature_fluke_06.py)绑定到重新定位的七节尾骨与左右尾叶。尾根上段直接受骨盆控制。[后腰处理](blender/mature_waist_06.py)补齐腰带和内衬，调整后裙开口、蝴蝶结与飘带。正交图使用尾柄居中的站姿。回望动作第 1 帧已经摆尾，不能当作站姿参考。

## 本机复现

在仓库根目录使用 Blender 5.3。输入为 `.local/source-assets/blender/Aqua_成熟版.blend`，比例与摆位参照[06 双形态对照](tail-06.md)。命令会重写 `.local/reviews/tail-06/mature/` 中各自的同名输出。去掉 `--gpu` 可用 CPU。

```powershell
$review = @('-b', '--factory-startup', '--disable-autoexec', '-t', '3', '--python-exit-code', '1', '-P', 'tools/art-pipeline/blender/mature_06.py', '--')
blender @review --check
blender @review --views front angle side back-angle rear --width 1176 --samples 32 --gpu
blender @review --waist --width 1152 --samples 36 --gpu
blender @review --sweep --width 704 --samples 14 --gpu
blender @review --views front side rear --tail-only --frame 39 --gpu
blender @review --motion --save --gpu
```

- 站姿图按机位命名，依次为 0°、45°、90°、135° 和 180°。`--sweep` 输出 `sweep/000.png` 到 `180.png`，间隔 5°。同一轮保持正交比例与中心固定，按可见网格的包围半径留边。重点看尾柄接入尾叶的斜侧轮廓，以及远侧尾叶被腿挡住的过程。
- `--waist` 输出后腰穿着状态的侧面、后斜侧和背面，文件名为 `root-side.png`、`root-angle.png` 和 `root-rear.png`。
- 两类全身正交图都可加 `--frame 1…75` 查看指定动作姿态，输出到 `turn-帧号/`。加 `--tail-only` 后，仅渲染尾部并写入下一级 `geometry/`。
- `--motion` 使用 05 的 32° 固定透视镜头与接触影，默认 704 × 1056、24 采样、30 fps，输出 `motion/01.png` 到 `75.png`。`--save` 将带相机和逐帧关键帧的工程另存为 `mature.blend`。打开时停在第 0 帧居中站姿，播放和动画渲染范围仍是第 1–75 帧。两项可分开执行。另存工程不修改母版。

## 如何看检查结果

`check.json` 的样本 0 是站姿，1–75 是与渲染共用求解和关键帧的回望动作。尺寸以毫米为单位。BVH 检查不共顶点的面自交，以及尾部与身体网格、鞋扣、两侧裙片、内外衬、腰带、腰结与四片结带的相交。另测后裙内衬与身体。第 4 站之前的接缝相交单列为 `root_contacts`。每个姿态都要求尾根同时接到躯干上衣和髋腿两片网格，单列 `body_seams`。仅容许身体内部和 990 毫米以上的裙腰接缝重叠。第 4 站及以后相交、自交、穿地或上述连接失效均报错。

逐帧对照站姿三角面的方向，并比较截面背腹轴与左右轴。任一方向点积非正即报错。`minimum_leaf_dot` 专看静止高度低于 145 mm、法线竖直分量绝对值超过 0.55 的三角面。该区竖直分量变号记为 `z_sign_change` 并报错，需核对实际视图。`minimum_surface_dot` 覆盖其余边缘在内的整个尾面。检查不推断完全包含、实际受力或画面遮挡，仍需对照多视图确认分叉正反、接缝与表面过渡。

本轮 06 站姿展宽 610.8 mm。回望时投影到世界 X 轴的宽度为 603.028–612.133 mm，最低点距地约 0.30 mm。50,878 个尾面三角中法线点积最低 0.809，9,855 个叶面三角中最低 0.839，截面轴最低 0.878。未测到叶面竖直分量变号、自交或第 4 站以后的碰撞。腰后原模型在上衣与髋腿之间缺少连续表面。现在由尾根网格补齐，收进衣内的部分与身体和裙腰有交叠，未焊成同一张人体网格。身体相交最远到第 1⅚ 站，裙腰只到第 ⅔ 站。站姿两尖离地约 17.3 毫米，内侧弧边最低约 0.97 毫米。

复开另存工程后，逐帧复核尾展、最低点和尾柄向后延伸的方向。另在第 0 帧将骨盆向上平移 10 毫米，尾根首段、腰带和内衬均随动 10 毫米，随后恢复原姿势。此项测试只检查跟随关系。
