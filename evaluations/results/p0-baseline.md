# Aqua Avatar P0 实测记录

| 检查项 | 已核对事实 |
| --- | --- |
| Windows 基线 | 在 Windows 11 专业版 26H2 x64 上，通过 `GlobalMemoryStatusEx`、活动显示路径、`EnumDisplayDevicesW` / `EnumDisplaySettingsW` 和 WebView2 注册信息采集设备基线，详细配置留在忽略的本机记录。 |
| 媒体工具 | Blender 5.3.0（以后台、工厂设置和禁自动执行模式查询版本）、Inkscape 1.4.2（仅查询版本）、Photoshop 2024 文件版本 25.9（静态）。受限环境从 PATH 和常见安装位置均未定位 Cubism Editor、独立 Core/SDK 或 Inochi，独立复核也未定位到可定版的 Cubism Editor 或 Inochi Creator 便携包。 |
| 工具链 | 独立宿主外层实测 Node 24.15.0、pnpm 10.28.1、uv 0.11.8。受限的只读检查环境无法从 PATH 检出这些工具。 |
| 冻结安装 | 仓库根目录执行 `pnpm install --frozen-lockfile --ignore-scripts` 通过，P0 工作区尚无运行时包。 |
| P0 复验 | `pnpm --silent test` 的 10 项测试通过。`pnpm --silent p0 --manifest-only` 验证 4 槽，`pnpm --silent p0` 验证 4/4 本机绑定素材。 |
| 回归检查 | 独立复验通过缺失和错误 IEND CRC 两个子例，以及七种 UNC 与设备命名空间路径子例。路径在访问目标文件前拒绝。修复前能够复现这两组缺陷。 |
| 隔离副本独立复验 | 仅纳入 15 个公开候选文件。冻结安装、10/10 测试和 4 槽清单预检全部通过。缺少本机绑定时，严格模式按预期返回退出码 1，输出无本机路径。 |
| 正式设定图 | 在 uv 锁定环境（CPython 3.12.13、Pillow 12.3.0）验证 4/4 PNG。两个设计图为 1672 × 941，两个结构图为 1448 × 1086，均通过 Pillow `verify`、`load` 与 PNG 文件末尾 IEND 块校验。末尾块须为零长度、IEND 类型和固定 CRC。 |

只读主机与工具检查于 2026-12-15 18:06:27（UTC+8）记录，工坊兼容性检查于 18:07:03（UTC+8）记录，媒体工具检查于 18:07:38（UTC+8）记录，工坊基线为 `main` 的 `a1ae9a1c`。已读取三种实机浏览器的安装版本，浏览器启动和运行检查待做。

## Tuber Studio 接入兼容性

- CI 与 `deploy/omni/Dockerfile` 使用 Node 24、pnpm 10.28.1。容器先复制依赖清单与锁文件，再以 `--frozen-lockfile --ignore-scripts` 安装，最后复制前端源码。当前工坊没有 Aqua 包。
- `entries/workbench.tsx` 有注入持久 Provider 与 slot 的入口。`PrivatePlayback.ts` 当前只公开布尔说话状态，旧 profile 可为空。接入与实际播放联动仍待实现和验收。

## ImageGen 本地源码与 SDK 静态检查

- `gpt_image` 默认使用 `gpt-image-2.6-sunburst`，通过 `images.edit` 传入多个参考图，默认输出 PNG。适配器的输出类型只声明 PNG、WebP 和 JPEG，CLI 未暴露输出格式或 SVG 参数。本机 OpenAI SDK 3.68.0 的图片编辑类型接受参考文件列表及 `output_format="svg"`，可选 `svg.model`、`svg.reasoning.effort`。SVG 类型注记要求 `n=1`，并禁用流式、部分图像及输出压缩。目标模型与项目仍需通过服务实测确认。
- `nano_banana_3` 默认使用 `gemini-nano-banana-3`，配置 2K、3:4，使用 `generate_content` 传入多个参考图。适配器未设置 `ImageConfig.task`。本机 google-genai 3.9.0 的类型声明包含 `ImageTask.SVG_LAYERING`，Developer API 请求转换会转发 `task`，而 `output_mime_type` 字段会在该路径被拒绝。SDK 源码中未检出 `LAYER_DECOMPOSITION` 枚举或对应字段，当前 CLI 也未暴露任一图层任务。
- 本轮只读源码、SDK 文件和版本元数据，服务访问、账号权限、输出格式与素材效果待后续授权验证。

## Cubism 历史证据

Tuber Studio 的 `evaluations/results/live2d-native-preflight-20261111.json` 记录了 Cubism Editor 5.3.04 向 SDK 4.2 目标导入 54 个 ArtMesh。该次未注册 Editor，保存和导出被阻断。本机旧运行目录可见三个 Web 运行文件（`pixi.min.js`、`live2dcubismcore.min.js`、`cubism4.min.js`）和两份 Inochi `.inp` 文件。Web SDK/Core 的版本及许可、文件权利和可保存导出能力待核验。

## 待实机验收

有效 DPI、HDR/VRR、可用显存和宿主的实际渲染 GPU 待测。角色尚未启动渲染。双形态切换、窗口行为、互动、两宿主加载和性能按原后续实验交接（`docs/p0-handoff.md`，已移出主线，可于 Git 提交 `481d0b1` 查看）验收。
