# Local isolated preview lifecycle. Dot-source from package-local.ps1.
# The three usable slots have fixed names; internal transaction slots are never
# executable entry points. Only sealed, intact managed packages can be retired.
Set-StrictMode -Version Latest
$script:PreviewManifest = '.aqua-preview.json'
$script:PreviewJournal = '.preview-transaction.json'
$script:PreviewFlags = @('ReviewedChibiExpression','ReviewedCombinedChibi','ReviewedWalkingProfile','ReviewedQuietIdle','ReviewedRearHair','RearHairQuietIdleTrial')

function Assert-PreviewDirectory([string]$Path) {
    $full=[IO.Path]::GetFullPath($Path)
    $item=Get-Item -LiteralPath $full -Force -ErrorAction Stop
    if (!$item.PSIsContainer -or $item.FullName -ine $full) { throw "不是明确的普通目录：$full" }
    for($a=$item;$null -ne $a;$a=$a.Parent) {
        if ($a.Attributes -band [IO.FileAttributes]::ReparsePoint) { throw "目录有重解析点，拒绝：$($a.FullName)" }
    }
    return $item.FullName
}
function New-PreviewLifecycle([string]$Root,[scriptblock]$MoveAction,[scriptblock]$RecycleAction,[scriptblock]$ProcessProbe) {
    $Root=Assert-PreviewDirectory $Root
    if (!$MoveAction) { $MoveAction={ param($From,$To) [IO.Directory]::Move($From,$To) } }
    if (!$RecycleAction) { $RecycleAction={
        param($Path)
        Add-Type -AssemblyName Microsoft.VisualBasic
        [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory($Path,[Microsoft.VisualBasic.FileIO.UIOption]::OnlyErrorDialogs,[Microsoft.VisualBasic.FileIO.RecycleOption]::SendToRecycleBin,[Microsoft.VisualBasic.FileIO.UICancelOption]::ThrowException)
    } }
    if (!$ProcessProbe) { $ProcessProbe={ @(Get-CimInstance Win32_Process -Filter "Name='Aqua.exe'" -ErrorAction Stop) } }
    [pscustomobject]@{Root=$Root;Move=$MoveAction;Recycle=$RecycleAction;Processes=$ProcessProbe}
}
function Get-PreviewSlot($Context,[string]$Name) {
    if ($Name -cnotmatch '^(?:current|rollback|candidate-preview|\.candidate-displaced|\.rollback-displaced|\.rollback-swap|\.stage-[a-f0-9]{32})$') { throw "不允许的试用槽：$Name" }
    $root=Assert-PreviewDirectory $Context.Root
    $path=[IO.Path]::GetFullPath([IO.Path]::Combine($root,$Name))
    if ([IO.Path]::GetDirectoryName($path) -ine $root -or [IO.Path]::GetPathRoot($path) -ine [IO.Path]::GetPathRoot($root)) { throw '槽位不在同一交付根。' }
    $path
}
function Assert-PreviewRegularFile([string]$Path,[long]$MaxBytes=[long]::MaxValue) {
    $f=Get-Item -LiteralPath $Path -Force -ErrorAction Stop
    if ($f.PSIsContainer -or $f.FullName -ine $Path -or ($f.Attributes -band [IO.FileAttributes]::ReparsePoint) -or $f.Length -le 0 -or $f.Length -gt $MaxBytes) { throw "非法包文件：$Path" }
    $f
}
function Enter-PreviewLock($Context) {
    $root=Assert-PreviewDirectory $Context.Root
    $path=Join-Path $root '.preview-delivery.lock'
    if (Test-Path -LiteralPath $path) {
        $f=Get-Item -LiteralPath $path -Force
        if($f.PSIsContainer -or ($f.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw '试用锁不是普通文件。'}
    }
    try { return [IO.File]::Open($path,[IO.FileMode]::OpenOrCreate,[IO.FileAccess]::ReadWrite,[IO.FileShare]::None) }
    catch { throw '另一项试用构建、验收、晋级或回滚正在独占此目录。' }
}
# Only the new exact paired model/cadence variant carries this bit. Old seals keep their original verification contract.
function Test-PreviewRoundedContact($Flags) {
    $flag=$Flags.PSObject.Properties['RoundedMatureContact']
    return ($null -ne $flag -and $flag.Value -is [bool] -and $flag.Value)
}
function Test-PreviewMatureHeelSupport($Flags) {
    $flag=$Flags.PSObject.Properties['ReviewedMatureHeelSupport']
    return ($null -ne $flag -and $flag.Value -is [bool] -and $flag.Value)
}
function Test-PreviewMatureFloor($Flags) {
    $flag=$Flags.PSObject.Properties['ReviewedMatureFloorRest']
    return ($null -ne $flag -and $flag.Value -is [bool] -and $flag.Value)
}
# New binaries with an ordinary registered visit policy must demonstrate both the
# actual gesture and unmodified zero-argument model switching. Historical seals omit it.
function Test-PreviewCourtesyVisits($Flags) {
    $flag=$Flags.PSObject.Properties['CourtesyVisits']
    return ($null -ne $flag -and $flag.Value -is [bool] -and $flag.Value)
}
function Get-PreviewExpectedFiles($Flags) {
    $known=@($Flags.PSObject.Properties.Name | Sort-Object)
    $permitted=@($script:PreviewFlags)
    $rounded=Test-PreviewRoundedContact $Flags
    if($rounded){$permitted+='RoundedMatureContact'}
    if(Test-PreviewCourtesyVisits $Flags){
        if(!$rounded){throw '来访动作只属于经过测量的成对模型。'}
        $permitted+='CourtesyVisits'
    }
    $floor=Test-PreviewMatureFloor $Flags
    if($floor){
        if(!$rounded){throw '常规地坐裁片没有配套圆梢常规版。'}
        $permitted+='ReviewedMatureFloorRest'
    }
    if(Test-PreviewMatureHeelSupport $Flags){
        if(!$rounded -or !$floor -or !(Test-PreviewCourtesyVisits $Flags)){throw '新鞋跟组合必须包含既有圆梢、地坐和来访的完整验收。'}
        $permitted+='ReviewedMatureHeelSupport'
    }
    if (Compare-Object @($permitted | Sort-Object) $known -CaseSensitive) { throw '未知的构建选项。' }
    if($rounded -and !($Flags.ReviewedCombinedChibi -and $Flags.ReviewedWalkingProfile -and $Flags.ReviewedRearHair -and $Flags.ReviewedQuietIdle -and !$Flags.RearHairQuietIdleTrial)){throw '圆梢常规版须使用同一套整身、步态、后发与双形态静息资格。'}
    foreach($k in $script:PreviewFlags){if($Flags.$k -isnot [bool]){throw "构建选项无效：$k"}}
    if ($Flags.ReviewedChibiExpression -and $Flags.ReviewedCombinedChibi) {throw '整身 Q 与旧表情候选互斥。'}
    if ($Flags.ReviewedWalkingProfile -and !$Flags.ReviewedCombinedChibi) {throw '散步配置须整身 Q。'}
    if (($Flags.ReviewedQuietIdle -or $Flags.ReviewedRearHair) -and !$Flags.ReviewedWalkingProfile) {throw '静息及后发配置须散步资格。'}
    if ($Flags.RearHairQuietIdleTrial -and !($Flags.ReviewedQuietIdle -and $Flags.ReviewedRearHair)) {throw '后发静息研究配置缺失。'}
    $files=@('Aqua.exe','README.txt','models/chibi.glb','models/mature.glb','models/navigation-policy.json')
    if($Flags.ReviewedCombinedChibi){$files+='models/desk-profile.json'}
    if($Flags.ReviewedWalkingProfile){$files+='models/walking-profile.json'}
    if($Flags.ReviewedQuietIdle){$files+='models/idle-profile.json'}
    if($Flags.ReviewedRearHair){$files+='models/q-rear-34-35.png'}
    if($floor){$files+='models/mature-floor-rest.chart.json'}
    @($files | Sort-Object)
}
function Get-PreviewRequiredGates($Flags) {
    $null=Get-PreviewExpectedFiles $Flags
    $gates=@('native-package','air-ball-journey','body-contact','editor-routing','memory-edit')
    if($Flags.ReviewedChibiExpression -or $Flags.ReviewedCombinedChibi){$gates+='desk'}
    if(Test-PreviewRoundedContact $Flags){$gates+='anatomical-contact'}
    if(Test-PreviewCourtesyVisits $Flags){$gates+='courtesy-visit'}
    if(Test-PreviewMatureFloor $Flags){$gates+=@('mature-floor-sit','anatomical-passive')}
    if($Flags.ReviewedWalkingProfile){$gates+=@('walk-chibi','walk-chibi-mirror','walk-mature','walk-mature-mirror')}
    if($Flags.ReviewedRearHair){$gates+=@('classic-desk','classic-walk')}
    if($Flags.ReviewedRearHair -and $Flags.ReviewedQuietIdle){$gates+=@('idle-active','idle-rollback','idle-pair')}
    @($gates | Sort-Object)
}
# Only the heel variant has this new exact manifest check. Reuse the computed
# inventory hashes; do not hash the same files twice or change old seals.
function Assert-PreviewHeelInventory($Inventory,$Walking,$Idle) {
    $expected=@{
        'models/chibi.glb'='27d450cebe5c0d399921c35d11c827c9ca99e7f0ab0eda021432a49102d2422d'
        'models/mature.glb'='04f11ccaf8fe4854c0d49b5b66dd02ff32092c44c5aea5303d83ac9f335fb809'
        'models/navigation-policy.json'='13e70391626f8b1cceb94431b3f84a9905323c429a41a5a18527cdbbac9d340d'
        'models/q-rear-34-35.png'='21e3eba9742807522bba3babb645596cafaf6d16d4d1122f8b61ae29a32c067d'
        'models/mature-floor-rest.chart.json'='7314ba7c7230f072771826b111756691038aeb014ead2686739d603cd9700a59'
    }
    foreach($entry in $expected.GetEnumerator()){
        $match=@($Inventory|Where-Object{$_.path -ceq $entry.Key})
        if($match.Count -ne 1 -or $match[0].sha256 -cne $entry.Value -or ($entry.Key -ceq 'models/mature.glb' -and $match[0].bytes -ne 13453620)){throw '鞋跟组合实际资产身份不符。'}
    }
    if(($null -eq $Walking) -or (Compare-Object @('version','profile','chibiSha256','matureSha256','navigationSha256') @($Walking.PSObject.Properties.Name) -CaseSensitive)){throw '鞋跟散步标记结构不符。'}
    if(($null -eq $Idle) -or (Compare-Object @('version','profile','chibiSha256','matureSha256','chartSha256') @($Idle.PSObject.Properties.Name) -CaseSensitive)){throw '鞋跟静息标记结构不符。'}
    if(($Walking.version -isnot [int] -and $Walking.version -isnot [long]) -or $Walking.version -ne 4 -or $Walking.profile -cne 'r18-contact-phase-mature-heel-support' -or $Walking.chibiSha256 -cne $expected['models/chibi.glb'] -or $Walking.matureSha256 -cne $expected['models/mature.glb'] -or $Walking.navigationSha256 -cne $expected['models/navigation-policy.json']){throw '鞋跟散步标记必须对应实际成对模型。'}
    if(($Idle.version -isnot [int] -and $Idle.version -isnot [long]) -or $Idle.version -ne 5 -or $Idle.profile -cne 'qm-quiet-30hz-mature-heel-support' -or $Idle.chibiSha256 -cne $expected['models/chibi.glb'] -or $Idle.matureSha256 -cne $expected['models/mature.glb'] -or $Idle.chartSha256 -cne $expected['models/q-rear-34-35.png']){throw '鞋跟静息标记必须对应实际成对模型。'}
}
function Get-PreviewInventory([string]$Path,$Flags,[bool]$HasManifest) {
    $dir=Assert-PreviewDirectory $Path
    $expected=@(Get-PreviewExpectedFiles $Flags)
    $top=@(Get-ChildItem -LiteralPath $dir -Force)
    $models=Join-Path $dir 'models'
    $null=Assert-PreviewDirectory $models
    $all=@($top + @(Get-ChildItem -LiteralPath $models -Force))
    foreach($f in $all){
        if ($f.Attributes -band [IO.FileAttributes]::ReparsePoint) {throw '包内有重解析点。'}
        if ($f.PSIsContainer -and $f.FullName -ine $models){throw '包中有非预期子目录。'}
    }
    $actual=@($all | ForEach-Object { $_.FullName.Substring($dir.Length+1).Replace('\','/') })
    $members=@($expected+'models'); if($HasManifest){$members+=$script:PreviewManifest}
    if(Compare-Object $members $actual -CaseSensitive){throw '包内有缺失、额外文件或证据，保留原件。'}
    $inventory=@(foreach($rel in $expected) {
        $f=Assert-PreviewRegularFile (Join-Path $dir $rel)
        [pscustomobject]@{path=$rel;bytes=$f.Length;sha256=(Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash.ToLowerInvariant()}
    })
    if(Test-PreviewMatureHeelSupport $Flags){
        $walking=Assert-PreviewRegularFile (Join-Path $dir 'models/walking-profile.json') 512
        $idle=Assert-PreviewRegularFile (Join-Path $dir 'models/idle-profile.json') 512
        Assert-PreviewHeelInventory $inventory (ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($walking.FullName))) (ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($idle.FullName)))
    }
    $inventory
}
function Write-PreviewJsonNew([string]$Path,$Value) {
    $bytes=[Text.UTF8Encoding]::new($false).GetBytes(($Value|ConvertTo-Json -Depth 8 -Compress))
    $stream=[IO.File]::Open($Path,[IO.FileMode]::CreateNew,[IO.FileAccess]::Write,[IO.FileShare]::None)
    try{$stream.Write($bytes,0,$bytes.Length);$stream.Flush($true)}finally{$stream.Dispose()}
}
function New-PreviewSeal($Context,[string]$Stage,[string]$Version,$Flags,[bool]$TrialOnly) {
    if ($Stage -cnotmatch '^\.stage-[a-f0-9]{32}$' -or $Version -cnotmatch '^[a-f0-9]{7,40}$') {throw '非本次准备槽或版本无效。'}
    $path=Get-PreviewSlot $Context $Stage
    $inventory=@(Get-PreviewInventory $path $Flags $false)
    if ($Flags.RearHairQuietIdleTrial -and !$TrialOnly){throw '研究配置不得晋级。'}
    $manifest=[ordered]@{schema=1;buildId=[guid]::NewGuid().ToString('N');version=$Version;kind=$(if($TrialOnly){'trial'}else{'release'});flags=$Flags;state='prepared';inventory=$inventory;gates=@();verificationId=$null}
    Write-PreviewJsonNew (Join-Path $path $script:PreviewManifest) $manifest
    return $manifest.buildId
}
# Optional impact provenance is an acceptance receipt, not a new verification command.
# Historical schema-1 full receipts retain their exact existing format and gates.
function Assert-PreviewImpactReceipt($Data) {
    if(Test-PreviewMatureHeelSupport $Data.flags){throw '新鞋跟组合须完整真实验收，不继承范围收据。'}
    $i=$Data.impact
    if(!$i -or (Compare-Object @($i.PSObject.Properties.Name) @('mode','source','prior','exceptions','fresh','inherited','logDirectory') -CaseSensitive)){throw '未知范围验收收据。'}
    $p=$i.prior
    if(!$p -or (Compare-Object @($p.PSObject.Properties.Name) @('schema','buildId','version','kind','flags','state','inventory','gates','verificationId') -CaseSensitive) -or $p.schema -ne 1 -or $p.state -ne 'accepted' -or $p.kind -ne 'release' -or $p.buildId -cnotmatch '^[a-f0-9]{32}$' -or $p.verificationId -cnotmatch '^[a-f0-9]{32}$' -or $p.version -cnotmatch '^[a-f0-9]{7,40}$' -or $p.buildId -ceq $Data.buildId -or $p.verificationId -ceq $Data.verificationId){throw '范围验收没有独立的原完整验收身份。'}
    if($i.mode -cnotmatch '^reviewed-[a-z-]+$' -or $i.source.base -cnotmatch '^[a-f0-9]{40}$' -or $i.source.target -cnotmatch '^[a-f0-9]{40}$' -or !$i.source.base.StartsWith($p.version,[StringComparison]::Ordinal) -or !$i.source.target.StartsWith($Data.version,[StringComparison]::Ordinal)){throw '范围验收源码身份无效。'}
    $expected=@(Get-PreviewExpectedFiles $Data.flags);$required=@(Get-PreviewRequiredGates $Data.flags)
    $null=Get-PreviewExpectedFiles $p.flags
    if((Compare-Object @($p.flags.PSObject.Properties.Name) @($Data.flags.PSObject.Properties.Name) -CaseSensitive) -or (Compare-Object @($p.gates) $required -CaseSensitive) -or (Compare-Object @($p.inventory|ForEach-Object{$_.path}) $expected -CaseSensitive)){throw '原包选项/验收/库存不完整。'}
    foreach($k in $Data.flags.PSObject.Properties.Name){if($p.flags.$k -cne $Data.flags.$k){throw '范围验收不能更换构建选项。'}}
    $fresh=@($i.fresh|ForEach-Object{$_.gate});$inherit=@($i.inherited)
    if(!$fresh.Count -or !$inherit.Count -or (@($fresh|Sort-Object -Unique).Count -ne $fresh.Count) -or (@($inherit|Sort-Object -Unique).Count -ne $inherit.Count) -or @($fresh|Where-Object{$_ -cin $inherit}).Count -or (Compare-Object @($fresh+$inherit|Where-Object{$_ -cne 'ordinary-presence'}|Sort-Object) $required -CaseSensitive) -or @($inherit|Where-Object{$_ -cnotin $required}).Count){throw '新验与沿用的完整原要求不对应。'}
    $exe=@($Data.inventory|Where-Object{$_.path -ceq 'Aqua.exe'})[0].sha256
    if($exe -ceq @($p.inventory|Where-Object{$_.path -ceq 'Aqua.exe'})[0].sha256 -or $i.logDirectory -cnotmatch ('^candidate-'+[regex]::Escape($Data.version)+'-'+$Data.verificationId+'-[a-z-]+$')){throw '范围验收不是新可执行文件或日志身份不符。'}
    foreach($x in $i.fresh){
        if((Compare-Object @($x.PSObject.Properties.Name) @('gate','buildId','verificationId','exeSha256','test','arguments','exitCode','startedUtc','finishedUtc','logSha256') -CaseSensitive) -or $x.buildId -cne $Data.buildId -or $x.verificationId -cne $Data.verificationId -or $x.exeSha256 -cne $exe -or $x.exitCode -ne 0 -or $x.logSha256 -cnotmatch '^[a-f0-9]{64}$' -or $x.gate -cnotmatch '^[a-z][a-z-]+$' -or $x.test -cnotmatch '^[a-z_]+\.py$' -or @($x.arguments).Count -lt 2 -or ($x.arguments -cnotcontains 'Aqua.exe') -or [DateTime]::Parse($x.finishedUtc).ToUniversalTime() -lt [DateTime]::Parse($x.startedUtc).ToUniversalTime()){throw '本次门没有绑定实际新包的验收收据。'}
    }
    $changes=@()
    foreach($rel in $expected){
        $old=@($p.inventory|Where-Object{$_.path -ceq $rel});$new=@($Data.inventory|Where-Object{$_.path -ceq $rel})
        if($old.Count -ne 1 -or $new.Count -ne 1 -or $old[0].bytes -le 0 -or $old[0].sha256 -cnotmatch '^[a-f0-9]{64}$'){throw '原包文件身份无效。'}
        if($rel -ceq 'Aqua.exe' -or ($old[0].sha256 -ceq $new[0].sha256 -and $old[0].bytes -eq $new[0].bytes)){continue}
        if($rel -cnotin @('models/desk-profile.json','models/idle-profile.json','models/walking-profile.json','README.txt')){throw '范围验收不可换用新模型/材质或其他资产。'}
        $records=@($i.exceptions|Where-Object{$_.path -ceq $rel});$basis=if($rel -ceq 'README.txt'){'reviewed-activity-readme'}else{'exact-key-values'}
        if($records.Count -ne 1 -or $records[0].priorSha256 -cne $old[0].sha256 -or $records[0].currentSha256 -cne $new[0].sha256 -or $records[0].basis -cne $basis){throw '配置/说明变化缺少已核实的等价性收据。'}
        $changes+=$rel
    }
    if($changes.Count -ne @($i.exceptions).Count -or (Compare-Object $changes @($i.exceptions|ForEach-Object{$_.path}) -CaseSensitive)){throw '范围验收声明了不对应的资产差异。'}
}
function Read-PreviewBundle($Context,[string]$Slot) {
    $path=Get-PreviewSlot $Context $Slot
    $null=Assert-PreviewDirectory $path
    $m=Assert-PreviewRegularFile (Join-Path $path $script:PreviewManifest) 65536
    $d=ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($m.FullName))
    $keys=@('schema','buildId','version','kind','flags','state','inventory','gates','verificationId');if($d.PSObject.Properties['impact']){$keys+='impact'}
    if(Compare-Object $keys @($d.PSObject.Properties.Name) -CaseSensitive){throw '未知试用清单结构。'}
    if($d.schema -ne 1 -or $d.buildId -cnotmatch '^[a-f0-9]{32}$' -or $d.version -cnotmatch '^[a-f0-9]{7,40}$' -or $d.kind -cnotmatch '^(trial|release)$' -or $d.state -cnotmatch '^(prepared|accepted)$'){throw '试用清单身份不合法。'}
    if ($d.flags.RearHairQuietIdleTrial -and $d.kind -ne 'trial'){throw '研究配置不得晋级。'}
    $actual=@(Get-PreviewInventory $path $d.flags $true)
    $stored=@($d.inventory)
    if($stored.Count -ne $actual.Count){throw '包清单项数不符。'}
    foreach($x in $actual){
        $rec=@($stored|Where-Object{$_.path -ceq $x.path})
        if($rec.Count -ne 1 -or $rec[0].bytes -ne $x.bytes -or $rec[0].sha256 -cne $x.sha256){throw "包内容已变化：$($x.path)"}
    }
    $required=@(Get-PreviewRequiredGates $d.flags)
    if($d.state -eq 'accepted'){
        if($d.kind -ne 'release' -or $d.verificationId -cnotmatch '^[a-f0-9]{32}$' -or (Compare-Object $required @($d.gates) -CaseSensitive)){throw '包没有完整真实验收收据。'}
        if($d.PSObject.Properties['impact']){Assert-PreviewImpactReceipt $d}
    }elseif($d.PSObject.Properties['impact'] -or @($d.gates).Count -ne 0 -or $null -ne $d.verificationId){throw '未验收包的收据无效。'}
    if($Slot -in @('current','rollback','.rollback-displaced','.rollback-swap') -and $d.state -ne 'accepted'){throw '稳定槽意外包含未验收包。'}
    return [pscustomobject]@{Name=$Slot;Path=$path;Data=$d;Id=$d.buildId}
}
function Read-PreviewOptional($Context,[string]$Slot) {
    $path=Get-PreviewSlot $Context $Slot
    # Get-Item even for an inaccessible/dangling junction: never interpret a
    # reparse point as a vacant destination.
    $item=Get-Item -LiteralPath $path -Force -ErrorAction SilentlyContinue
    if($null -eq $item){
        # Parent enumeration catches an existing link even when dereferencing fails.
        if(@(Get-ChildItem -LiteralPath $Context.Root -Force | Where-Object {$_.Name -ieq $Slot}).Count){throw "槽位不能安全读取：$Slot"}
        return $null
    }
    Read-PreviewBundle $Context $Slot
}
function Assert-PreviewIdle($Context,$Bundles) {
    $bundles=@($Bundles|Where-Object{$null -ne $_})
    if($bundles.Count -eq 0){return}
    $paths=@($bundles|ForEach-Object{Join-Path $_.Path 'Aqua.exe'})
    $running=@(& $Context.Processes)
    foreach($proc in $running) {
        if(!$proc.ExecutablePath -or ($paths -icontains $proc.ExecutablePath)){throw '试用程序正在运行或进程来源不能核实；保留已有入口。'}
    }
    foreach($exe in $paths){
        $f=Assert-PreviewRegularFile $exe
        try{$stream=[IO.File]::Open($f.FullName,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None);$stream.Dispose()}
        catch {throw "试用程序被占用：$exe"}
    }
}
function Assert-NoPreviewTransaction($Context) {
    $root=Assert-PreviewDirectory $Context.Root
    foreach($name in @($script:PreviewJournal,'.candidate-displaced','.rollback-displaced','.rollback-swap')){
        if(@(Get-ChildItem -LiteralPath $root -Force|Where-Object{$_.Name -ieq $name}).Count){throw '存在未完成试用事务。请先 -RecoverPreview，勿删除现行入口。'}
    }
}
function Set-PreviewAccepted($Context,[string]$BuildId,[string[]]$Gates,[string]$VerificationId) {
    $bundle=Read-PreviewBundle $Context 'candidate-preview'
    if($bundle.Id -cne $BuildId -or $bundle.Data.kind -ne 'release' -or $bundle.Data.state -ne 'prepared' -or $VerificationId -cnotmatch '^[a-f0-9]{32}$'){throw '只能接受同一已准备的发布候选。'}
    if(Compare-Object @(Get-PreviewRequiredGates $bundle.Data.flags) @($Gates) -CaseSensitive){throw '真实验收门不完整。'}
    Assert-PreviewIdle $Context @($bundle)
    $bundle.Data.state='accepted';$bundle.Data.gates=@($Gates|Sort-Object);$bundle.Data.verificationId=$VerificationId
    $temp=Join-Path $Context.Root ('.preview-receipt-'+[guid]::NewGuid().ToString('N')+'.tmp')
    try{Write-PreviewJsonNew $temp $bundle.Data;[IO.File]::Replace($temp,(Join-Path $bundle.Path $script:PreviewManifest),[System.Management.Automation.Language.NullString]::Value)}
    finally{if([IO.File]::Exists($temp)){$f=Assert-PreviewRegularFile $temp;[IO.File]::Delete($f.FullName)}}
    $null=Read-PreviewBundle $Context 'candidate-preview'
}

# Resume only exact, already committed acceptance code for one sealed candidate.
# This is not an acceptance receipt or cross-package impact inheritance.
function Get-PreviewVerificationCode([string]$RepoRoot) {
    $paths=@('apps/desktop-3d','packages','plugins','tools','assets','package.json','pnpm-lock.yaml','pnpm-workspace.yaml','.node-version')
    try {
        $dirty=@(& git -C $RepoRoot status --porcelain=v1 --untracked-files=all -- @paths 2>$null)
        if($LASTEXITCODE -ne 0 -or $dirty.Count){return $null}
        $tree=@(& git -C $RepoRoot ls-tree HEAD -- @paths 2>$null)
        if($LASTEXITCODE -ne 0 -or !($tree | Where-Object {$_ -match '\tapps/desktop-3d$'})){return $null}
        return [string]($tree -join "$([char]10)")
    } catch {return $null}
}
function Get-PreviewVerificationFile([string]$Path) {
    $parent=Assert-PreviewDirectory ([IO.Path]::GetDirectoryName($Path))
    if([IO.Path]::GetDirectoryName([IO.Path]::GetFullPath($Path)) -ine $parent){throw '验收记录路径越界。'}
    $item=Get-Item -LiteralPath $Path -Force -ErrorAction SilentlyContinue
    if($null -eq $item){
        if(@(Get-ChildItem -LiteralPath $parent -Force|Where-Object{$_.Name -ieq [IO.Path]::GetFileName($Path)}).Count){throw '不能安全读取验收记录。'}
        return $null
    }
    if($item.PSIsContainer -or $item.FullName -ine $Path -or ($item.Attributes -band [IO.FileAttributes]::ReparsePoint)){throw '验收记录不是普通文件。'}
    return $item
}
function Assert-PreviewVerificationGroup($Required,[string[]]$Gates) {
    if(!$Gates.Count -or @($Gates | Sort-Object -Unique).Count -ne $Gates.Count -or @($Gates | Where-Object{$_ -cnotin $Required}).Count){throw '未知或重复验收门。'}
    $idle=@('idle-active','idle-rollback','idle-pair')
    if(@($Gates|Where-Object{$_ -cin $idle}).Count){
        if(Compare-Object $idle $Gates -CaseSensitive){throw '不能拆分同窗静息对照。'}
    }elseif($Gates.Count -ne 1){throw '普通验收门必须独立记账。'}
}
function New-PreviewVerification($Context,$Bundle,[string]$RepoRoot) {
    $root=Assert-PreviewDirectory $Context.Root
    $required=@(Get-PreviewRequiredGates $Bundle.Data.flags)
    $manifest=(Assert-PreviewRegularFile (Join-Path $Bundle.Path $script:PreviewManifest) 65536).FullName
    $hash=(Get-FileHash -LiteralPath $manifest -Algorithm SHA256).Hash.ToLowerInvariant()
    $code=Get-PreviewVerificationCode $RepoRoot
    $path=Join-Path $root '.preview-verification.json'
    $temp=Join-Path $root '.preview-verification.tmp'
    $data=[ordered]@{schema=1;candidateId=$Bundle.Id;manifestSha256=$hash;code=$code;verificationId=[guid]::NewGuid().ToString('N');completed=@();lastFailure=$null}
    $run=[pscustomobject]@{Context=$Context;Bundle=$Bundle;RepoRoot=$RepoRoot;Required=$required;Manifest=$manifest;Path=$path;Temp=$temp;Data=$data;Enabled=($null -ne $code);Gates=@()}
    try{
        $file=Get-PreviewVerificationFile $path
        $null=Get-PreviewVerificationFile $temp
    }catch{
        Write-Warning '续验槽不安全；本轮执行完整常规验收，原记录保留。'
        $run.Enabled=$false;return $run
    }
    if(!$run.Enabled){
        Write-Host '相关验收代码未提交或不能确认；本轮不沿用旧门。'
        # Do not later resurrect pre-dirty progress after a failed dirty run.
        if($file){[IO.File]::Delete($file.FullName)}
        return $run
    }
    if(!$file){return $run}
    try{
        if($file.Length -le 0 -or $file.Length -gt 65536){throw '不完整续验记录。'}
        $d=ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($file.FullName))
        if((Compare-Object @('schema','candidateId','manifestSha256','code','verificationId','completed','lastFailure') @($d.PSObject.Properties.Name) -CaseSensitive) -or
            $d.schema -ne 1 -or $d.candidateId -cne $Bundle.Id -or $d.manifestSha256 -cne $hash -or $d.code -cne $code -or $d.verificationId -cnotmatch '^[a-f0-9]{32}$' -or
            $d.completed -isnot [array]){throw '续验记录不属于当前候选及已提交测试。'}
        $pass=@()
        foreach($receipt in $d.completed){
            if((Compare-Object @('gates','exitCode') @($receipt.PSObject.Properties.Name) -CaseSensitive) -or
               $receipt.gates -isnot [array] -or @($receipt.gates|Where-Object{$_ -isnot [string]}).Count -or
               ($receipt.exitCode -isnot [int] -and $receipt.exitCode -isnot [long]) -or $receipt.exitCode -ne 0){throw '非完整成功验收收据。'}
            Assert-PreviewVerificationGroup $required @($receipt.gates)
            if(@($receipt.gates|Where-Object{$_ -cin $pass}).Count){throw '续验收据重复。'}
            $pass+=@($receipt.gates)
        }
        $data.verificationId=$d.verificationId;$data.completed=@($d.completed);$data.lastFailure=$d.lastFailure
        $run.Gates=$pass
        if($pass.Count){Write-Host "续验当前候选，已有 $($pass.Count) 项实际成功门。"}
    }catch{Write-Warning '续验记录不匹配或无效；本轮从头验收。'}
    return $run
}
function Assert-PreviewVerificationIdentity($Run) {
    $m=Assert-PreviewRegularFile $Run.Manifest 65536
    if((Get-FileHash -LiteralPath $m.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne $Run.Data.manifestSha256){throw '候选清单在验收过程中改变，须重新验收。'}
    if($Run.Enabled -and (Get-PreviewVerificationCode $Run.RepoRoot) -cne $Run.Data.code){throw '验收代码在本轮改变，须重新验收。'}
}
function Write-PreviewVerificationProgress($Run) {
    if(!$Run.Enabled){return}
    $file=Get-PreviewVerificationFile $Run.Path
    $stale=Get-PreviewVerificationFile $Run.Temp
    if($stale){[IO.File]::Delete($stale.FullName)}
    try{
        Write-PreviewJsonNew $Run.Temp $Run.Data
        if($file){[IO.File]::Replace($Run.Temp,$Run.Path,[System.Management.Automation.Language.NullString]::Value)}
        else{[IO.File]::Move($Run.Temp,$Run.Path)}
    }finally{
        $temp=Get-PreviewVerificationFile $Run.Temp
        if($temp){[IO.File]::Delete($temp.FullName)}
    }
}
function Invoke-PreviewVerificationGate($Run,[string[]]$Gates,[scriptblock]$Action) {
    Assert-PreviewVerificationGroup $Run.Required $Gates
    Assert-PreviewVerificationIdentity $Run
    if(@($Gates|Where-Object{$_ -cin $Run.Gates}).Count){
        if(@($Gates|Where-Object{$_ -cnotin $Run.Gates}).Count){throw '验收门组不完整，不能续验。'}
        Write-Host ("已确认，跳过本轮同一候选的 "+($Gates -join ', '));return
    }
    try{
        # Commands display stdout normally via Out-Host. Only the explicit
        # native exit code, after the entire group, is admitted here.
        $receipt=@(& $Action)
        if($receipt.Count -ne 1 -or ($receipt[0] -isnot [int] -and $receipt[0] -isnot [long]) -or $receipt[0] -ne 0){throw '实际验收门没有返回成功退出码。'}
        Assert-PreviewVerificationIdentity $Run
    }catch{
        $failure=$_
        if($Run.Enabled){
            $message=$failure.Exception.Message
            $Run.Data.lastFailure=[ordered]@{gates=@($Gates);message=$message.Substring(0,[Math]::Min($message.Length,1024))}
            try{Assert-PreviewVerificationIdentity $Run;Write-PreviewVerificationProgress $Run}catch{Write-Warning '候选或代码变化/续验记录不可写；原失败证据保留。'}
        }
        throw $failure
    }
    $Run.Data.completed+=@([ordered]@{gates=@($Gates);exitCode=0})
    $Run.Gates+=@($Gates)
    Write-PreviewVerificationProgress $Run
}
# One pair directory for this verification; keep the most recent partial
# attempt's known files separately. Never combine them with a fresh pair.
function Initialize-PreviewIdlePairDirectory([string]$Runtime,[string]$Version,[string]$VerificationId) {
    $runtime=Assert-PreviewDirectory $Runtime
    if($Version -cnotmatch '^[a-f0-9]{7,40}$' -or $VerificationId -cnotmatch '^[a-f0-9]{32}$'){throw '静息对照身份不合法。'}
    $dir=Join-Path $runtime ("candidate-"+$Version+"-"+$VerificationId+"-painted-idle")
    if(!(Test-Path -LiteralPath $dir)){[IO.Directory]::CreateDirectory($dir)|Out-Null}
    $dir=Assert-PreviewDirectory $dir
    foreach($name in @('active.log','rollback.log','active.json','rollback.json')){
        $from=Get-PreviewVerificationFile (Join-Path $dir $name)
        if(!$from){continue}
        $to=Join-Path $dir ('previous-'+$name)
        $older=Get-PreviewVerificationFile $to
        if($older){[IO.File]::Delete($older.FullName)}
        [IO.File]::Move($from.FullName,$to)
    }
    return $dir
}
function Complete-PreviewVerification($Run) {
    Assert-PreviewVerificationIdentity $Run
    Set-PreviewAccepted $Run.Context $Run.Bundle.Id @($Run.Gates) $Run.Data.verificationId
    if($Run.Enabled){
        $file=Get-PreviewVerificationFile $Run.Path
        if($file){[IO.File]::Delete($file.FullName)}
    }
}

function Get-PreviewId($Bundle) {if($null -ne $Bundle){return $Bundle.Id};return $null}
function Assert-PreviewId($Bundle,$Id) {
    if((Get-PreviewId $Bundle) -cne $Id){throw '试用槽身份与事务不一致，保留现场。'}
}
function Move-PreviewSlot($Context,[string]$From,[string]$To,[string]$Id) {
    $bundle=Read-PreviewBundle $Context $From
    Assert-PreviewId $bundle $Id
    $target=Get-PreviewSlot $Context $To
    if($null -ne (Read-PreviewOptional $Context $To)){throw "目标槽已存在：$To"}
    Assert-PreviewIdle $Context @($bundle)
    & $Context.Move $bundle.Path $target
    $null=Assert-PreviewDirectory $target
}
function Recycle-PreviewSlot($Context,[string]$Slot,[string]$Id) {
    if($Slot -cnotmatch '^(?:\.candidate-displaced|\.rollback-displaced|\.stage-[a-f0-9]{32})$'){throw '禁止清理可运行入口或任意路径。'}
    $bundle=Read-PreviewBundle $Context $Slot
    Assert-PreviewId $bundle $Id
    Assert-PreviewIdle $Context @($bundle)
    & $Context.Recycle $bundle.Path
    if($null -ne (Read-PreviewOptional $Context $Slot)){throw '回收未完成，保留已验证恢复槽。'}
}
function Read-PreviewJournal($Context) {
    $path=Join-Path $Context.Root $script:PreviewJournal
    $null=Assert-PreviewRegularFile $path 4096
    $j=ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($path))
    if(Compare-Object @('schema','kind','candidate','current','rollback','stage','incoming') @($j.PSObject.Properties.Name) -CaseSensitive){throw '未知事务记录，保留现场。'}
    if($j.schema -ne 1 -or $j.kind -cnotmatch '^(candidate|promote|rollback)$'){throw '未知事务种类。'}
    foreach($k in @('candidate','current','rollback','incoming')){if($null -ne $j.$k -and $j.$k -cnotmatch '^[a-f0-9]{32}$'){throw '事务身份无效。'}}
    if($null -ne $j.stage -and $j.stage -cnotmatch '^\.stage-[a-f0-9]{32}$'){throw '事务准备槽无效。'}
    return $j
}
function Start-PreviewJournal($Context,[string]$Kind,$Candidate,$Current,$Rollback,$Stage,$Incoming) {
    Assert-NoPreviewTransaction $Context
    $j=[ordered]@{schema=1;kind=$Kind;candidate=$Candidate;current=$Current;rollback=$Rollback;stage=$Stage;incoming=$Incoming}
    Write-PreviewJsonNew (Join-Path $Context.Root $script:PreviewJournal) $j
}
function Finish-PreviewJournal($Context) {
    $null=Read-PreviewJournal $Context
    [IO.File]::Delete((Join-Path $Context.Root $script:PreviewJournal))
}
# An explicit recovery and an error handler share the same deterministic state
# logic. The journal identifies both original bundles; arbitrary data is not
# removed even if it happens to occupy a fixed slot.
function Repair-PreviewTransaction($Context) {
    $j=Read-PreviewJournal $Context
    $c=Read-PreviewOptional $Context 'current';$r=Read-PreviewOptional $Context 'rollback';$p=Read-PreviewOptional $Context 'candidate-preview'
    $cd=Read-PreviewOptional $Context '.candidate-displaced';$rd=Read-PreviewOptional $Context '.rollback-displaced';$rs=Read-PreviewOptional $Context '.rollback-swap'
    if($j.kind -eq 'candidate'){
        if($rd -or $rs){throw '不相关恢复槽存在。'}
        Assert-PreviewId $c $j.current;Assert-PreviewId $r $j.rollback
        $s=Read-PreviewOptional $Context $j.stage
        if((Get-PreviewId $p) -ceq $j.incoming){
            if($s){throw '重复准备包。'}
            if($cd){Assert-PreviewId $cd $j.candidate;Recycle-PreviewSlot $Context '.candidate-displaced' $j.candidate}
            Finish-PreviewJournal $Context;return 'candidate'
        }
        if(!$p -and $cd){Assert-PreviewId $cd $j.candidate;Move-PreviewSlot $Context '.candidate-displaced' 'candidate-preview' $j.candidate;$p=Read-PreviewOptional $Context 'candidate-preview';$cd=$null}
        Assert-PreviewId $p $j.candidate;if($cd){throw '候选恢复槽不一致。'}
        if($s){Assert-PreviewId $s $j.incoming;Recycle-PreviewSlot $Context $j.stage $j.incoming}
        Finish-PreviewJournal $Context;return 'restored'
    }
    if($cd){throw '不相关候选恢复槽存在。'}
    if($j.kind -eq 'promote'){
        if($rs){throw '不相关回滚恢复槽存在。'}
        if((Get-PreviewId $c) -ceq $j.candidate){
            if($p){throw '晋级候选重复。'}
            Assert-PreviewId $r $j.current
            if($rd){Assert-PreviewId $rd $j.rollback;Recycle-PreviewSlot $Context '.rollback-displaced' $j.rollback}
            Finish-PreviewJournal $Context;return 'promoted'
        }
        Assert-PreviewId $p $j.candidate
        if(!$c -and $r -and $r.Id -ceq $j.current){
            Move-PreviewSlot $Context 'rollback' 'current' $j.current;$c=Read-PreviewOptional $Context 'current';$r=$null
        }
        Assert-PreviewId $c $j.current
        if(!$r -and $rd){Assert-PreviewId $rd $j.rollback;Move-PreviewSlot $Context '.rollback-displaced' 'rollback' $j.rollback;$r=Read-PreviewOptional $Context 'rollback';$rd=$null}
        Assert-PreviewId $r $j.rollback;if($rd){throw '回滚恢复槽不一致。'}
        Finish-PreviewJournal $Context;return 'restored'
    }
    if($rd){throw '不相关回滚恢复槽存在。'}
    Assert-PreviewId $p $j.candidate
    if($c -and $r -and $c.Id -ceq $j.rollback -and $r.Id -ceq $j.current -and !$rs){Finish-PreviewJournal $Context;return 'rolledback'}
    if($rs){
        Assert-PreviewId $rs $j.current
        if($c -and !$r){Assert-PreviewId $c $j.rollback;Move-PreviewSlot $Context 'current' 'rollback' $j.rollback;$r=Read-PreviewOptional $Context 'rollback';$c=$null}
        if(!$c){Assert-PreviewId $r $j.rollback;Move-PreviewSlot $Context '.rollback-swap' 'current' $j.current;$c=Read-PreviewOptional $Context 'current';$rs=$null}
    }
    Assert-PreviewId $c $j.current;Assert-PreviewId $r $j.rollback;if($rs){throw '回滚恢复槽不一致。'}
    Finish-PreviewJournal $Context;return 'restored'
}
function Publish-PreviewCandidate($Context,[string]$Stage) {
    Assert-NoPreviewTransaction $Context
    $incoming=Read-PreviewBundle $Context $Stage
    if($Stage -cnotmatch '^\.stage-[a-f0-9]{32}$' -or $incoming.Data.state -ne 'prepared'){throw '不是本次准备包。'}
    $old=Read-PreviewOptional $Context 'candidate-preview';$c=Read-PreviewOptional $Context 'current';$r=Read-PreviewOptional $Context 'rollback'
    Assert-PreviewIdle $Context @($old,$incoming)
    Start-PreviewJournal $Context 'candidate' (Get-PreviewId $old) (Get-PreviewId $c) (Get-PreviewId $r) $Stage $incoming.Id
    try {
        if($old){Move-PreviewSlot $Context 'candidate-preview' '.candidate-displaced' $old.Id}
        Move-PreviewSlot $Context $Stage 'candidate-preview' $incoming.Id
    } catch {
        $original=$_;try{$outcome=Repair-PreviewTransaction $Context}catch{throw "准备失败且恢复受阻，请 -RecoverPreview；$original / $_"};if($outcome -eq 'candidate'){Write-Warning '原生目录已实际换入候选。';return};throw $original
    }
    # No destructive cleanup until the new candidate occupies its fixed slot.
    # Recycle failure is recoverable; keep the journal and the one displaced bundle.
    try{$null=Repair-PreviewTransaction $Context}
    catch{
        Assert-PreviewId (Read-PreviewOptional $Context 'candidate-preview') $incoming.Id
        Write-Warning "候选已换入；旧候选待安全回收。请先 -RecoverPreview：$_"
    }
}
# Profile serialization order is not a capability change. Re-read the actual
# old/new marker values before inheriting a full receipt across a scoped release.
function Assert-SamePreviewProfile([string]$Old,[string]$New) {
    $a=ConvertFrom-Json ([IO.File]::ReadAllText((Assert-PreviewRegularFile $Old 4096).FullName))
    $b=ConvertFrom-Json ([IO.File]::ReadAllText((Assert-PreviewRegularFile $New 4096).FullName))
    if($a -isnot [pscustomobject] -or $b -isnot [pscustomobject] -or !$a.PSObject.Properties['profile'] -or (Compare-Object @($a.PSObject.Properties.Name) @($b.PSObject.Properties.Name) -CaseSensitive)){throw '试用配置字段发生变化。'}
    foreach($k in $a.PSObject.Properties.Name) {
        $x=$a.$k;$y=$b.$k
        if($k -ceq 'version') {
            if(($x -isnot [int] -and $x -isnot [long]) -or ($y -isnot [int] -and $y -isnot [long]) -or $x -ne $y){throw '试用配置版本变化。'}
        } elseif($x -isnot [string] -or $y -isnot [string] -or $x -cne $y){throw "试用配置值发生变化：$k"}
    }
}
function Promote-PreviewCandidate($Context) {
    Assert-NoPreviewTransaction $Context
    $p=Read-PreviewBundle $Context 'candidate-preview'
    if($p.Data.state -ne 'accepted' -or $p.Data.kind -ne 'release'){throw '候选尚未通过独立完整验收；不更换当前入口。'}
    $c=Read-PreviewOptional $Context 'current';$r=Read-PreviewOptional $Context 'rollback'
    if(!$c -and $r){throw '现行入口缺失而回滚存在，请人工恢复。'}
    if($p.Data.PSObject.Properties['impact']){
        $i=$p.Data.impact
        if(!$c -or $c.Id -cne $i.prior.buildId -or $c.Data.verificationId -cne $i.prior.verificationId -or $c.Data.version -cne $i.prior.version -or $c.Data.PSObject.Properties['impact']){throw '范围验收所沿用的原完整验收已不是当前包。'}
        foreach($file in $c.Data.inventory){
            $old=@($i.prior.inventory|Where-Object{$_.path -ceq $file.path})
            if($old.Count -ne 1 -or $old[0].sha256 -cne $file.sha256 -or $old[0].bytes -ne $file.bytes){throw '范围验收的原资产身份发生变化。'}
        }
        foreach($x in $i.exceptions){if($x.basis -ceq 'exact-key-values'){Assert-SamePreviewProfile (Join-Path $c.Path $x.path) (Join-Path $p.Path $x.path)}}
        $runtime=Assert-PreviewDirectory (Join-Path ([IO.Path]::GetDirectoryName($Context.Root)) 'reviews/runtime')
        $logRoot=Assert-PreviewDirectory (Join-Path $runtime $i.logDirectory)
        foreach($x in $i.fresh){
            $f=Assert-PreviewRegularFile (Join-Path $logRoot ($x.gate+'.log'))
            if((Get-FileHash -LiteralPath $f.FullName -Algorithm SHA256).Hash.ToLowerInvariant() -cne $x.logSha256){throw '真实验收的日志身份改变。'}
        }
    }
    Assert-PreviewIdle $Context @($p,$c,$r)
    Start-PreviewJournal $Context 'promote' $p.Id (Get-PreviewId $c) (Get-PreviewId $r) $null $null
    try {
        if($r){Move-PreviewSlot $Context 'rollback' '.rollback-displaced' $r.Id}
        if($c){Move-PreviewSlot $Context 'current' 'rollback' $c.Id}
        Move-PreviewSlot $Context 'candidate-preview' 'current' $p.Id
    } catch {
        $original=$_;try{$outcome=Repair-PreviewTransaction $Context}catch{throw "晋级失败且恢复受阻，请 -RecoverPreview；$original / $_"};if($outcome -eq 'promoted'){Write-Warning '原生目录已实际晋级。';return};throw $original
    }
    # The new current is already in place. A recycle failure retains a
    # verified displaced rollback and journal; don't destroy either.
    try{$null=Repair-PreviewTransaction $Context}
    catch{
        Assert-PreviewId (Read-PreviewOptional $Context 'current') $p.Id
        Assert-PreviewId (Read-PreviewOptional $Context 'rollback') (Get-PreviewId $c)
        Write-Warning "验收通过的现行入口已晋级；旧回滚待安全回收。请先 -RecoverPreview：$_"
    }
}
function Invoke-PreviewRollback($Context) {
    Assert-NoPreviewTransaction $Context
    $c=Read-PreviewBundle $Context 'current';$r=Read-PreviewBundle $Context 'rollback';$p=Read-PreviewOptional $Context 'candidate-preview'
    Assert-PreviewIdle $Context @($c,$r)
    Start-PreviewJournal $Context 'rollback' (Get-PreviewId $p) $c.Id $r.Id $null $null
    try {
        Move-PreviewSlot $Context 'current' '.rollback-swap' $c.Id
        Move-PreviewSlot $Context 'rollback' 'current' $r.Id
        Move-PreviewSlot $Context '.rollback-swap' 'rollback' $c.Id
    } catch {
        $original=$_;try{$outcome=Repair-PreviewTransaction $Context}catch{throw "回滚失败且恢复受阻，请 -RecoverPreview；$original / $_"};if($outcome -eq 'rolledback'){Write-Warning '原生目录已实际完成回滚。';return};throw $original
    }
    $null=Repair-PreviewTransaction $Context
}
