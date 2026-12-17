# 小水滴角色包示例

从仓库根目录运行以下命令。使用项目锁定的 Pillow 与 Node 24。所有图形都由[生成器](drop_demo.py)绘制，不读取角色原画，也不访问网络。

```powershell
uv run --project tools/art-pipeline --locked python -B tools/art-pipeline/drop_demo.py --out tmp/character-packs
```

成功后会看到 `156 sprite frames and masks verified`。输出目录是 `tmp/character-packs/drop-demo/`，内有 `manifest.json`、`dew.png`、`foam.png`。将 `--out` 改为桌宠读取的角色包根目录，也可直接在该目录生成。若 `drop-demo` 已存在，工具会停止。请另选根目录或保留已有包。

## 对照清单制作新角色

- **身份**　目录名与 `character.id` 相同，此处为 `drop-demo`。显示名为“小水滴”。采用 `form=q`、`profile=full`。只声明头和身体两个命中区域，没有尾部热区及敲尾动作。
- **坐标**　每格 192 × 252，宽高比与桌面窗口相同。锚点是设计画布宽度的 50%、高度的 82.9%。整格透明图的偏移为锚点坐标的负值。裁切素材时，要给偏移加上裁切框左上角的坐标。
- **移动**　漂浮角色朝右绘制，允许镜像。每轮 16 格，时长 1 秒。奇偶帧交错存入两页图集。按 `walk.frames` 的顺序播放，`gait.samples` 同序记录每帧累计移动量和基线。走完一轮，水平移动设计宽度的 29%。有着地脚的角色请按[动作规范](../../docs/pet-animation.md)另外标注实际支撑点。
- **动作**　24 个片段包括待机、对话、摸头、戳身体、悬提、阅读、吃点心和安睡等。读书后先合书，`put_book` 再把书移到身旁。示例是透明角色图，没有独立房间道具层，切到待机后书不会留在画面中。

[校验程序](drop_check.mjs)逐格调用实际精灵插件检查坐标，读取生成的 PNG 透明度，按桌宠 160 × 210 采样尺寸验证轮廓非空，并检查跨页步态。Windows 上仍需实际装包，观察左右移动、摸头、阅读、睡前动作和透明区域的点击穿透。
