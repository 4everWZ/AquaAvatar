# 运行包导出

从 Aqua Avatar 的 Git 检出用 Node 24 导出锁定版本。目的目录用于存放该运行包。

```powershell
node tools/distribution/export-runtime.mjs <目标目录>
```

输出包含 `characters/dafeiyu/index.mjs` 依赖的二十二个 ESM 模块和 `version.json`。当前导出版本 `0.4.0` 固定在 `f3fc03a`。六个使用浏览器全局变量的模块附带 ESLint 文件声明。提升运行包版本时，同时核对脚本里的版本号、源提交和模块清单。

宿主提供十二张基础运行图层。`q`、`mature` 可分别提供 `<form>/sprite/manifest.json` 与 WebP 图集。运行时缺包或校验失败可回退到该形态的基础图层。桌面构建从 `AQUA_SPRITE_DIR` 装配，拒绝损坏或形态错放的包。Mature 分辨率见[美术规范](../../docs/mature-art.md)。

`triggerBehavior(clip, { managed: true, fallback: posture })` 可由宿主接管持续姿态。`onFrame` 的 `sprite` 为当前实际绘制的 `{ clip, index, ready }`，基础分层绑定时为 `null`。加载期间显示上一帧时 `ready` 为假。独立工坊仍可使用 `reactive` 模式。将运行包放到工坊前端 `public/aqua` 属于单独部署，本次未更新工坊仓库。

使用 `node --test tools/distribution/runtime.test.mjs` 验证运行包的文件范围、接口与双形态图层契约。
