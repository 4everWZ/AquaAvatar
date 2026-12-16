# 成女 Live2D 连续转头实测

2026-12-16 · AquaFlow · 第七次出件

## 画稿与绑定

四张正式设定按形态分组。成女参考两张成女设定，用既有 Nano Banana 3 三联画和透明拆件，未追加生成。七视角原画用来校对轮廓。新版以正面原画为纹理来源，侧转全程使用同一套脸、衣装和头发网格。远侧耳鳍分前后两层，随角度移入头发后方。左右眼分设眼白、虹膜和闭眼睫毛。眼白和虹膜同步压缩，最后一段过渡到闭眼线。歪头使用以颈部为轴的旋转变形器，肩颈和后发单独绑定。

- 640 × 720 画布，16 个 ArtMesh，1,964 个三角形，578 组网格关键形，一张 4096 图集。11 个参数中，动作曲线占 8 个。刘海、后发和呆毛由独立的 physics3 摆锤驱动。
- 制作时按每批顶点变形后的包围盒换算下一批位移。导出前检查所有网格关键形的三角形朝向，避免偏转和发束惯性叠加时局部反折。
- [PSD2Live 3.14.0](https://github.com/tsunehimatoi/psd2live/releases/tag/v3.14.0) 重开 psd2live 工程，导出后回读 CMO3，检查正面、左右极值与歪头。未用官方 Cubism Editor 重开。本机授权 SDK 独立存放，未放入运行包。

## 出件流程

1. 浏览器中用 `mature-parts.mjs` 的 `paintParts(resolve)` 读取本机母版 `views-01/01.png` 和 `layers-01/01…06.png`。按每层 `image.path` 保存 `rgba` 的 Base64 解码结果，删除该字段，设 `name=id`、`tags=["object"]`。画布与图层写入 `AquaFlow.json`，格式为 `psd2live-layout`、版本 1、名称 AquaFlow。已配准文件保留在本机版本目录。
2. Windows 仓库根目录用以下命令在新目录重建。三个环境变量分别指向本机 PSD2Live headless 工具目录、上述 Layout 文件、新的出件目录。已从 Layout 完整重跑。工具使用独立临时工作区，退出时释放。

```powershell
uv run --project tools/art-pipeline --locked python tools/art-pipeline/author_cubism.py $env:PSD_TOOL $env:AQUA_LAYOUT $env:AQUA_PASS
node tools/art-pipeline/package-flow.mjs $env:AQUA_PASS
```

3. 使用 `runtime/AquaFlow.model3.json` 加载运行包。实播调用 `Watch` 第 0 条，关闭播放器附加的自动头部摆动。检视台以同一控制器实时驱动，使用相同的 physics3 文件。[启动方式](../../apps/viewer/README.md)

## 实测范围

Chrome、PixiJS 7.4.3 与 Cubism Core 5.1.0。动作每秒采样 60 次，录制为 960 × 1080、30 fps、390 帧。下列数值来自模型与模拟时钟，不计设备输入延迟。

| 项目 | 结果 |
| --- | --- |
| 连续性 | AngleX 和 BodyAngleX 同步从 −30 到 +30，每步 0.25，其余参数取默认值。241 个姿态最大相邻顶点位移为 1.0251 画布像素以内，未发现三角形反向。最大单步透明度变化 0.0171 以内。 |
| 追视 | 开头两次短扫只有眼动。持续左看段，眼球、头、肩各自参数绝对值首次超过 0.15 的采样序号依次为 91、102、113，零起算。 |
| 惯性 | 右看 2 秒后立即换成左看。在 60 Hz 下呆毛、刘海、后发分别在反向后第 34、38、39 个采样达到正峰，随后回落至侧倾平衡位置。 |
| 神态 | 约 10 秒时向画面左侧歪头，视线回看，张口笑后眨眼。另检视开度 1、0.6、0.25、0。 |
| 交互 | 实走本机 HTML 和回环服务，检查跟随、歪头笑、手调、恢复正面、演示、返回轻量版。390 px 宽度无横向溢出，减少动画时默认手调。服务拒绝读取 CMO3 和任意 SDK 路径。 |

左右极限为三分之四侧脸的近似。参数范围不代表实际视觉角度。远眼仍可见，鼻尖轮廓、耳鳍前后关系和发束动态仍需对照侧面补画。未覆盖完整侧面、全身、鲸尾及正式宿主性能。上一版整幅关键图试验保存在本地 `archive/mature-seven-views`。
