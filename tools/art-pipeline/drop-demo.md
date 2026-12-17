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

## 用现有原始帧制作另一个角色

如果已有逐帧透明图和 `raw_manifest.json`，可直接使用[通用打包器](pack_atlas.py)。上面的水滴生成器会直接生成成品图集，无需再次打包。

在原始清单顶层加入 `"character": {"id":"mint-drop","displayName":"薄荷水滴"}`。选择 `form=q`，准备阅读、收书、起身、走动、坐床沿、入被、安睡、坐下与吃点心所需的片段。[桌宠契约](../../packages/contracts/desktop-pack.mjs)从[共用分镜](../../packages/contracts/bedtime.json)读取必需片段。没有尾巴的角色可同时省略 `hitZones.tail` 和 `clips.tap_tail`。

`clips.walk` 要支持镜像，带有与帧逐一对应的 `gait.samples`。打包器会保留原始帧顺序和步态数据。`floor` 是裁切后单帧高度的比例，`travel` 和每轮 `distance` 按设计画布宽度计量。原始帧用相对文件名，例如 `"frames":["frames/walk-0.png","frames/walk-1.png"]`。

```powershell
uv run --project tools/art-pipeline --locked python -B tools/art-pipeline/pack_atlas.py --input tmp/mint-raw --output-full tmp/characters/mint-drop --output-lite tmp/mint-preview --review tmp/mint-review.html --format png
```

两份清单都会保留角色身份。将完整的 `mint-drop` 目录放入桌宠程序旁的 `characters`，然后用 `--character mint-drop` 启动。Lite 仅供预览，不可安装。若角色身份、必需动作或步态校验失败，该次输出不会替换之前的图集。未声明 `character` 的内置资源继续沿用原流程。
