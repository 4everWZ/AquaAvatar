# Windows 桌宠离线隔离验收

在 Windows x64 的本地仓库根目录使用项目指定的 Node 版本。先准备支持无托盘验收的本地发行包。将下面的 `alpha.15` 换成对应版本。每次只运行一个场景，尤其是测量帧率时。

```powershell
node apps/desktop-v2/tools/isolated-qa/run.mjs alpha.15 --verify-stride --pets 1
node apps/desktop-v2/tools/isolated-qa/run.mjs alpha.15 --verify --pets 1
node apps/desktop-v2/tools/isolated-qa/run.mjs alpha.15 --verify --pets 2
node apps/desktop-v2/tools/isolated-qa/run.mjs alpha.15 --verify --pets 4
node apps/desktop-v2/tools/isolated-qa/run.mjs alpha.15 --verify-life --pets 1
node apps/desktop-v2/tools/isolated-qa/run.mjs alpha.15 --character drop-demo --verify
node apps/desktop-v2/tools/isolated-qa/run.mjs alpha.15 --character drop-demo --verify-life
```

仅接受 [scenarios.json](scenarios.json) 中的离线合成验收。工具从 `.local/desktop-release/AquaAvatar-2.0.0-<版本>-win32-x64/` 复制 AquaAvatar.exe。两个独立角色场景另取 `characters/drop-demo/` 中的 manifest.json、dew.png 和 foam.png。不会带入语音包、Jetson 配置或已有 WebView 数据，也不开调试端口。

启动器为每轮创建一个新的 Win32 桌面，先验证无界面子进程所在桌面与当前输入桌面不同，再启动验收。验收进程的线程和窗口必须出现在该私有桌面上。隔离失败即退出，没有可见桌面回退。请只运行可信的本地包。桌面隔离不限制进程的文件或网络权限，也无法证明实际显示器上的最终合成效果。

控制台输出报告位置 `tmp/desktop-qa/run-随机串/<场景>-<数量>.json`。成功要求隔离确认、程序退出码为 0、报告宠物数量匹配且 `ok` 为真。程序报告失败时也保留对应报告。正常收尾会清理本轮可执行文件和 WebView 临时目录。

运行以下命令可单独检查参数和报告处理，测试过程不会启动桌宠。

```powershell
pnpm --dir apps/desktop-v2 exec node --test tests/isolated-qa.test.mjs
```
