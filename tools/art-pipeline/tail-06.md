# 07 双形态鲸尾、落点与拖行

本机打开 `.local/reviews/tail-07/index.html`，右上角「推一下尾鳍」打开同目录的 `play.html`。保留 `06` 脚本名和参考目录，输出单独放在 `tail-07`。对照上一轮请打开 `.local/reviews/tail-06/index.html`。两套模型仍是独立试片，未改母版、桌宠或直播宿主。用户提供的五视图、摆放参考与红框截图仅在本机查看。

## 逐项看图

| 部位 | 参考与处理 | 复看方式 |
|---|---|---|
| 腰后 | 摆放图下排的骨盆连接特写。Mature 在腰结下方增加尾根厚度，Chibi 保留短厚的尾柄。 | 「尾根和腰后」比较 06 与 07 侧面，再看后斜侧与背面。检查腰结、飘带与后裙开口。 |
| 长度 | 尾柄带着体积下垂，踝后向外舒展。两片尾叶各有一段弧腹贴地，最外端轻抬。 | 「长度和落点」按包含呆毛的可见高度对齐同一角色，用鞋底线判断抬起幅度。末列可以切换前后斜侧。 |
| 分叉 | 用背视图检查展宽和缺口，用斜侧追踪浅色腹面与每片尾叶。 | 「红框复核」可转动 Mature 的 37 个正交机位，观察远侧尾叶的遮挡与缩短。 |
| 整体 | 五视图上排取立绘，下排取同一站姿的模型。动作和视角不完全重合。 | 点击「看全身」。头身比例仍按[动画规范](../../docs/pet-animation.md#双形态立绘对照)排除发饰。 |

| 模型 | 07 叶展 | 站姿外尖离地 | 实际验证范围 |
|---|---:|---:|---|
| [Mature](mature-06-review.md) | 632 mm | 36.15 mm | 站姿、75 帧回望。两叶支撑区前后跨度各约 160 mm。 |
| [Chibi](chibi-06-review.md) | 494 mm | 33.5 mm | 30 帧步行及闭环、61 帧起停侧推。两叶支撑区前后跨度各约 234 mm。 |

Mature 同一站姿下，距地 910 mm 的水平截面前后厚度由 109.16 增至 165.55 mm。尾尖在角色坐标系内沿身后方向由 698 移至 815 mm。这里对比的是水平后伸量。两套角色的比例、支撑面高度容差各异，接地检查标准见各自制作页。

## 受力与动作

回望与步行均可半速或拖帧。回望显示尾叶相对主动目标的横向偏差，步行显示向后滞后的距离，步行刻度按地面相对位移移动。两套动作共用 [GroundDrag](blender/tail_contact.py)。静态网格给出重力下的形状，两个尾叶共用一个平面质量，弹性、阻尼、静摩擦和动摩擦决定滑行。接地几何用来检查支撑，未据此估算接触压强。

[交互页](blender/tail_playground.py)在本机嵌入 Mature 尾部网格与接地权重，使用 WebGL 2，可切换四个机位、拖动任一叶、松手、改变摩擦或施加同一推力。生成时对照 Python 与浏览器求解器的 800 步轨迹。此页仅显示尾部，未模拟抬离地面、两叶独立扭转或家具碰撞。坐卧与起身仍需重新检验。

## 重建

先按两份制作说明输出工程、几何记录、五视图、腰后局部、透明动作和 Mature 旋转视图。参考文件保存在 `.local/source-assets/tail-06/`，包括 `mature.png`、`chibi.png`、`mature-placement.png`、`chibi-placement.png` 和 `shoulder.png`。页面按相对路径读取旧版对应角色的 `side.png` 和 `root-side.png`。缺少旧稿时使用有明确标注的当前视图。

```powershell
uv run --project tools/art-pipeline --locked --offline python -B tools/art-pipeline/blender/tail_playground.py
uv run --project tools/art-pipeline --locked --offline python -B tools/art-pipeline/blender/tail_review_06.py
```
