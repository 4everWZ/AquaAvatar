#requires -Version 5.1
param([switch]$WithoutDeviceConfig, [switch]$IsolatedPreview, [switch]$ReviewedChibiExpression, [switch]$ReviewedCombinedChibi, [switch]$ReviewedWalkingProfile, [switch]$ReviewedQuietIdle, [switch]$ReviewedRearHair, [switch]$RearHairQuietIdleTrial, [switch]$RoundedMatureContact, [switch]$ReviewedMatureFloorRest, [switch]$ReviewedMatureHeelSupport, [switch]$TrialOnly, [switch]$VerifyCandidate, [switch]$PromoteCandidate, [switch]$Rollback, [switch]$RecoverPreview)
Set-StrictMode -Version Latest
$ErrorActionPreference = 'Stop'
if ($ReviewedQuietIdle -and !($IsolatedPreview -and $ReviewedCombinedChibi -and $ReviewedWalkingProfile)) { throw 'Quiet idle requires the reviewed isolated Q walking package.' }
if ($RearHairQuietIdleTrial -and !($TrialOnly -and $ReviewedRearHair -and $ReviewedQuietIdle -and $ReviewedCombinedChibi -and $ReviewedWalkingProfile -and $IsolatedPreview)) { throw 'Combined rear paint / quiet idle is an explicit isolated research package only.' }
if ($ReviewedMatureHeelSupport -and !($IsolatedPreview -and $RoundedMatureContact -and $ReviewedMatureFloorRest)) { throw '新鞋跟组合须配套圆梢和地坐完整验收。' }
if ($ReviewedMatureFloorRest -and !$RoundedMatureContact) { throw '常规版地坐裁片只可使用已复核的本机圆梢组合。' }
if ($RoundedMatureContact -and !($IsolatedPreview -and $ReviewedCombinedChibi -and $ReviewedWalkingProfile -and $ReviewedQuietIdle -and $ReviewedRearHair -and !$RearHairQuietIdleTrial)) { throw '圆梢常规版只能配套其独立复验的整身、后发、散步与静息模型组合。' }
# The two ordinary flags together select the measured same-model/texture variant.
# Single-option packages keep their original gate; an explicit study stays private.
$paintedQuiet = $ReviewedRearHair -and $ReviewedQuietIdle -and (!$TrialOnly -or $RearHairQuietIdleTrial -or $RoundedMatureContact)
if ($TrialOnly -and !$IsolatedPreview) { throw 'TrialOnly requires the isolated preview package.' }


