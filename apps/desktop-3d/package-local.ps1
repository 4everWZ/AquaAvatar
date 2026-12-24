#requires -Version 5.1
param([switch]$WithoutDeviceConfig, [switch]$IsolatedPreview, [switch]$ReviewedChibiExpression, [switch]$ReviewedCombinedChibi, [switch]$ReviewedWalkingProfile, [switch]$ReviewedQuietIdle, [switch]$ReviewedRearHair, [switch]$RearHairQuietIdleTrial, [switch]$TrialOnly)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($ReviewedQuietIdle -and !($IsolatedPreview -and $ReviewedCombinedChibi -and $ReviewedWalkingProfile)) { throw 'Quiet idle requires the reviewed isolated Q walking package.' }
if ($RearHairQuietIdleTrial -and !($TrialOnly -and $ReviewedRearHair -and $ReviewedQuietIdle -and $ReviewedCombinedChibi -and $ReviewedWalkingProfile -and $IsolatedPreview)) { throw 'Combined rear paint / quiet idle is an explicit isolated research package only.' }
# The two ordinary flags together select the measured same-model/texture variant.
# Single-option packages keep their original gate; an explicit study stays private.
$paintedQuiet = $ReviewedRearHair -and $ReviewedQuietIdle -and (!$TrialOnly -or $RearHairQuietIdleTrial)
if ($TrialOnly -and !$IsolatedPreview) { throw 'TrialOnly requires the isolated preview package.' }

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
if ($ReviewedCombinedChibi -and (!$IsolatedPreview -or $ReviewedChibiExpression -or $milestone -ne 'r18_flow')) {
    throw '整身 Q 只用于单独选择的 r18_flow 隔离试用包。'
}
$combinedSha = '27d450cebe5c0d399921c35d11c827c9ca99e7f0ab0eda021432a49102d2422d'
$matureWalkSha = '95eed157dba64980959f5e1b1e56ecf6ae7fa4384cf66d8d99a61cba2378c8fe'
$navigationWalkSha = '13e70391626f8b1cceb94431b3f84a9905323c429a41a5a18527cdbbac9d340d'
if ($ReviewedWalkingProfile -and (!$ReviewedCombinedChibi -or !$IsolatedPreview -or $milestone -ne 'r18_flow')) {
    throw '普通实足散步仅用于已复验的整身 Q 与 r18_flow 常规独立试用包。'
}
# Local art sidecar only. Require the already independently reviewed original models and walking package.
if ($ReviewedRearHair -and (!$IsolatedPreview -or !$ReviewedCombinedChibi -or !$ReviewedWalkingProfile)) {
    throw '后发绘制只用于已复核整身 Q 与普通散步的隔离试用包。'
}
$rearHairFile = '.local/reviews/volume-graft/chibi/combined-body/rear-hair/rear-crown-chart.png'
$rearHairSha = '21e3eba9742807522bba3babb645596cafaf6d16d4d1122f8b61ae29a32c067d'
if ($ReviewedRearHair) {
    $chart = Join-Path $repoRoot $rearHairFile
    if (!(Test-Path -LiteralPath $chart -PathType Leaf)) { throw '缺少已复核后发绘制图。' }
    $chartInfo = Get-Item -LiteralPath $chart -Force
    if ($chartInfo.Length -ne 171977 -or ($chartInfo.Attributes -band [IO.FileAttributes]::ReparsePoint) -or (Get-FileHash -LiteralPath $chart -Algorithm SHA256).Hash -ne $rearHairSha) {
        throw '后发绘制已变更，保留原包。'
    }
}
$combinedFile = '.local/reviews/volume-graft/chibi/combined-body/Aqua.glb'
if ($ReviewedCombinedChibi) {
    $selected = Join-Path $repoRoot $combinedFile
    if (!(Test-Path -LiteralPath $selected -PathType Leaf) -or (Get-FileHash -LiteralPath $selected -Algorithm SHA256).Hash -ne $combinedSha) {
        throw '未找到经过整身着衣与小桌复核的 Q 模型；保留现有试用包。'
    }
}
$executable = 'apps/desktop-3d/src-tauri/target/release/aqua-desktop-3d.exe'
if ($IsolatedPreview) {
    $WithoutDeviceConfig = $true
    # Distinct Tauri identifier isolates both native chat storage and WebView2 storage.
    # Avoid rewriting the normal release executable that the original packaging workflow uses.
    $previewBuild = Join-Path $repoRoot '.local/desktop-preview-build'
    $priorConfig = [Environment]::GetEnvironmentVariable('TAURI_CONFIG', 'Process')
    try {
        [Environment]::SetEnvironmentVariable('TAURI_CONFIG', '{"identifier":"local.aqua.desktop3d.preview","productName":"Aqua Desktop Preview"}', 'Process')
        & cargo build --offline --release --locked --manifest-path (Join-Path $PSScriptRoot 'src-tauri/Cargo.toml') --features desktop-tauri --target-dir $previewBuild
        if ($LASTEXITCODE -ne 0) { throw '隔离预览未能构建。' }
    } finally {
        [Environment]::SetEnvironmentVariable('TAURI_CONFIG', $priorConfig, 'Process')
    }
    $executable = '.local/desktop-preview-build/release/aqua-desktop-3d.exe'
}

