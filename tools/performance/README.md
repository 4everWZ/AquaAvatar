# Windows 桌宠资源测量

在同一台 Windows 设备上用[桌宠宿主](../../docs/desktop.md)测量。需要本地授权的运行图层、头像和已安装的项目 Electron。选择相同的电源设置、主屏缩放和素材，依次跑两版。关闭会影响采样的独立检视台和其它压测。

## 采集

在仓库根目录打开 PowerShell，使用新建的临时配置目录。下例启动一个没有预设桌宠的管理窗口。测试窗口透明且不接收桌面输入。

```powershell
$run = Join-Path $PWD ("tmp/desktop-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Path $run -Force | Out-Null
Set-Content -LiteralPath (Join-Path $run 'desktop-v1.json') -Value '{"version":1,"pets":[]}' -Encoding Ascii
$previousProfile = $env:AQUA_DESKTOP_VERIFY_DIR
$previousMode = $env:AQUA_DESKTOP_VERIFY_PERF
try {
  $env:AQUA_DESKTOP_VERIFY_DIR = $run
  $env:AQUA_DESKTOP_VERIFY_PERF = 'resources'
  pnpm --dir apps/desktop start
} finally {
  $env:AQUA_DESKTOP_VERIFY_DIR = $previousProfile
  $env:AQUA_DESKTOP_VERIFY_PERF = $previousMode
}
node tools/performance/desktop-report.mjs "$run/desktop-resources.json"
```

`resources` 依次运行 1、2、4 个实例。需要快速查看单实例时用 `resources-one`。每档先启动 Q 版，其余实例使用常规版。流程包括显示、连续切换四次形态、隐藏、恢复、移除。各档共用同一 Electron 会话，后续档位可能沿用前一档的缓存。原始文件包含进程标识和本机时间，应当留在本地。测量结束后保留需要复查的 JSON，再清理本次测试目录。

## 比较

```sh
node tools/performance/desktop-report.mjs before.json after.json
```

单文件模式输出汇总 JSON。双文件模式按相同窗口数量、尺寸、采样长度、显示缩放、Electron 版本和帧率上限等条件核对，箭头从前一版指向后一版。测量中断、缺少私有内存或活跃窗口无响应时拒绝比较。

- 每秒先累加同一采样点的所有 Electron 进程，含管理窗、主进程、GPU 和辅助进程。各阶段取末四次采样的中位数，偶数项取中间两项的平均值。单文件汇总另列这四次私有内存的最小值与最大值。
- `privateMiB` 为进程私有提交量总和。工作集汇总 `workingSetMiB` 可能重复计算共享页。两者都无法直接得出独占显存用量。短时间的缓存驻留也不足以判定内存泄漏。
- `cpuPercent` 汇总 Electron 报告的进程 CPU 占用百分比。`paints` 为该阶段全部窗口的离屏绘制回调次数。`draws` 为引擎实际提交帧的次数。刚隐藏窗口时可能收到上一次绘制的回调。无帧间隔或旧记录未采集的值显示为空。
- `frameP95Ms` 和 `renderP95Ms` 逐窗口计算 P95，报告该档最慢窗口。前者是帧间隔，后者是 CPU 侧绘制提交时间。`touchMaxMs` 由合成触摸到首次反应绘制，排除实体输入与系统合成时间。
- 切换表的时长截至所有窗口确认目标形态。`maxSampledMiB` 取四个确认时刻中最高的私有提交量。它可能低于两次采样之间的真实峰值。
