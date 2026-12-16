# Aqua Q 版精灵动画包 P1 制作与打包验收

2026-12-16，Windows x64。本记录覆盖 Aqua Q 版（`form: "q"`）从本地修复后模型导出 16 组序列动作、表情叠加层（`faceOverlay`）拆分、WebP 图集打包、跨仓库测试到桌面端 Release 顺序实测的阶段成果。所有测试均在离线本地环境执行，仓库仅纳入脚本、测试、文档与本脱敏记录，原画与打包产物保留在本机 `.local/` 目录。

## 资产规模与打包统计

通过 `tools/art-pipeline/blender/bake_sprites.py` 以 2x 超采样（1024×1024 Cycles 12 samples -> 分级彩色外轮廓描边 -> Lanczos 降采样）生成 16 组动作共 182 帧原始序列与正面表情部件（`face/front`：5 眉型、8 眼型、虹膜高光、10 口型及前发遮罩，前脸叠层合成 MAE 1.5743/255），再由 `tools/art-pipeline/pack_atlas.py` 按 `alpha > 4` 紧裁并保留 4 px 透明边距打包为 `aqua-sprite-pack`（`apiVersion: 1`）：

| 档位 | 设计画布 | 动作数 | 总帧数 | 图集文件数 | 最大单页尺寸 | 清单大小 | 图集总大小 | 合计 |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `full`（桌面端） | 512×512 | 16 | 182 | 17（16 动作 + 1 面部） | 2046×834 | 61.0 KiB | 5.56 MiB | 5.62 MiB |
| `lite`（轻量化） | 256×256 | 6（`CORE_CLIPS`） | 72 | 7（6 核心动作 + 1 面部） | 2024×205 | 30.4 KiB | 876.4 KiB | 0.89 MiB |

- **动作覆盖（16 组）**：核心 6 组（`idle`、`thinking`、`listening`、`speaking`、`working`、`success`）、交互 4 组（`pet_head`、`poke_body`、`tap_tail`、`drag_dangle`）、自主 6 组（`nap`、`walk`、`sit`、`eat`、`read`、`sulk`）。
- **表情叠加策略**：`idle`、`thinking`、`listening`、`speaking`、`working`、`sit` 使用 `faceOverlay: "full"`（`faceView: "front"`）与每帧归一化 `head` 锚点，实现运行时眨眼、视线追随与语音口型叠加；其余大角度转身或强表情动作直接将完整表情烘焙至序列帧（`faceOverlay: "none"`），避免侧脸接缝错位。

## 契约校验与跨仓库自动化测试

1. **跨语言清单校验**：`full` 与 `lite` 两份 `manifest.json` 均通过 Python `pack_atlas.validate_manifest`、引擎端 `packages/engine/sprite-manifest.mjs` `validateSpriteManifest` 与工坊端 `localPetPack.ts` 严格校验（`apiVersion: 1`、文件名安全正则、WebP RGBA 解码尺寸、1..2048 页限、归一化 `hitZones` / `pivot` / `head` 与 `lite` 仅含 `CORE_CLIPS`）。
2. **本地打包与构建集成**：运行 `apps/desktop-v2` 的 `build:local` 构建流成功校验并分拣 12 张基础 PNG 图层与 18 个精灵包文件（`manifest.json` + 17 个 `.webp` 图集）至构建产物目录。
3. **打包帧序列抽检**：对 `full` 档全部 16 组动作各抽检首、中、尾 3 帧并叠加 `pivot` 基准线与 `face/front` 合成预览，确认接地动作脚底稳固贴合 `pivot`、跳跃动作保留垂直抬升、邻帧无 4 px 边距渗色且彩色外轮廓清晰。
4. **自动化回归（双仓库全绿）**：
   - `AquaAvatar`：`pnpm --silent p0 --manifest-only`（4/4）、`tools/art-pipeline` 单元测试 33/33、全量 `node --test` 159/159、`apps/desktop-v2` 单测 18/18 与 `tsc --noEmit` / `vite build` / `cargo build --release --locked` 通过。
   - `Tuber_Studio`：导出共享运行包 `0.2.0`（22 个 `.mjs` 模块），`localPetPack.node.test.mjs` 4/4、`ChatPetFloat.test.tsx` 3/3、`tsc --noEmit`、`eslint .`（0 错误）与 `vite build` 通过；12-PNG-only 回退与损坏清单隔离降级已在单测覆盖。

## 桌面端 Release 顺序实测

使用 `apps/desktop-v2` Release 构建依次顺序执行 `--verify --pets 1`、`--verify --pets 2`、`--verify --pets 4`（间隔等待进程退出，避免多实例同时竞争 GPU 与焦点）。三档均返回 `ok: true`，确认 WebGL2 播放、动态轮廓点透、屏外追视、编辑模式缩放、Q 版 ↔ 成女切换、隐藏恢复与气泡权限隔离全部通过（注：探针 `probe-*.json` 未单独输出内部插件 `health()` ID）：

| 数量 | 窗口就绪 ms | 气泡就绪 ms | 可见时私有内存 MiB（对比 `alpha.4`） | 单个气泡打开后 MiB | 隐藏后最后样本 MiB |
|---|---:|---:|---|---:|---:|
| 1 | 1460 | 352 | 247.4–253.8（原 281–294） | 492.3 | 363.4 |
| 2 | 1815 | 301 | 379.6–380.8（原 407–427） | 574.4 | 478.5 |
| 4 | 2925 | 352 | 645.8–659.8（原 664–673） | 808.1 | 728.3 |

- 单宠运行后第 5 秒分进程采样总私有内存 240.9 MiB（WebView2 `gpu-process` 116.7 MiB、`main` 59.8 MiB、`renderer` 35.2 MiB、`utility` 12.4 + 7.5 MiB、宿主 6.3 MiB、`crashpad` 3.1 MiB）。
- 1/2/4 宠可见内存与隐藏末值均低于 `alpha.4` 基线，仍高于 `200 / 300 / 500 MiB` 长远目标；原生多屏拖移、长稳功耗与成女 3D 路线留待后续阶段验证。