$chibiSource = ".local/models/chibi_milestones/$milestone/aqua_chibi_$milestone.glb"
if ($ReviewedChibiExpression) {
    if (!$IsolatedPreview -or $milestone -ne 'r18_flow') { throw '表情候选只适用于已复核的 r18_flow 隔离预览。' }
    & python (Join-Path $repoRoot 'tools/art-pipeline/blender/chibi_expression_basis.py') r18
    if ($LASTEXITCODE -ne 0) { throw '未能从已复核的原绑定得到候选表情；保留当前试用包。' }
    $chibiSource = '.local/reviews/chibi-expression-basis/chibi-r18.glb'
} elseif ($ReviewedCombinedChibi) {
    $chibiSource = $combinedFile
}

$files = @(
    @{ Source = $executable; Target = 'Aqua.exe' }
    @{ Source = $chibiSource; Target = 'models/chibi.glb' }
    @{ Source = ".local/models/mature_milestones/$milestone/aqua_mature_$milestone.glb"; Target = 'models/mature.glb' }
    @{ Source = '.local/models/navigation-policy.json'; Target = 'models/navigation-policy.json' }
)
if ($ReviewedRearHair) { $files += @{ Source = $rearHairFile; Target = 'models/q-rear-34-35.png' } }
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
$folder = if ($IsolatedPreview) { "$version-preview" } else { $version }
$delivery = Join-Path $deliveriesRoot $folder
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
    if ($ReviewedCombinedChibi) {
        # Capability accompanies this exact, privately reviewed model. No device or verifier configuration travels with it.
        $marker = @{ profile = 'q_combined_dual_arm'; modelSha256 = $combinedSha } | ConvertTo-Json -Compress
        [IO.File]::WriteAllText((Join-Path $stage 'models/desk-profile.json'), $marker, [Text.UTF8Encoding]::new($false))
    }
    if ($ReviewedWalkingProfile) {
        foreach ($pair in @(@('models/chibi.glb',$combinedSha),@('models/mature.glb',$matureWalkSha),@('models/navigation-policy.json',$navigationWalkSha))) {
            if ((Get-FileHash -LiteralPath (Join-Path $stage $pair[0]) -Algorithm SHA256).Hash -ne $pair[1]) {
                throw '试用散步的真实模型或导航权重已变更。'
            }
        }
        $walkingMarker = @{ version=1; profile='r18-flow-ground-walk'; chibiSha256=$combinedSha; matureSha256=$matureWalkSha; navigationSha256=$navigationWalkSha } | ConvertTo-Json -Compress
        [IO.File]::WriteAllText((Join-Path $stage 'models/walking-profile.json'), $walkingMarker, [Text.UTF8Encoding]::new($false))
    }
    if ($ReviewedQuietIdle) {
        $idleMarker=if ($paintedQuiet) {
            @{ version=2; profile='q-rear-paint-quiet-30hz-trial'; chibiSha256=$combinedSha; chartSha256=$rearHairSha } | ConvertTo-Json -Compress
        } else {
            @{ version=1; profile='q-quiet-30hz'; chibiSha256=$combinedSha } | ConvertTo-Json -Compress
        }
        [IO.File]::WriteAllText((Join-Path $stage 'models/idle-profile.json'), $idleMarker, [Text.UTF8Encoding]::new($false))
    }
    if ($ReviewedRearHair) {
        $stagedChart = Join-Path $stage 'models/q-rear-34-35.png'
        if ((Get-Item -LiteralPath $stagedChart).Length -ne 171977 -or (Get-FileHash -LiteralPath $stagedChart -Algorithm SHA256).Hash -ne $rearHairSha) { throw '打包后的后发实际图不符。' }
    }
    if ($hasJetsonConfig) {
        # Credentials are copied locally without displaying their contents.
        [System.IO.File]::Copy($jetsonConfig, (Join-Path $stage 'aqua-jetson.json'), $false)
    }

    $deviceNote = if ($IsolatedPreview) { '独立预览：聊天、设置与 WebView 数据独立保存，不注册全局快捷键，不连接私人设备。' } elseif ($WithoutDeviceConfig) { '这个离线预览未附带设备配置；本机交互可直接使用。' } elseif ($hasJetsonConfig) { '此包包含本机设备设置。' } else { '此包没有附带设备设置。' }
    $toyNote = if ($IsolatedPreview) { '5. 她空闲站稳时，鼠标停在角色身上，点「动作」→「放个浮泡」。再次放置会尝试换手；在她碰到前点「把浮泡拨开」，她会收手。示范成功后把鼠标移开，白天气力充足时，她也可能在自己散步、站稳之后再玩一次。读书时单击露出的左侧或右侧袖身，她会看你一眼，再低头续读；双击打开聊天。' } else { '' }
    $expressionNote = if ($ReviewedChibiExpression -or $ReviewedCombinedChibi) { 'Q 版眨眼和说话时手能继续托书、伸向玩具。她落地站稳后，打开角色身边的动作菜单，点「小桌边歇会儿」，会在一张独立蓝金小桌上搭手；点「收起小桌」、摸她或打开聊天可打断。常规版不显示这张小桌。' } else { '' }
    $modelNote = if ($ReviewedCombinedChibi) { 'Q 版采用整身试衣件，尾腹、双叶中央凹口和后裙已经合并；坐读时前裙仍会翻起。常规版保持原模型。' } else { "两种形态沿用 $milestone 工程模型。" }
    if ($ReviewedRearHair) { $modelNote += 'Q 后冠仅两束使用复核绘制；需要原配色时以 Aqua.exe --classic-paint 启动。' }
    $trialHints = @(
        if ($ReviewedWalkingProfile) { '散步：在角色身边的动作菜单点「散步」。Q 版抬步时前裙保持覆盖，常规版按两条腿各自的步幅换脚；到点后沿原方向停住。' }
        if ($ReviewedRearHair) { '后发：Q 版的两束后发已重绘。对照原来的绘制，可在程序目录运行 .\Aqua.exe --classic-paint。' }
        if ($ReviewedQuietIdle) { '静息绘制：Q 版在无人靠近并安静站稳时减少重绘，触碰时恢复。需要原刷新方式，可在程序目录运行 .\Aqua.exe --full-rate。' }
    ) -join [Environment]::NewLine
    $instructions = @"
