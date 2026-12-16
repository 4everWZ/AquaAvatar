# 成女 Live2D 七视图实验记录

2026-12-16 停在 AquaFlow 七视图第二次导出。美术验收未通过，保留本地工程与样片，桌宠和工坊继续使用原轻量版。

## 实际范围

- 四张正式设定按形态分组。本轮采用成女两张设定衍生的 Nano Banana 3 正面、左右浅侧、中侧和深侧胸像。每个视角分别标定 49 个头部点、45 个肩颈衣装点及可见眼、嘴、鼻和下颌。以相邻原画对应点拟合薄板样条，局部网格变形配合分层透明度过渡。
- 640 × 720、50 个 ArtMesh、1,809 组网格关键形、一张 4096 图集。眼、头、肩依次跟随。发根绕颈部旋转，向发尾逐渐减弱。物理组分别驱动刘海、后发和呆毛。
- PSD2Live 3.14.0 保存、工程重开、导出及 CMO3 回读通过。用 Chrome 与 Cubism Core 实播 13 秒，390 帧。已走本机 HTML 的跟随、歪头笑、手动调节、复位和演示。未用官方编辑器验收。
- 额外的前视图绑定保存在本地 `archive/mature-front-rig`。早期七幅整体切换保存在 `archive/mature-seven-views`。

## 已知问题

深侧面耳后编发缺失，右侧两张原画里的呆毛朝向与模型有差异。部分过渡位置的远眼、刘海、肩线仍有重影，后脑轮廓与发束衔接也未达到要求。此次只做胸像，未接入正式宿主。

在原画与静态实播对齐到每人宽 500 像素后，用 `portrait-qa.mjs` 逐行比较后脑侧第 140–303 行最外层透明度达到 128 的像素。左、右深侧面的平均绝对偏差分别从 9.71、15.08 降到 2.10、2.08 像素。这个指标不覆盖编发、遮挡及连续动作。固定其他参数，将头肩同步从 −30 扫到 +30，步长 0.25，241 个姿态未发现可见三角形反向。参数不代表视觉角度。

## 出件流程

1. 浏览器中用 `mature-parts.mjs` 的 `paintParts(resolve)` 读取本机 `views`、`mid`、`profile` 三组母版和对应透明图层。按每层 `image.path` 保存 `rgba` 的 Base64 解码结果，删除该字段，设 `name=id`、`tags=["object"]`。画布与图层写入 `AquaFlow.json`，格式为 `psd2live-layout`、版本 1、名称 AquaFlow。已配准文件保留在本机版本目录。
2. Windows 仓库根目录用以下命令在新目录重建。三个环境变量分别指向本机 PSD2Live headless 工具目录、上述 Layout 文件、新的出件目录。工具使用独立临时工作区，退出时释放。

```powershell
uv run --project tools/art-pipeline --locked python tools/art-pipeline/author_cubism.py $env:PSD_TOOL $env:AQUA_LAYOUT $env:AQUA_PASS
node tools/art-pipeline/package-flow.mjs $env:AQUA_PASS
```

3. 使用 `runtime/AquaFlow.model3.json` 加载运行包。实播调用 `Watch` 第 0 条，关闭播放器附加的自动头部摆动。检视台以同一控制器实时驱动，使用相同的 physics3 文件。[启动方式](../../apps/viewer/README.md)
