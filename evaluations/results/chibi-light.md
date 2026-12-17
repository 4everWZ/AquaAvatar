# Chibi 材质与柔光对照

2026-12-17，Windows，Blender 5.3.0，Cycles。使用本机现有 Chibi 母版，对照两张原始设定。三组沿用同一套骨骼动作、相机和透明背景，按原片段帧率导出。仅生成评审稿，未保存修改后的模型或替换桌宠运行包。

## 在本机查看

打开 `.local/reviews/chibi-light/index.html`，可在各段选择连播或帧号，查看三张原图和独立光照通道。`desktop.png` 上下两排分别是浅色背景正面和深色背景捧书。`idle-detail.png`、`read-detail.png` 以原像素比例裁去空白。

| 组别 | 制作差异 | 观察 |
|---|---|---|
| 01 现版材质 | 在当前 Blender 母版重新渲染 | 发顶有大块浅灰反光，捧书时书脊和袖口之间的阴影较弱。 |
| 02 插画分色 | 保留原纹理，用静止姿势顶点绘制渐变、暖色脸颊和断续高光，按材质调整亮部与阴色 | 发梢与深色衣料分得更开，尾叶亮斑跟着叶面。 |
| 03 分色加独立柔光 | 同次采样输出 02 和中性漫反射直接光。单独柔化光照后合成，限制浅色增益，描边壳不挡光 | 书下的投影、袖口、裙褶和脸颊体积更清楚，背光一侧的发丝较暗。推荐优先复核这一组。 |

桌面尺寸预览对每帧使用相同的[图集外轮廓](../../tools/art-pipeline/blender/q_contour.py)与 512 像素缩样，按 320 × 420 窗口居中排版。脸部随身体直接渲染。此处未验证实际 WebP 编码、表情叠片、WebView2 播放或窗口移动。

## 检查结果

- 正面一帧、捧书前后 20 帧、屈膝 4 帧、步态 12 帧，共 37 个采样。每一组 1024 × 1024 原图的透明度与现版逐帧对照，最大差为 0。对照时发现独立发光通道缺少原始覆盖率，已在进入共用描边合成前恢复覆盖率。
- [渐变检查](../../tools/art-pipeline/blender/check_q_illustration.py)在站立、阅读、屈膝和两帧步态追踪同一发束的 8,475 个顶点。按世界高度计算的渐变系数最大变化 0.265653，改用模型静止姿势高度后为 0。该结果仅验证渐变坐标。最终颜色还会随光照变化。
- [阅读接触检查](../../tools/art-pipeline/blender/check_q_reading.py)覆盖抬书、捧书、降低三段共 20 帧。指定碰撞对未相交，掌心到书面的最近距离为 1.084–1.634 mm，鞋和尾叶最大地面误差 0.049 mm。
- 回读动画 PNG，`book.png` 为 20 帧、2.3 秒，`walk.png` 为 12 帧、1 秒，`sit_in.png` 为 4 帧、0.4 秒。逐帧检查手书、发梢、袖口、裙边和鞋尾。屈膝末帧仍像半站，尾叶被鞋遮挡，坐姿及承托尚待单独复核。阅读末帧书始终在两手间，仍需另做合书、放书、脱手及承托。

## 复验

在仓库根目录用已安装的 Blender 执行。每次指定一个新的评审目录名，已有目录会被拒绝。加 `--probe` 只看三张关键姿势。

```powershell
blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P tools/art-pipeline/blender/compare_q_light.py -- --name chibi-light
blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P tools/art-pipeline/blender/check_q_illustration.py
blender -b --factory-startup --disable-autoexec --python-exit-code 1 -P tools/art-pipeline/blender/check_q_reading.py
```