Aqua Avatar 本机运行包
仓库版本 $version

1. 保持 Aqua.exe 和 models 文件夹的目录结构，双击 Aqua.exe 启动。$deviceNote
2. 需要 Windows 和已安装的 WebView2 Runtime。通过程序内的互动设置管理自主移动和 Jetson。
3. $modelNote$expressionNote
4. 本包仅供本机使用，包含未发布的模型和本地权重。请勿上传或公开分发。
$toyNote
$trialHints
记忆卡：在聊天气泡展开「记忆」，点已有卡片的「修改」，可原地保存或取消。未发送的聊天草稿会保留。连接模型的宿主在 30 张卡存满后，仍可发送文字或单张图片；超过本轮预算时按当前文字选择相关卡。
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

if ($TrialOnly) {
    # Research builds keep the owner-tested stable ZIP and the everyday installation untouched.
    # The individual native verifier consumes this exact versioned package directly.
    Write-Host "隔离研究样件：$delivery（已有试用 ZIP 未更改）。"
    return
}
if ($IsolatedPreview) {
    # The output ZIP is the one stable local distribution name; the commit directory stays available for rollback.
    $zip = Join-Path $deliveriesRoot 'Aqua-Desktop-Preview.zip'
    $tmpZip = Join-Path $deliveriesRoot ('.preview-' + [guid]::NewGuid().ToString('N') + '.zip')
    # The versioned candidate remains available for diagnosis if verification fails; never replace the last working ZIP in that case.
    & python (Join-Path $PSScriptRoot 'tests/bubble_geometry_host.py') --package (Join-Path $delivery 'Aqua.exe')
    if ($LASTEXITCODE -ne 0) { throw '隔离预览未通过实际可执行文件验收，已有压缩包保持不动。' }
    & python (Join-Path $PSScriptRoot 'tests/bubble_geometry_host.py') --package (Join-Path $delivery 'Aqua.exe') --test-package-air-ball --with-own-hand-journey --system-renderer
    if ($LASTEXITCODE -ne 0) { throw '两个形态的原包模型没有通过手拨浮泡与散步后主动玩耍验收，已有压缩包保持不动。' }
    & python (Join-Path $PSScriptRoot 'tests/bubble_geometry_host.py') --package (Join-Path $delivery 'Aqua.exe') --test-package-body --system-renderer
    if ($LASTEXITCODE -ne 0) { throw '隔离包轻触双侧、持书与单双击复验未通过，已有压缩包保持不动。' }
    & python (Join-Path $PSScriptRoot 'tests/bubble_geometry_host.py') --package (Join-Path $delivery 'Aqua.exe') --test-package-editor --system-renderer
    if ($LASTEXITCODE -ne 0) { throw '隔离包鼠标穿透与失效恢复未通过，已有压缩包保持不动。' }
    & python (Join-Path $PSScriptRoot 'tests/bubble_geometry_host.py') --package (Join-Path $delivery 'Aqua.exe') --test-package-memory-edit --system-renderer
    if ($LASTEXITCODE -ne 0) { throw '隔离包未通过记忆卡保存、重开或满卡后的真实气泡对话验收，已有压缩包保持不动。' }
    if ($ReviewedChibiExpression -or $ReviewedCombinedChibi) {
        # Packaging repeats the real menu, movie and release gates. A previously selected demonstration keeps its source file.
        $deskArguments = @((Join-Path $PSScriptRoot 'tests/bubble_geometry_host.py'), '--package', (Join-Path $delivery 'Aqua.exe'), '--test-package-desk', '--system-renderer')
        $deskEvidence = 'packaged'
        if ($ReviewedCombinedChibi) {
            # Only the Python harness knows which evidence to expect; Aqua uses its ordinary package admission.
            $deskArguments += '--expect-combined-q-desk-package'
            $deskEvidence = 'packaged-combined-q'
            if ($ReviewedRearHair) { $deskArguments += @('--expect-rear-hair','painted') }
        }
        $selectedDeskMovie = Join-Path $repoRoot ".local/reviews/runtime/own-desk/$deskEvidence/Aqua-own-desk.mp4"
        if (Test-Path -LiteralPath $selectedDeskMovie -PathType Leaf) { $deskArguments += '--transient-desk-evidence' }
        & python @deskArguments
        if ($LASTEXITCODE -ne 0) { throw '隔离包中的小桌、实际接触或可中断性未通过，保留已有压缩包。' }
    }
    if ($ReviewedWalkingProfile) {
        foreach ($form in @('chibi','mature')) {
            foreach ($mirror in @($false,$true)) {
                $walkArguments = @((Join-Path $PSScriptRoot 'tests/native_walk_host.py'), '--exe', (Join-Path $delivery 'Aqua.exe'), '--form', $form, '--mode', 'package', '--system-renderer')
                if ($mirror) { $walkArguments += '--mirror' }
                if ($ReviewedRearHair) { $walkArguments += @('--expect-rear-hair', $(if ($form -eq 'chibi') {'painted'} else {'absent'})) }
                if ($form -eq 'chibi' -and !$mirror) { $walkArguments += '--desk-handoff' }
                & python @walkArguments
                if ($LASTEXITCODE -ne 0) { throw '普通试用散步或小桌回归未通过，已有压缩包保持不动。' }
            }
        }
    }
    if ($ReviewedRearHair) {
        # Roll back color only while the very same original desk/walking profile remains admitted.
        & python (Join-Path $PSScriptRoot 'tests/bubble_geometry_host.py') --package (Join-Path $delivery 'Aqua.exe') --test-package-desk --system-renderer --expect-combined-q-desk-package --transient-desk-evidence --classic-paint --expect-rear-hair classic
        if ($LASTEXITCODE -ne 0) { throw '原配色回滚未通过原小桌入口。' }
        & python (Join-Path $PSScriptRoot 'tests/native_walk_host.py') --exe (Join-Path $delivery 'Aqua.exe') --form chibi --mode package --system-renderer --classic-paint --expect-rear-hair classic
        if ($LASTEXITCODE -ne 0) { throw '原配色回滚未通过普通散步/源表面验收。' }
    }
    if ($paintedQuiet) {
        # Compare the one staged executable with its own --full-rate rollback, never an earlier build.
        $runtime = Join-Path $repoRoot '.local/reviews/runtime'
        $pairDir = Join-Path $runtime ("$folder-painted-idle")
        [IO.Directory]::CreateDirectory($pairDir) | Out-Null
        foreach ($mode in @('active','rollback')) {
            $log = Join-Path $pairDir ($mode + '.log')
            & python (Join-Path $PSScriptRoot 'tests/bubble_geometry_host.py') --package (Join-Path $delivery 'Aqua.exe') --system-renderer --test-package-idle-profile $mode --expect-rear-hair-idle-trial *> $log
            if ($LASTEXITCODE -ne 0) { throw "同一后发材质的静息/回滚验收未通过：$log。现有压缩包保持原样。" }
            [IO.File]::Copy((Join-Path $runtime ("desktop-idle-package-$mode.json")), (Join-Path $pairDir ($mode + '.json')), $false)
        }
        & python -B (Join-Path $PSScriptRoot 'tests/rear_hair_review.py') (Join-Path $pairDir 'active.json') (Join-Path $pairDir 'rollback.json')
        if ($LASTEXITCODE -ne 0) { throw '同窗材质或静息 CPU / 绘制对照未通过，保留已有压缩包。' }
    }
    $items = @('Aqua.exe','models','README.txt') | ForEach-Object { Join-Path $delivery $_ }
    try {
        Compress-Archive -LiteralPath $items -DestinationPath $tmpZip -CompressionLevel Optimal
        Add-Type -AssemblyName System.IO.Compression.FileSystem
        $archive = [IO.Compression.ZipFile]::OpenRead($tmpZip)
        try {
            $entries = @($archive.Entries | Where-Object { $_.Name.Length -ne 0 })
            $expected = @('Aqua.exe', 'README.txt', 'models/chibi.glb', 'models/mature.glb', 'models/navigation-policy.json')
            if ($ReviewedCombinedChibi) { $expected += 'models/desk-profile.json' }
            if ($ReviewedWalkingProfile) { $expected += 'models/walking-profile.json' }
            if ($ReviewedQuietIdle) { $expected += 'models/idle-profile.json' }
            if ($ReviewedRearHair) { $expected += 'models/q-rear-34-35.png' }
            $actual = @($entries | ForEach-Object { $_.FullName.Replace('\', '/') })
            if ($entries.Count -ne $expected.Count -or (Compare-Object $expected $actual)) { throw '压缩包文件列表与离线预览清单不一致。' }
            foreach ($entry in $entries) {
                $localFile = Join-Path $delivery $entry.FullName
                if ($entry.Length -ne (Get-Item -LiteralPath $localFile).Length) { throw '包内文件不完整。' }
            }
        } finally { $archive.Dispose() }
        if ([IO.File]::Exists($zip)) { [IO.File]::Replace($tmpZip, $zip, [System.Management.Automation.Language.NullString]::Value) }
        else { [IO.File]::Move($tmpZip, $zip) }
    } finally {
        if ([IO.File]::Exists($tmpZip)) { [IO.File]::Delete($tmpZip) }
    }
    Write-Host "本地试用压缩包：$zip"
}
Write-Host "本地运行包已生成：$delivery"
