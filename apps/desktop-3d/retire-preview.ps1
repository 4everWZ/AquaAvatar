#requires -Version 5.1
[CmdletBinding(SupportsShouldProcess)]
param(
    [Parameter(Mandatory)][ValidatePattern('^[0-9a-f]{7,40}$')][string]$OldCommit,
    [ValidatePattern('^[0-9a-f]{7,40}$')][string]$SupersededBy
)

# Retire only the nominated, superseded isolated test executable after the new path has been handed off.
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).ProviderPath
$expectedRoot = [IO.Path]::Combine($repo, '.local', 'deliveries')
$root = (Get-Item -LiteralPath $expectedRoot -Force)
if ($root.FullName -ne $expectedRoot -or -not $root.PSIsContainer -or ($root.Attributes -band [IO.FileAttributes]::ReparsePoint) -or ($root.Parent.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw '交付目录不是这个仓库的普通目录。' }
# Legacy ZIP retirement is not the current-slot lifecycle. Do not use
# the old ZIP as a claim about the current release after migration.
if (@(Get-ChildItem -LiteralPath $root.FullName -Force|Where-Object{$_.Name -ieq 'current'}).Count) { throw '已迁移固定本地入口；旧版本须单独审查，不能用旧ZIP自动清理。' }
$zipPath = Join-Path $root.FullName 'Aqua-Desktop-Preview.zip'
$z = Get-Item -LiteralPath $zipPath -Force
if ($z.PSIsContainer -or ($z.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw '稳定交付包异常。' }
$expected = @('Aqua.exe', 'README.txt', 'models/chibi.glb', 'models/mature.glb', 'models/navigation-policy.json')

# Package-local JSON key order is incidental. Only these two fields and the
# exact same source digest count as the same reviewed desk profile.
function Read-DeskDigest([string]$path) {
    $f = Get-Item -LiteralPath $path -Force
    if ($f.Length -gt 256 -or ($f.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw '小桌配置异常，保留原包。' }
    $text = [IO.File]::ReadAllText($f.FullName)
    $prof = '"profile"\s*:\s*"q_combined_dual_arm"'
    $hash = '"modelSha256"\s*:\s*"[a-f0-9]{64}"'
    if ($text -cnotmatch ("\A\s*\{\s*(?:" + $prof + "\s*,\s*" + $hash + "|" + $hash + "\s*,\s*" + $prof + ")\s*\}\s*\z")) { throw '未知的小桌资格内容，保留原包。' }
    ([string](ConvertFrom-Json -InputObject $text).modelSha256)
}

function Open-PreviewFolder([string]$sha) {
    $n = "$sha-preview"
    $dir = Get-Item -LiteralPath (Join-Path $root.FullName $n) -Force
    if (-not $dir.PSIsContainer -or $dir.Name -ne $n -or $dir.Parent.FullName -ne $root.FullName -or ($dir.Attributes -band [IO.FileAttributes]::ReparsePoint)) { throw '候选路径不在原仓交付根下。' }
    $children = @(Get-ChildItem -LiteralPath $dir.FullName -Force)
    if (@($children | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }).Count) { throw '包内有链接，保留原件。' }
    $md = Get-Item -LiteralPath (Join-Path $dir.FullName 'models')
    if (-not $md.PSIsContainer) { throw '候选包没有普通模型目录。' }
    $all = @($children + @(Get-ChildItem -LiteralPath $md.FullName -Force))
    if (@($all | Where-Object { $_.Attributes -band [IO.FileAttributes]::ReparsePoint }).Count) { throw '包内有链接，保留原件。' }
    $actual = @($all | ForEach-Object { $_.FullName.Substring($dir.FullName.Length+1).Replace('\','/') })
    if (Compare-Object ($expected+@('models')) $actual) { throw '包内有额外证据、配置或文件；需单独判断。' }
    if (-not (Select-String -LiteralPath (Join-Path $dir.FullName 'README.txt') -Pattern ('(?m)^仓库版本 '+[regex]::Escape($sha)+'\s*$') -Encoding UTF8 -Quiet)) { throw 'README 与目录版本不一致。' }
    $dir
}
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($zipPath)
try {
    $entries = @($zip.Entries | Where-Object { $_.Name.Length -gt 0 })
    $inZip = @($entries | ForEach-Object { $_.FullName.Replace('\','/') })
    # Only named, released marker files; additional files always stop cleanup.
    if ($inZip -contains 'models/desk-profile.json') { $expected += 'models/desk-profile.json' }
    if (Compare-Object $expected $inZip) { throw '当前 ZIP 不是已知试用包。' }
    $read = New-Object IO.StreamReader(($zip.GetEntry('README.txt')).Open())
    try { $line = $read.ReadToEnd() } finally { $read.Dispose() }
    if ($line -notmatch '(?m)^仓库版本 ([0-9a-f]{7,40})\s*$') { throw '稳定 ZIP 未标出可核实的版本。' }
    $current = $Matches[1]
    if ($current -eq $OldCommit) { throw '这是当前稳定试用包；不会清理。' }
    $old = Open-PreviewFolder $OldCommit
    $new = Open-PreviewFolder $current
    $replacement = $new
    $replacementCommit = $current
    if ($SupersededBy) {
        # Private builds after the *current handed-off package* may be superseded by one
        # newer tested private build. This route cannot retire a handed-off ancestor.
        if ($SupersededBy -eq $OldCommit) { throw '不能由同一个私有样件取代自身。' }
        & git -C $repo merge-base --is-ancestor $current $OldCommit
        if ($LASTEXITCODE -ne 0) { throw '仅限于当前已交付版本之后的私有测试包。' }
        $replacementCommit = $SupersededBy
        $replacement = Open-PreviewFolder $replacementCommit
    }
    & git -C $repo merge-base --is-ancestor $OldCommit $replacementCommit
    if ($LASTEXITCODE -ne 0) { throw '未能确认旧包已由指定版本取代。' }
    foreach ($entry in $entries) {
        $rel = $entry.FullName.Replace('\','/')
        $stream = $entry.Open()
        try { $stored = (Get-FileHash -InputStream $stream -Algorithm SHA256).Hash } finally { $stream.Dispose() }
        if ($stored -ne (Get-FileHash -LiteralPath (Join-Path $new.FullName $rel)).Hash) { throw '当前 ZIP 与当前可执行包不相同。' }
        if ($rel -eq 'models/desk-profile.json') {
            $digest = Read-DeskDigest (Join-Path $new.FullName $rel)
            if ((Read-DeskDigest (Join-Path $old.FullName $rel)) -cne $digest -or
                ($SupersededBy -and (Read-DeskDigest (Join-Path $replacement.FullName $rel)) -cne $digest)) { throw '候选包的实际小桌模型标记不一致。' }
            continue
        }
        if ($rel.StartsWith('models/') -and $stored -ne (Get-FileHash -LiteralPath (Join-Path $old.FullName $rel)).Hash) { throw '旧包有不同的模型或权重，先确认原件和回滚。' }
        if ($SupersededBy -and $rel.StartsWith('models/') -and $stored -ne (Get-FileHash -LiteralPath (Join-Path $replacement.FullName $rel)).Hash) { throw '指定替代包没有保留相同模型、权重和资格标记。' }
    }
} finally { $zip.Dispose() }
$exe = Join-Path $old.FullName 'Aqua.exe'
$processes = @(Get-CimInstance Win32_Process -Filter "Name='Aqua.exe'" -ErrorAction Stop)
if (@($processes | Where-Object { -not $_.ExecutablePath -or $_.ExecutablePath -eq $exe }).Count) { throw '旧包正在运行或无法确认进程位置，保留原包。' }
$lock = [IO.File]::Open($exe,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None); $lock.Dispose()
if ($PSCmdlet.ShouldProcess($old.FullName,'将已完成交接的旧试用包移入 Windows 回收站')) {
    $resolved = (Resolve-Path -LiteralPath $old.FullName).ProviderPath
    if ($resolved -ne $old.FullName -or [IO.Path]::GetDirectoryName($resolved) -ne $root.FullName) { throw '旧包位置已变化。' }
    Add-Type -AssemblyName Microsoft.VisualBasic
    [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($resolved,[Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,[Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin,[Microsoft.VisualBasic.FileIO.UICancelOption]::ThrowException)
    Write-Host "已移入回收站：$OldCommit-preview；稳定试用包：$current"
}