# Resolve the repository once; no user-supplied package paths.
$repoRoot=(Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '../..')).ProviderPath
. (Join-Path $PSScriptRoot 'preview-delivery.ps1')
$actionCount=@(@($VerifyCandidate,$PromoteCandidate,$Rollback,$RecoverPreview)|Where-Object{$_}).Count
if($actionCount -gt 1){throw '一次只允许一个独立验收、晋级、回滚或恢复动作。'}
if($actionCount -and ($IsolatedPreview -or $TrialOnly -or $WithoutDeviceConfig -or $ReviewedChibiExpression -or $ReviewedCombinedChibi -or $ReviewedWalkingProfile -or $ReviewedQuietIdle -or $ReviewedRearHair -or $RearHairQuietIdleTrial -or $RoundedMatureContact -or $ReviewedMatureFloorRest -or $ReviewedMatureHeelSupport)){throw '候选验收与晋级使用候选现有清单，不接受新的构建选项。'}
function Test-ExistingPreviewCandidate($Context) {
    Assert-NoPreviewTransaction $Context
    $bundle=Read-PreviewBundle $Context 'candidate-preview'
    if($bundle.Data.kind -ne 'release'){throw 'TrialOnly 样件只能作研究对照；须重新生成可发布候选。'}
    if($bundle.Data.state -eq 'accepted'){Write-Host "此候选已通过完整验收：$($bundle.Path)。现行入口未更改。";return}
    Assert-PreviewIdle $Context @($bundle)
    $delivery=$bundle.Path
    $ReviewedChibiExpression=$bundle.Data.flags.ReviewedChibiExpression
    $ReviewedCombinedChibi=$bundle.Data.flags.ReviewedCombinedChibi
    $ReviewedWalkingProfile=$bundle.Data.flags.ReviewedWalkingProfile
    $ReviewedQuietIdle=$bundle.Data.flags.ReviewedQuietIdle
    $ReviewedRearHair=$bundle.Data.flags.ReviewedRearHair
    $paintedQuiet=$ReviewedRearHair -and $ReviewedQuietIdle
    $rounded=Test-PreviewRoundedContact $bundle.Data.flags
    $matureFloor=Test-PreviewMatureFloor $bundle.Data.flags
    $heel=Test-PreviewMatureHeelSupport $bundle.Data.flags
    $heelExpectation=@(); if($heel){$heelExpectation+='--expect-mature-heel-support'}
    $verification=New-PreviewVerification $Context $bundle $repoRoot
    $verificationId=$verification.Data.verificationId
    # One existing gate, true ordinary paths on the same sealed candidate. The older
    # fixed-action verifier does not prove ordinary startup, layout, or
    # non-bottom walking. Give every actual attempt its own evidence leaf so a
    # failed retry cannot reuse or overwrite the preceding capture.
    $ordinaryEvidence=Join-Path $repoRoot ('.local/reviews/runtime/native-package-'+$bundle.Data.version+'-'+$verificationId+'-ordinary-'+[guid]::NewGuid().ToString('N'))
    $ordinaryLayoutArguments=@('-B',(Join-Path $PSScriptRoot 'tests/ordinary_presence_host.py'),'--package',(Join-Path $delivery 'Aqua.exe'),'--output',$ordinaryEvidence,'--with-window-layout','--observe-seconds','5')
    # The existing ordinary stroll observer requires the exact contact-phase
    # runtime and its submitted source-support chart. Legacy-model packages
    # still test ordinary independent sizes and actual side reach.
    if($rounded){$ordinaryLayoutArguments+='--with-local-stroll'}
    $ordinaryLayoutArguments += $heelExpectation
    $ordinaryFunctionEvidence=Join-Path $ordinaryEvidence 'local-functions'
    $ordinaryFunctionArguments=@('-B',(Join-Path $PSScriptRoot 'tests/ordinary_presence_host.py'),'--package',(Join-Path $delivery 'Aqua.exe'),'--output',$ordinaryFunctionEvidence,'--with-local-functions','--observe-seconds','5')
    $ordinaryPlayEvidence=Join-Path $ordinaryEvidence 'local-play-q'
    $ordinaryReadingEvidence=Join-Path $ordinaryEvidence 'local-reading-mature'
    $ordinaryPlayArguments=@('-B',(Join-Path $PSScriptRoot 'tests/ordinary_presence_host.py'),'--package',(Join-Path $delivery 'Aqua.exe'),'--output',$ordinaryPlayEvidence,'--with-local-play','--observe-seconds','5')
    $ordinaryReadingArguments=@('-B',(Join-Path $PSScriptRoot 'tests/ordinary_presence_host.py'),'--package',(Join-Path $delivery 'Aqua.exe'),'--output',$ordinaryReadingEvidence,'--with-local-play','--mature-reading-only','--observe-seconds','5')
    Invoke-PreviewVerificationGate $verification @('native-package') {
        & python (Join-Path $PSScriptRoot 'tests/bubble_geometry_host.py') --package (Join-Path $delivery 'Aqua.exe') | Out-Host
        if ($LASTEXITCODE -ne 0) { throw '隔离预览未通过实际可执行文件验收，现行入口保持不动。' }
        & python @ordinaryLayoutArguments | Out-Host
        if ($LASTEXITCODE -ne 0) { throw "普通零参数实际窗口布局或适用的非底边走停未通过：$ordinaryEvidence。现行入口保持不动。" }
        & python @ordinaryFunctionArguments | Out-Host
        if ($LASTEXITCODE -ne 0) { throw "普通本地气泡、生活设置与赠书纵切未通过：$ordinaryFunctionEvidence。现行入口保持不动。" }
        # Same reviewed ordinary capability family; the observer checks actual
        # read preparation/held book and play ownership. Content progress and
        # a physical fluke hit remain distinct, unclaimed capabilities.
        if ($rounded) {
            & python @ordinaryPlayArguments | Out-Host
            if ($LASTEXITCODE -ne 0) { throw "普通 Q 持书、珠与浮泡动作未通过：$ordinaryPlayEvidence。现行入口保持不动。" }
            & python @ordinaryReadingArguments | Out-Host
            if ($LASTEXITCODE -ne 0) { throw "普通常规版站读和同书恢复未通过：$ordinaryReadingEvidence。现行入口保持不动。" }
        }
        $LASTEXITCODE
    }
    if ($ReviewedChibiExpression -or $ReviewedCombinedChibi) {
        # Packaging repeats the real menu, movie and release gates. A previously selected demonstration keeps its source file.
        $deskArguments = @((Join-Path $PSScriptRoot 'tests/bubble_geometry_host.py'), '--package', (Join-Path $delivery 'Aqua.exe'), '--test-package-desk', '--system-renderer')
        $deskEvidence = 'packaged'
        if ($ReviewedCombinedChibi) {
            # Only the Python harness knows which evidence to expect; Aqua uses its ordinary package admission.
            $deskArguments += '--expect-combined-q-desk-package'
            $deskEvidence = 'packaged-combined-q'
            if ($ReviewedRearHair) { $deskArguments += @('--expect-rear-hair','painted') }
            if ($rounded) { $deskArguments += '--expect-rounded-desk-model' }
            $deskArguments += $heelExpectation
        }
        $selectedDeskMovie = Join-Path $repoRoot ".local/reviews/runtime/own-desk/$deskEvidence/Aqua-own-desk.mp4"
        if (Test-Path -LiteralPath $selectedDeskMovie -PathType Leaf) { $deskArguments += '--transient-desk-evidence' }
        Invoke-PreviewVerificationGate $verification @('desk') {
            & python @deskArguments | Out-Host
            if ($LASTEXITCODE -ne 0) { throw '隔离包中的小桌、实际接触或可中断性未通过，保留现行入口。' }
            $LASTEXITCODE
        }
    }
    Invoke-PreviewVerificationGate $verification @('air-ball-journey') {
        & python (Join-Path $PSScriptRoot 'tests/bubble_geometry_host.py') --package (Join-Path $delivery 'Aqua.exe') --test-package-air-ball --with-own-hand-journey --system-renderer | Out-Host
        if ($LASTEXITCODE -ne 0) { throw '两个形态的原包模型没有通过手拨浮泡与散步后主动玩耍验收，现行入口保持不动。' }
        $LASTEXITCODE
    }
    Invoke-PreviewVerificationGate $verification @('body-contact') {
        & python (Join-Path $PSScriptRoot 'tests/bubble_geometry_host.py') --package (Join-Path $delivery 'Aqua.exe') --test-package-body --system-renderer | Out-Host
        if ($LASTEXITCODE -ne 0) { throw '隔离包轻触双侧、持书与单双击复验未通过，现行入口保持不动。' }
        $LASTEXITCODE
    }
    if($rounded){
        Invoke-PreviewVerificationGate $verification @('anatomical-contact') {
            & python (Join-Path $PSScriptRoot 'tests/bubble_geometry_host.py') --package (Join-Path $delivery 'Aqua.exe') --test-package-body --with-anatomical-touch --with-anatomical-live-path --expect-foot-anatomical --system-renderer | Out-Host
            if($LASTEXITCODE -ne 0){throw '普通包中的脸、鳍耳、躯干、左右鞋或持书触碰场景未通过。'}
            $LASTEXITCODE
        }
    }
    if ($matureFloor) {
        Invoke-PreviewVerificationGate $verification @('mature-floor-sit') {
            & python (Join-Path $PSScriptRoot 'tests/bubble_geometry_host.py') --package (Join-Path $delivery 'Aqua.exe') --test-package-resource --with-awake-sit --with-floor-sit --expect-mature-floor-rest --system-renderer @heelExpectation | Out-Host
            if ($LASTEXITCODE -ne 0) { throw '两形态普通地坐、起身、醒来及持书交接未通过。' }
            $LASTEXITCODE
        }
        Invoke-PreviewVerificationGate $verification @('anatomical-passive') {
            & python (Join-Path $PSScriptRoot 'tests/bubble_geometry_host.py') --package (Join-Path $delivery 'Aqua.exe') --test-package-body --with-anatomical-touch --with-anatomical-live-path --with-anatomical-passive-path --with-anatomical-passive-browser-input --system-renderer | Out-Host
            if ($LASTEXITCODE -ne 0) { throw '两形态普通渲染下的停留、轻揉、阻断或持书未通过。' }
            $LASTEXITCODE
        }
    }
    if(Test-PreviewCourtesyVisits $bundle.Data.flags){
        # Same sealed EXE: real local pointer + read handoff, then zero flags and
        # no cursor injection across Q/M/Q. An unavailable desktop pointer stays absent.
        Invoke-PreviewVerificationGate $verification @('courtesy-visit') {
            $exe=Join-Path $delivery 'Aqua.exe'
            $evidence=Join-Path $repoRoot ('.local/reviews/motion-acquisition/q-courtesy/native/'+$bundle.Data.version+'/ordinary')
            & python -B (Join-Path $PSScriptRoot 'tests/bubble_geometry_host.py') --package $exe --test-package-body --with-anatomical-touch --with-anatomical-live-path --with-anatomical-passive-path --with-anatomical-passive-browser-input --with-q-courtesy --system-renderer | Out-Host
            if($LASTEXITCODE -ne 0){throw '真实窗口来访、地面支撑或持书接管未通过。'}
            & python -B (Join-Path $PSScriptRoot 'tests/ordinary_presence_host.py') --package $exe --output $evidence --with-q-courtesy-binding --observe-seconds 5 @heelExpectation | Out-Host
            if($LASTEXITCODE -ne 0){throw '普通零参数入口的模型切换、静息或输入缺失时的守门未通过。'}
            $LASTEXITCODE
        }
    }
    Invoke-PreviewVerificationGate $verification @('editor-routing') {
        & python (Join-Path $PSScriptRoot 'tests/bubble_geometry_host.py') --package (Join-Path $delivery 'Aqua.exe') --test-package-editor --system-renderer | Out-Host
        if ($LASTEXITCODE -ne 0) { throw '隔离包鼠标穿透与失效恢复未通过，现行入口保持不动。' }
        $LASTEXITCODE
    }
    Invoke-PreviewVerificationGate $verification @('memory-edit') {
        & python (Join-Path $PSScriptRoot 'tests/bubble_geometry_host.py') --package (Join-Path $delivery 'Aqua.exe') --test-package-memory-edit --system-renderer | Out-Host
        if ($LASTEXITCODE -ne 0) { throw '隔离包未通过记忆卡保存、重开或满卡后的真实气泡对话验收，现行入口保持不动。' }
        $LASTEXITCODE
    }
    if ($ReviewedWalkingProfile) {
        foreach ($form in @('chibi','mature')) {
            foreach ($mirror in @($false,$true)) {
                $walkArguments = @((Join-Path $PSScriptRoot 'tests/native_walk_host.py'), '--exe', (Join-Path $delivery 'Aqua.exe'), '--form', $form, '--mode', 'package', '--system-renderer')
                if ($mirror) { $walkArguments += '--mirror' }
                if ($rounded) {
                    $walkArguments += @('--expect-contact-phase',$(if($heel){'heel-support-mature'}else{'rounded-mature'}))
                    # Right-to-left also exercises the actual production RAF and physical window placement, without a second replay.
                    if ($mirror -or ($heel -and $form -eq 'mature')) { $walkArguments += @('--raf-mode','legacy') }
                    if ($heel -and $form -eq 'mature') { $walkArguments += '--with-shoe-material' }
                }
                if ($ReviewedRearHair -and !($rounded -and $mirror) -and !($heel -and $form -eq 'mature')) { $walkArguments += @('--expect-rear-hair', $(if ($form -eq 'chibi') {'painted'} else {'absent'})) }
                if ($form -eq 'chibi' -and !$mirror) { $walkArguments += '--desk-handoff' }
                Invoke-PreviewVerificationGate $verification @(('walk-'+$form+$(if($mirror){'-mirror'}else{''}))) {
                    & python @walkArguments | Out-Host
                    if ($LASTEXITCODE -ne 0) { throw '普通试用散步或小桌回归未通过，现行入口保持不动。' }
                    $LASTEXITCODE
                }
            }
        }
    }
    if ($ReviewedRearHair) {
        # Roll back color only while the very same original desk/walking profile remains admitted.
        $classicDesk=@((Join-Path $PSScriptRoot 'tests/bubble_geometry_host.py'),'--package',(Join-Path $delivery 'Aqua.exe'),'--test-package-desk','--system-renderer','--expect-combined-q-desk-package','--transient-desk-evidence','--classic-paint','--expect-rear-hair','classic')
        if($rounded){$classicDesk+='--expect-rounded-desk-model'}
        $classicDesk += $heelExpectation
        Invoke-PreviewVerificationGate $verification @('classic-desk') {
            & python @classicDesk | Out-Host
            if ($LASTEXITCODE -ne 0) { throw '原配色回滚未通过原小桌入口。' }
            $LASTEXITCODE
        }
        $classicWalk=@((Join-Path $PSScriptRoot 'tests/native_walk_host.py'),'--exe',(Join-Path $delivery 'Aqua.exe'),'--form','chibi','--mode','package','--system-renderer','--classic-paint','--expect-rear-hair','classic')
        if($rounded){$classicWalk+=@('--expect-contact-phase',$(if($heel){'heel-support-mature'}else{'rounded-mature'}))}
        Invoke-PreviewVerificationGate $verification @('classic-walk') {
            & python @classicWalk | Out-Host
            if ($LASTEXITCODE -ne 0) { throw '原配色回滚未通过普通散步/源表面验收。' }
            $LASTEXITCODE
        }
    }
    if ($paintedQuiet) {
        Invoke-PreviewVerificationGate $verification @('idle-active','idle-rollback','idle-pair') {
            # Never resume individual modes or compare against an earlier attempt.
            $runtime = Join-Path $repoRoot '.local/reviews/runtime'
            $pairDir = Initialize-PreviewIdlePairDirectory $runtime $bundle.Data.version $verificationId
            foreach ($mode in @('active','rollback')) {
                $log = Join-Path $pairDir ($mode + '.log')
                $idleArgs=@((Join-Path $PSScriptRoot 'tests/bubble_geometry_host.py'),'--package',(Join-Path $delivery 'Aqua.exe'),'--system-renderer','--test-package-idle-profile',$mode,'--expect-rear-hair-idle-trial')
                if($rounded){$idleArgs+='--expect-rounded-dual-idle-profile'}
                $idleArgs += $heelExpectation
                $sourceReport=Join-Path $runtime ("desktop-idle-package-$mode.json")
                $oldReport=Get-PreviewVerificationFile $sourceReport
                $oldTime=if($oldReport){$oldReport.LastWriteTimeUtc}else{[DateTime]::MinValue}
                $started=[DateTime]::UtcNow
                & python @idleArgs *> $log
                if ($LASTEXITCODE -ne 0) { throw "同一后发材质的静息/回滚验收未通过：$log。现行入口保持原样。" }
                $fresh=Assert-PreviewRegularFile $sourceReport
                if($fresh.LastWriteTimeUtc -le $oldTime -or $fresh.LastWriteTimeUtc -lt $started.AddSeconds(-2)){throw '静息命令未写入本次真实证据。'}
                [IO.File]::Copy($fresh.FullName, (Join-Path $pairDir ($mode + '.json')), $false)
            }
            & python -B (Join-Path $PSScriptRoot 'tests/rear_hair_review.py') (Join-Path $pairDir 'active.json') (Join-Path $pairDir 'rollback.json') | Out-Host
            if ($LASTEXITCODE -ne 0) { throw '同窗材质或静息 CPU / 绘制对照未通过，保留现行入口。' }
            $LASTEXITCODE
        }
    }

    Complete-PreviewVerification $verification
    Write-Host "该候选通过完整原生验收：$delivery；请单独执行 -PromoteCandidate，现行入口未更改。"
}
$previewLock=$null
try{
    if($IsolatedPreview -or $actionCount){
        $local=Assert-PreviewDirectory (Join-Path $repoRoot '.local')
        $root=Join-Path $local 'deliveries'
        if(@(Get-ChildItem -LiteralPath $local -Force|Where-Object{$_.Name -ieq 'deliveries'}).Count -eq 0){[IO.Directory]::CreateDirectory($root)|Out-Null}
        $previewContext=New-PreviewLifecycle $root
        $previewLock=Enter-PreviewLock $previewContext
        if($RecoverPreview){Write-Host (Repair-PreviewTransaction $previewContext);return}
        if($VerifyCandidate){Test-ExistingPreviewCandidate $previewContext;return}
        if($PromoteCandidate){Promote-PreviewCandidate $previewContext;Write-Host ("现行本地入口："+(Join-Path $root 'current/Aqua.exe'));return}
        if($Rollback){Invoke-PreviewRollback $previewContext;Write-Host ("已回滚本地入口："+(Join-Path $root 'current/Aqua.exe'));return}
        Assert-NoPreviewTransaction $previewContext
    }
# Resolve all paths from this script, independently of the caller's location.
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
# The author-reviewed source catalog is the single package/host/render identity table.
$rigCatalog = Get-Content -Raw -LiteralPath (Join-Path $repoRoot 'assets/rig-profiles.json') | ConvertFrom-Json
if($rigCatalog.schema -ne 1){throw 'Unknown rig catalog schema.'}
$walkName=if($ReviewedMatureHeelSupport){'r18-contact-phase-mature-heel-support'}elseif($RoundedMatureContact){'r18-contact-phase-mature-rounded'}else{'r18-flow-ground-walk'}
$walkSpec=@($rigCatalog.profiles|Where-Object id -eq $walkName)
if($walkSpec.Count -ne 1){throw 'Unknown walking profile in the rig catalog.'}
$qSpec=$rigCatalog.sources.PSObject.Properties[$walkSpec[0].models.chibi].Value
$mSpec=$rigCatalog.sources.PSObject.Properties[$walkSpec[0].models.mature].Value
$walkVersion=$walkSpec[0].version
$combinedSha=$qSpec.sha256
$matureWalkSha=$mSpec.sha256
$navigationWalkSha=$rigCatalog.navigation.sha256
$matureSource = ".local/models/mature_milestones/$milestone/aqua_mature_$milestone.glb"
if($RoundedMatureContact){
    $matureSource = '.local/reviews/volume-graft/tail-tip-rounding/planform-pass/mature-rounded-candidate.glb'
    if($ReviewedMatureHeelSupport){
        $matureSource='.local/reviews/ground-walk/ordinary-raf/mature-sole-diagnostic/mature-heel-post-candidate.glb'
    }
    $matureInfo=Assert-PreviewRegularFile (Join-Path $repoRoot $matureSource)
    if($matureInfo.Length -ne $mSpec.bytes -or (Get-FileHash -LiteralPath $matureInfo.FullName -Algorithm SHA256).Hash -ne $matureWalkSha){throw 'Selected Mature source does not match the author-reviewed package.'}
}
if ($ReviewedWalkingProfile -and (!$ReviewedCombinedChibi -or !$IsolatedPreview -or $milestone -ne 'r18_flow')) {
    throw '普通实足散步仅用于已复验的整身 Q 与 r18_flow 常规独立试用包。'
}
# Local art sidecar only. Require the already independently reviewed original models and walking package.
if ($ReviewedRearHair -and (!$IsolatedPreview -or !$ReviewedCombinedChibi -or !$ReviewedWalkingProfile)) {
    throw '后发绘制只用于已复核整身 Q 与普通散步的隔离试用包。'
}
$floorRestFile = '.local/reviews/volume-graft/ground-sit/mature-floor-rest-b90.chart.json'
$floorRestSha = '7314ba7c7230f072771826b111756691038aeb014ead2686739d603cd9700a59'
if ($ReviewedMatureFloorRest) {
    $floorInfo=Assert-PreviewRegularFile (Join-Path $repoRoot $floorRestFile)
    if ($floorInfo.Length -ne 394888 -or (Get-FileHash -LiteralPath $floorInfo.FullName -Algorithm SHA256).Hash -ne $floorRestSha) { throw '常规版地坐裁片不匹配。' }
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
    @{ Source = $matureSource; Target = 'models/mature.glb' }
    @{ Source = '.local/models/navigation-policy.json'; Target = 'models/navigation-policy.json' }
)
if ($ReviewedMatureFloorRest) { $files += @{ Source = $floorRestFile; Target = 'models/mature-floor-rest.chart.json' } }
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
$folder = if ($IsolatedPreview) { 'candidate-preview' } else { $version }
$delivery = Join-Path $deliveriesRoot $folder
if (!$IsolatedPreview -and (Test-Path -LiteralPath $delivery)) { throw "本地版本 $version 已存在，保留原包。" }

# Prepare in a sibling directory. The final same-volume rename fails if
# another invocation has already installed this commit's delivery.
$stageName = '.stage-' + [guid]::NewGuid().ToString('N')
$stage = Join-Path $deliveriesRoot $stageName
if(@(Get-ChildItem -LiteralPath $deliveriesRoot -Force|Where-Object{$_.Name -ieq $stageName}).Count){throw '准备槽已存在。'}
[System.IO.Directory]::CreateDirectory($stage) | Out-Null
$null=Assert-PreviewDirectory $stage
try {
    [System.IO.Directory]::CreateDirectory((Join-Path $stage 'models')) | Out-Null
    foreach ($file in $files) {
        [System.IO.File]::Copy(
            (Join-Path $repoRoot $file.Source),
            (Join-Path $stage $file.Target),
            $false
        )
    }
    if ($ReviewedMatureFloorRest -and (Get-FileHash -LiteralPath (Join-Path $stage 'models/mature-floor-rest.chart.json') -Algorithm SHA256).Hash -ne $floorRestSha) { throw '暂存的地坐裁片已变更。' }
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
        $walkingMarker = @{ version=$walkVersion; profile=$walkName; chibiSha256=$combinedSha; matureSha256=$matureWalkSha; navigationSha256=$navigationWalkSha } | ConvertTo-Json -Compress
        [IO.File]::WriteAllText((Join-Path $stage 'models/walking-profile.json'), $walkingMarker, [Text.UTF8Encoding]::new($false))
    }
    if ($ReviewedQuietIdle) {
        $idleMarker=if($ReviewedMatureHeelSupport){
            @{version=5;profile='qm-quiet-30hz-mature-heel-support';chibiSha256=$combinedSha;matureSha256=$matureWalkSha;chartSha256=$rearHairSha} | ConvertTo-Json -Compress
        } elseif($RoundedMatureContact){
            @{version=4;profile='qm-quiet-30hz-mature-rounded';chibiSha256=$combinedSha;matureSha256=$matureWalkSha;chartSha256=$rearHairSha} | ConvertTo-Json -Compress
        } elseif ($paintedQuiet) {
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
    $modelNote = if ($ReviewedCombinedChibi) { 'Q 版采用整身试衣件，尾腹、双叶中央凹口和后裙已经合并。常规版保持原模型。' } else { "两种形态沿用 $milestone 工程模型。" }
    if ($RoundedMatureContact) { $modelNote=$modelNote.Replace('常规版保持原模型。','常规版保留原有衣身和骨架，两侧尾梢改为圆润的连续收边。') }
    if ($ReviewedMatureHeelSupport) { $modelNote += '常规版的鞋跟支柱采用实鞋面分区复核的落地几何。' }
    if ($ReviewedMatureFloorRest) { $modelNote += '两种形态清醒休息和小憩都直接坐地；读书或吃点心时双脚落地，道具随手。只有主动叫出小桌时才会出现桌面。' }
    if ($ReviewedRearHair) { $modelNote += 'Q 后冠仅两束使用复核绘制；需要原配色时以 Aqua.exe --classic-paint 启动。' }
    $trialHints = @(
        if ($ReviewedWalkingProfile) { '散步：在角色身边的动作菜单点「散步」。Q 版抬步时前裙保持覆盖，常规版按两条腿各自的步幅换脚；到点后沿原方向停住。' }
        if ($ReviewedRearHair) { '后发：Q 版的两束后发已重绘。对照原来的绘制，可在程序目录运行 .\Aqua.exe --classic-paint。' }
        if ($RoundedMatureContact) { '静息绘制：两种形态安静站稳时减少重绘，触碰立刻恢复正常绘制。对照原来的绘制可用 Aqua.exe --full-rate。' }
        elseif ($ReviewedQuietIdle) { '静息绘制：Q 版在无人靠近并安静站稳时减少重绘，触碰时恢复。需要原刷新方式，可在程序目录运行 .\Aqua.exe --full-rate。' }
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

    if ($IsolatedPreview) {
        $buildFlags=[pscustomobject]@{ReviewedChibiExpression=[bool]$ReviewedChibiExpression;ReviewedCombinedChibi=[bool]$ReviewedCombinedChibi;ReviewedWalkingProfile=[bool]$ReviewedWalkingProfile;ReviewedQuietIdle=[bool]$ReviewedQuietIdle;ReviewedRearHair=[bool]$ReviewedRearHair;RearHairQuietIdleTrial=[bool]$RearHairQuietIdleTrial}
        if($RoundedMatureContact){
            $buildFlags|Add-Member -NotePropertyName RoundedMatureContact -NotePropertyValue $true
            $buildFlags|Add-Member -NotePropertyName CourtesyVisits -NotePropertyValue $true
        }
        if($ReviewedMatureFloorRest){$buildFlags|Add-Member -NotePropertyName ReviewedMatureFloorRest -NotePropertyValue $true}
        if($ReviewedMatureHeelSupport){$buildFlags|Add-Member -NotePropertyName ReviewedMatureHeelSupport -NotePropertyValue $true}
        $null=New-PreviewSeal $previewContext $stageName $version.ToLowerInvariant() $buildFlags ([bool]$TrialOnly)
        Publish-PreviewCandidate $previewContext $stageName
    } else { [System.IO.Directory]::Move($stage, $delivery) }
} finally {
    if ((Test-Path -LiteralPath $stage -PathType Container) -and (!$IsolatedPreview -or !(Test-Path -LiteralPath (Join-Path $deliveriesRoot '.preview-transaction.json')))) {
        # Resolve and confirm the one staging directory before deleting it.
        $resolvedStage = (Resolve-Path -LiteralPath $stage).ProviderPath
        $parent = [System.IO.Path]::GetDirectoryName($resolvedStage)
        $name = [System.IO.Path]::GetFileName($resolvedStage)
        if ($parent -eq $deliveriesRoot -and $name -eq $stageName) {
            $null=Assert-PreviewDirectory $resolvedStage
            $top=@(Get-ChildItem -LiteralPath $resolvedStage -Force)
            $knownTop=@('Aqua.exe','README.txt','aqua-jetson.json','models','.aqua-preview.json')
            $knownModels=@('chibi.glb','mature.glb','navigation-policy.json','desk-profile.json','walking-profile.json','idle-profile.json','q-rear-34-35.png','mature-floor-rest.chart.json')
            $safe=$true
            foreach($entry in $top){
                if($entry.Name -cnotin $knownTop -or ($entry.Attributes -band [IO.FileAttributes]::ReparsePoint) -or ($entry.PSIsContainer -and $entry.Name -cne 'models')){$safe=$false;break}
                if($entry.Name -ceq 'models'){
                    if(!$entry.PSIsContainer){$safe=$false;break}
                    foreach($m in Get-ChildItem -LiteralPath $entry.FullName -Force){
                        if($m.Name -cnotin $knownModels -or $m.PSIsContainer -or ($m.Attributes -band [IO.FileAttributes]::ReparsePoint)){$safe=$false;break}
                    }
                }
            }
            if($safe){Remove-Item -LiteralPath $resolvedStage -Recurse -Force}
            else{Write-Warning "准备目录有未知文件或链接，保留供人工恢复：$resolvedStage"}
        }
    }
}

    if($IsolatedPreview){
        Write-Host "隔离候选：$delivery（现行入口及旧交付未更改）。"
        if(!$TrialOnly){Write-Host '下一步独立 -VerifyCandidate，确认后才 -PromoteCandidate。'}
    } else {Write-Host "本地运行包已生成：$delivery"}
} finally {if($null -ne $previewLock){$previewLock.Dispose()}}
