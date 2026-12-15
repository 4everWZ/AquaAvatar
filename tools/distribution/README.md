# 运行包导出

从 Aqua Avatar 的 Git 检出用 Node 24 导出锁定版本。目的目录用于存放该运行包。

```powershell
node tools/distribution/export-runtime.mjs <目标目录>
```

输出包含 `characters/dafeiyu/index.mjs` 用到的十五个 ESM 模块和 `version.json`。部署工坊时，输出放在前端的 `public/aqua` 下。三个使用浏览器全局变量的模块附带 ESLint 文件声明。宿主通过本机资产导入提供十二张运行图层。提升运行包版本时，同时更新脚本里的版本号、源提交和模块清单。

使用 `node --test tools/distribution/runtime.test.mjs` 验证运行包的文件范围、接口与双形态图层契约。
