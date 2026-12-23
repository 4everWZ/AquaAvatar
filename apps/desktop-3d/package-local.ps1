#requires -Version 5.1
param([switch]$WithoutDeviceConfig)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'

# Resolve all paths from this script, independently of the caller's location.
$repoRoot = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).ProviderPath
$versionOutput = & git -C $repoRoot rev-parse --short HEAD
if ($LASTEXITCODE -ne 0) {
    throw '无法读取仓库版本。'
}
$version = ([string]$versionOutput).Trim()
if ($version -notmatch '^[0-9a-fA-F]{4,64}$') {
    throw '仓库版本格式无效。'
}

$milestone = (Get-Content -Raw -LiteralPath (Join-Path $PSScriptRoot 'model-milestone.txt')).Trim()
if ($milestone -notmatch '^[a-zA-Z0-9_-]{1,64}$') { throw '模型里程碑格式无效。' }
$files = @(
    @{ Source = 'apps/desktop-3d/src-tauri/target/release/aqua-desktop-3d.exe'; Target = 'Aqua.exe' }
    @{ Source = ".local/models/chibi_milestones/$milestone/aqua_chibi_$milestone.glb"; Target = 'models/chibi.glb' }
    @{ Source = ".local/models/mature_milestones/$milestone/aqua_mature_$milestone.glb"; Target = 'models/mature.glb' }
    @{ Source = '.local/models/navigation-policy.json'; Target = 'models/navigation-policy.json' }
)
foreach ($file in $files) {
    $source = Join-Path $repoRoot $file.Source
    if (-not (Test-Path -LiteralPath $source -PathType Leaf)) {
        throw "缺少本地打包依赖 $($file.Source)"
    }
    if ((Get-Item -LiteralPath $source).Length -eq 0) {
        throw "本地打包依赖为空 $($file.Source)"
    }
}

$jetsonConfig = Join-Path $repoRoot '.local/jetson/aqua-jetson.json'
$hasJetsonConfig = (-not $WithoutDeviceConfig) -and (Test-Path -LiteralPath $jetsonConfig)
if ($hasJetsonConfig -and -not (Test-Path -LiteralPath $jetsonConfig -PathType Leaf)) {
    throw '本机 Jetson 设置不是有效文件。'
}

$deliveriesRoot = Join-Path $repoRoot '.local/deliveries'
[System.IO.Directory]::CreateDirectory($deliveriesRoot) | Out-Null
$deliveriesRoot = (Resolve-Path -LiteralPath $deliveriesRoot).ProviderPath
$delivery = Join-Path $deliveriesRoot $version
if (Test-Path -LiteralPath $delivery) {
    throw "本地版本 $version 已存在，保留原包。"
}

# Prepare in a sibling directory. The final same-volume rename fails if
# another invocation has already installed this commit's delivery.
$stageName = '.stage-' + [guid]::NewGuid().ToString('N')
$stage = Join-Path $deliveriesRoot $stageName
[System.IO.Directory]::CreateDirectory($stage) | Out-Null
try {
    [System.IO.Directory]::CreateDirectory((Join-Path $stage 'models')) | Out-Null
    foreach ($file in $files) {
        [System.IO.File]::Copy(
            (Join-Path $repoRoot $file.Source),
            (Join-Path $stage $file.Target),
            $false
        )
    }
    if ($hasJetsonConfig) {
        # Credentials are copied locally without displaying their contents.
        [System.IO.File]::Copy($jetsonConfig, (Join-Path $stage 'aqua-jetson.json'), $false)
    }

    $deviceNote = if ($WithoutDeviceConfig) { '这个离线预览未附带设备配置；本机交互可直接使用。' } elseif ($hasJetsonConfig) { '此包包含本机设备设置。' } else { '此包没有附带设备设置。' }
    $instructions = @"
Aqua Avatar 本机运行包
仓库版本 $version

1. 保持 Aqua.exe 和 models 文件夹的目录结构，双击 Aqua.exe 启动。$deviceNote
2. 需要 Windows 和已安装的 WebView2 Runtime。通过程序内的互动设置管理自主移动和 Jetson。
3. 两种形态均使用 $milestone 临时建模成果，日常可使用，造型和动态观感仍待正式美术验收。
4. 本包仅供本机使用，包含未发布的模型和本地权重。请勿上传或公开分发。
"@
    $utf8Bom = New-Object System.Text.UTF8Encoding($true)
    [System.IO.File]::WriteAllText((Join-Path $stage 'README.txt'), $instructions, $utf8Bom)

    [System.IO.Directory]::Move($stage, $delivery)
} finally {
    if (Test-Path -LiteralPath $stage -PathType Container) {
        # Resolve and confirm the one staging directory before deleting it.
        $resolvedStage = (Resolve-Path -LiteralPath $stage).ProviderPath
        $parent = [System.IO.Path]::GetDirectoryName($resolvedStage)
        $name = [System.IO.Path]::GetFileName($resolvedStage)
        if ($parent -eq $deliveriesRoot -and $name -eq $stageName) {
            Remove-Item -LiteralPath $resolvedStage -Recurse -Force
        }
    }
}

Write-Host "本地运行包已生成：$delivery"
