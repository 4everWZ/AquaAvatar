#requires -Version 5.1
param([switch]$KeepFixture)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot '../preview-delivery.ps1')
$base=Join-Path ([IO.Path]::GetTempPath()) ('aqua-preview-fixture-'+[guid]::NewGuid().ToString('N'))
[IO.Directory]::CreateDirectory($base)|Out-Null
$root=Join-Path $base 'deliveries';[IO.Directory]::CreateDirectory($root)|Out-Null
$trash=Join-Path $base 'synthetic-recovery';[IO.Directory]::CreateDirectory($trash)|Out-Null
$checks=0
function Check([bool]$Ok,[string]$Label){if(!$Ok){throw "FAILED $Label"};$script:checks++;Write-Host "PASS $Label"}
function Fails([scriptblock]$Action,[string]$Label){$failed=$false;try{&$Action}catch{$failed=$true};Check $failed $Label}
$state=[pscustomobject]@{blockPath=$null;failureFrom=$null;failureTo=$null;failRecovery=$false;failRecycle=$false}
$processProbe={if($state.blockPath){[pscustomobject]@{ExecutablePath=$state.blockPath}}}
$move={
 param($From,$To)
 if([IO.Path]::GetFileName($From) -eq $state.failureFrom -and [IO.Path]::GetFileName($To) -eq $state.failureTo){
  $state.failureFrom=$null;$state.failureTo=$null;throw 'synthetic rename fault'
 }
 if($state.failRecovery -and [IO.Path]::GetFileName($From) -eq 'rollback' -and [IO.Path]::GetFileName($To) -eq 'current'){throw 'synthetic recovery rename fault'}
 [IO.Directory]::Move($From,$To)
}
$recycle={param($Path)
 if($state.failRecycle){throw 'synthetic recycle denied'}
 # No real Windows Recycle Bin for fixture packages.
 [IO.Directory]::Move($Path,(Join-Path $trash ([guid]::NewGuid().ToString('N'))))
}
$ctx=New-PreviewLifecycle $root $move $recycle $processProbe
$flags=[pscustomobject]@{ReviewedChibiExpression=$false;ReviewedCombinedChibi=$true;ReviewedWalkingProfile=$true;ReviewedQuietIdle=$true;ReviewedRearHair=$true;RearHairQuietIdleTrial=$false}
function New-TestStage([string]$Version,[bool]$Trial=$false) {
 $s='.stage-'+[guid]::NewGuid().ToString('N');$p=Get-PreviewSlot $ctx $s;[IO.Directory]::CreateDirectory((Join-Path $p 'models'))|Out-Null
 foreach($f in Get-PreviewExpectedFiles $flags){
  # These are explicitly text fixtures. Never invoke as an executable, never
  # produce real delivery receipts, and never use production package roots.
  [IO.File]::WriteAllText((Join-Path $p $f),"synthetic fixture $Version / $f")
 }
 $id=New-PreviewSeal $ctx $s $Version $flags $Trial
 return [pscustomobject]@{Stage=$s;Id=$id}
}
function Candidate([string]$Version,[bool]$Trial=$false) {
 $s=New-TestStage $Version $Trial;Publish-PreviewCandidate $ctx $s.Stage;return $s.Id
}
function Accepted([string]$Id) { Set-PreviewAccepted $ctx $Id @(Get-PreviewRequiredGates $flags) ([guid]::NewGuid().ToString('N')) }
function Sid([string]$Slot){Get-PreviewId (Read-PreviewOptional $ctx $Slot)}
$lock=Enter-PreviewLock $ctx
try{
 Fails { $duplicate=Enter-PreviewLock $ctx;$duplicate.Dispose() } 'exclusive lock rejects concurrent acquisition'
 $markerOld=Join-Path $base 'old-profile.json';$markerNew=Join-Path $base 'new-profile.json'
 [IO.File]::WriteAllText($markerOld,'{"profile":"q_combined_dual_arm","modelSha256":"a"}')
 [IO.File]::WriteAllText($markerNew,'{"modelSha256":"a","profile":"q_combined_dual_arm"}')
 Assert-SamePreviewProfile $markerOld $markerNew;Check $true 'marker field order alone is semantically unchanged'
 [IO.File]::WriteAllText($markerNew,'{"modelSha256":"b","profile":"q_combined_dual_arm"}')
 Fails {Assert-SamePreviewProfile $markerOld $markerNew} 'impact cannot inherit a changed model digest'
 [IO.File]::WriteAllText($markerNew,'{"modelSha256":"a","profile":"other"}')
 Fails {Assert-SamePreviewProfile $markerOld $markerNew} 'impact cannot inherit a changed capability marker'
 [IO.File]::WriteAllText($markerNew,'{"modelSha256":"a","profile":"q_combined_dual_arm","extra":true}')
 Fails {Assert-SamePreviewProfile $markerOld $markerNew} 'impact cannot inherit an added configuration field'
 # Existing six-flag receipts keep their gate set; the new paired variant cannot pass without real anatomical input.
 $rf=$flags.PSObject.Copy();$rf|Add-Member -NotePropertyName RoundedMatureContact -NotePropertyValue $true
 Check ((Get-PreviewRequiredGates $rf) -ccontains 'anatomical-contact') 'rounded contact variant requires observed live regional response'
 Check ((Get-PreviewRequiredGates $flags) -cnotcontains 'anatomical-contact') 'old sealed variants keep their verification contract'
 $ff=$rf.PSObject.Copy();$ff|Add-Member -NotePropertyName ReviewedMatureFloorRest -NotePropertyValue $true
 Check ((Get-PreviewExpectedFiles $ff) -ccontains 'models/mature-floor-rest.chart.json') 'floor chart is in the exact opted-in bundle'
 Check ((Get-PreviewRequiredGates $ff) -ccontains 'mature-floor-sit') 'floor package requires its actual menu and support witness'
 Check (((Get-PreviewRequiredGates $ff) -ccontains 'anatomical-passive') -and ((Get-PreviewRequiredGates $rf) -cnotcontains 'anatomical-passive')) 'new release requires both forms of real-canvas passive touch; old sealed versions keep their receipt'
 Check ((Get-PreviewExpectedFiles $rf) -cnotcontains 'models/mature-floor-rest.chart.json') 'unchanged rounded bundles do not acquire or require a floor chart'
 $hf=$ff.PSObject.Copy();$hf|Add-Member -NotePropertyName CourtesyVisits -NotePropertyValue $true
 $hf|Add-Member -NotePropertyName ReviewedMatureHeelSupport -NotePropertyValue $true
 Check ((Get-PreviewRequiredGates $hf).Count -eq 19) 'new heel uses all nineteen full gates and no duplicate walk'
 $badHeel=$hf.PSObject.Copy();$badHeel.PSObject.Properties.Remove('ReviewedMatureFloorRest')
 Fails {Get-PreviewExpectedFiles $badHeel} 'new heel requires verified floor sidecar'
 $badHeel=$hf.PSObject.Copy();$badHeel.PSObject.Properties.Remove('CourtesyVisits')
 Fails {Get-PreviewExpectedFiles $badHeel} 'new heel requires full ordinary visit gate'
 $badHeel=$hf.PSObject.Copy();$badHeel.PSObject.Properties.Remove('RoundedMatureContact')
 Fails {Get-PreviewExpectedFiles $badHeel} 'new heel never replaces older rounded family feature qualification'
 Fails {Assert-PreviewImpactReceipt ([pscustomobject]@{flags=$hf})} 'new heel never inherits scoped receipts'
 $q='27d450cebe5c0d399921c35d11c827c9ca99e7f0ab0eda021432a49102d2422d';$m='04f11ccaf8fe4854c0d49b5b66dd02ff32092c44c5aea5303d83ac9f335fb809';$nav='13e70391626f8b1cceb94431b3f84a9905323c429a41a5a18527cdbbac9d340d';$rear='21e3eba9742807522bba3babb645596cafaf6d16d4d1122f8b61ae29a32c067d';$floor='7314ba7c7230f072771826b111756691038aeb014ead2686739d603cd9700a59'
 $inv=@([pscustomobject]@{path='models/chibi.glb';sha256=$q;bytes=24437544},[pscustomobject]@{path='models/mature.glb';sha256=$m;bytes=13453620},[pscustomobject]@{path='models/navigation-policy.json';sha256=$nav;bytes=19791},[pscustomobject]@{path='models/q-rear-34-35.png';sha256=$rear;bytes=171977},[pscustomobject]@{path='models/mature-floor-rest.chart.json';sha256=$floor;bytes=394888})
 $wm=[pscustomobject]@{version=4;profile='r18-contact-phase-mature-heel-support';chibiSha256=$q;matureSha256=$m;navigationSha256=$nav}
 $im=[pscustomobject]@{version=5;profile='qm-quiet-30hz-mature-heel-support';chibiSha256=$q;matureSha256=$m;chartSha256=$rear}
 Assert-PreviewHeelInventory $inv $wm $im;Check $true 'new exact synthetic metadata pair (not an asset or native gate)'
 $wm.matureSha256='b90dc1ef9df760d7d6dc3fb7e25bb3bd0e3c02f4898e267ec44fdfdf8025339b'
 Fails {Assert-PreviewHeelInventory $inv $wm $im} 'heel marker never aliases old rounded digest'
 $wm.matureSha256=$m;$im.version=4
 Fails {Assert-PreviewHeelInventory $inv $wm $im} 'heel idle must use new exact version'
 $im.version=5;$inv[1].bytes=13453619
 Fails {Assert-PreviewHeelInventory $inv $wm $im} 'heel exact sized model inventory'
 $inv[1].bytes=13453620;$inv[1].sha256='b90dc1ef9df760d7d6dc3fb7e25bb3bd0e3c02f4898e267ec44fdfdf8025339b'
 Fails {Assert-PreviewHeelInventory $inv $wm $im} 'heel manifest cannot seal old rounded bytes'

 $vf=$rf.PSObject.Copy();$vf|Add-Member -NotePropertyName CourtesyVisits -NotePropertyValue $true
 Check (((Get-PreviewRequiredGates $vf) -ccontains 'courtesy-visit') -and ((Get-PreviewRequiredGates $ff) -cnotcontains 'courtesy-visit')) 'new ordinary behavior requires the paired gesture/absence check; old sealed releases unchanged'
 $vf.PSObject.Properties.Remove('RoundedMatureContact')
 Fails {Get-PreviewExpectedFiles $vf} 'visitor policy outside its actual rounded model pair rejected'
 $ff.PSObject.Properties.Remove('RoundedMatureContact')
 Fails {Get-PreviewExpectedFiles $ff} 'floor admission needs the measured rounded M pair'
 $rf.ReviewedRearHair=$false
 Fails {Get-PreviewExpectedFiles $rf} 'rounded variant cannot substitute unknown paint or lose dual quiet admission'
 $one=Candidate 'a111111'
 Fails {Promote-PreviewCandidate $ctx} 'unverified candidate cannot become current'
 Fails {Set-PreviewAccepted $ctx $one @('native-package') ([guid]::NewGuid().ToString('N'))} 'incomplete acceptance rejected'
 Accepted $one
 Check (!(Sid 'current')) 'verification never replaces current'
 Promote-PreviewCandidate $ctx
 Check ((Sid 'current') -ceq $one -and !(Sid 'rollback') -and !(Sid 'candidate-preview')) 'first promotion fills only current'
 $trial=Candidate 'a222222' $true
 Fails {Accepted $trial} 'TrialOnly cannot be accepted for release'
 $two=Candidate 'a333333';Accepted $two
 Check ((Sid 'current') -ceq $one -and @(Get-ChildItem -LiteralPath $trash -Directory).Count -eq 1) 'candidate reuse recycles only managed prior candidate'
 Promote-PreviewCandidate $ctx
 Check ((Sid 'current') -ceq $two -and (Sid 'rollback') -ceq $one) 'second promotion retains prior current as rollback'
 Invoke-PreviewRollback $ctx
 Check ((Sid 'current') -ceq $one -and (Sid 'rollback') -ceq $two) 'explicit rollback swaps exact accepted packages'
 $three=Candidate 'a444444';Accepted $three
 $state.blockPath=Join-Path (Get-PreviewSlot $ctx 'current') 'Aqua.exe'
 Fails {Promote-PreviewCandidate $ctx} 'running current process rejects promotion'
 $state.blockPath=$null
 $ex=Join-Path (Get-PreviewSlot $ctx 'rollback') 'Aqua.exe';$fh=[IO.File]::Open($ex,[IO.FileMode]::Open,[IO.FileAccess]::Read,[IO.FileShare]::None)
 try{Fails {Promote-PreviewCandidate $ctx} 'exclusive real file handle rejects swap'}finally{$fh.Dispose()}
 Check ((Sid 'current') -ceq $one -and (Sid 'rollback') -ceq $two -and (Sid 'candidate-preview') -ceq $three) 'busy failures preserve all slots'
 $payload=Join-Path (Get-PreviewSlot $ctx 'candidate-preview') 'models/chibi.glb';$bytes=[IO.File]::ReadAllBytes($payload)
 [IO.File]::WriteAllText($payload,'changed after acceptance')
 Fails {Promote-PreviewCandidate $ctx} 'changed accepted package rejected'
 [IO.File]::WriteAllBytes($payload,$bytes)
 $state.failureFrom='candidate-preview';$state.failureTo='current'
 Fails {Promote-PreviewCandidate $ctx} 'injected final rename failure not promoted'
 Check ((Sid 'current') -ceq $one -and (Sid 'rollback') -ceq $two -and (Sid 'candidate-preview') -ceq $three -and !(Test-Path (Join-Path $root $script:PreviewJournal))) 'failed promotion restores both original slots'
 $state.failureFrom='.rollback-swap';$state.failureTo='rollback'
 Fails {Invoke-PreviewRollback $ctx} 'rollback final rename failure not reported as success'
 Check ((Sid 'current') -ceq $one -and (Sid 'rollback') -ceq $two) 'failed rollback restores original entry and prior rollback'
 Fails {Get-PreviewSlot $ctx '..\source'} 'traversal rejected'
 # A link from a managed slot to a fixture source must never be followed/recycled.
 $extra=Join-Path (Get-PreviewSlot $ctx 'candidate-preview') 'unexpected.txt';[IO.File]::WriteAllText($extra,'QA evidence')
 Fails {Promote-PreviewCandidate $ctx} 'extra evidence prevents replacement';Check ([IO.File]::Exists($extra)) 'unknown evidence retained'
 [IO.File]::Delete($extra)
 $state.failureFrom='candidate-preview';$state.failureTo='current';$state.failRecovery=$true
 Fails {Promote-PreviewCandidate $ctx} 'double fault preserves recovery journal'
 Check ((Test-Path (Join-Path $root $script:PreviewJournal)) -and (Sid 'rollback') -ceq $one) 'double fault records old current in recovery slot'
 $state.failRecovery=$false
 Check ((Repair-PreviewTransaction $ctx) -eq 'restored' -and (Sid 'current') -eq $one -and (Sid 'rollback') -eq $two) 'explicit journal recovery restores original path'
 $state.failRecycle=$true
 Promote-PreviewCandidate $ctx
 Check ((Sid 'current') -eq $three) 'post-commit recycle failure reports deferred cleanup, not false failed promotion'
 Check ((Sid 'current') -ceq $three -and (Sid 'rollback') -ceq $one -and (Test-Path (Join-Path $root $script:PreviewJournal)) -and (Sid '.rollback-displaced') -ceq $two) 'successful new current and recoverable former rollback kept'
 $state.failRecycle=$false
 Check ((Repair-PreviewTransaction $ctx) -eq 'promoted' -and !(Test-Path (Join-Path $root $script:PreviewJournal)) -and !(Sid '.rollback-displaced')) 'retry recycles only displaced verified package'
 # Simulate actual non-link sentinel outside the root, and use a junction if allowed.
 $outside=Join-Path $base 'unrelated-source';[IO.Directory]::CreateDirectory($outside)|Out-Null;[IO.File]::WriteAllText((Join-Path $outside 'sentinel'),'source')
 $junction=Get-PreviewSlot $ctx 'candidate-preview'
 try{New-Item -ItemType Junction -Path $junction -Target $outside -ErrorAction Stop|Out-Null;Fails {Read-PreviewOptional $ctx 'candidate-preview'} 'junction/reparse path rejected';Check ([IO.File]::Exists((Join-Path $outside 'sentinel'))) 'source outside root untouched'}
 catch {if(Test-Path -LiteralPath $junction){throw};Write-Host "SKIP junction creation unavailable"}
 Write-Host "Fixture passed $checks checks."
}finally{$lock.Dispose()}
# Keep failures for diagnosis. A successful run only created synthetic data
# inside this exact nonce directory. Unlink its one known fixture junction
# without following it; any unexpected link leaves the evidence untouched.
if($KeepFixture){Write-Host "Synthetic fixture retained at $base";return}
$resolved=[IO.Path]::GetFullPath((Resolve-Path -LiteralPath $base).Path)
$temp=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
if([IO.Path]::GetDirectoryName($resolved) -ine $temp -or [IO.Path]::GetFileName($resolved) -notmatch '^aqua-preview-fixture-[0-9a-f]{32}$' -or $resolved -ine [IO.Path]::GetFullPath($base)){throw 'Refusing fixture cleanup outside its unique temp root'}
$j=Get-Item -Force -LiteralPath $junction -ErrorAction SilentlyContinue
if($j -and ($j.Attributes -band [IO.FileAttributes]::ReparsePoint)){
 if($j.LinkType -ne 'Junction' -or @($j.Target).Count -ne 1 -or [IO.Path]::GetFullPath([string]@($j.Target)[0]) -ine [IO.Path]::GetFullPath($outside)){throw 'Unrecognised fixture link; directory retained'}
 [IO.Directory]::Delete($j.FullName)
}
$todo=New-Object 'Collections.Generic.Stack[string]';$todo.Push($resolved)
while($todo.Count){
 $current=Get-Item -Force -LiteralPath ($todo.Pop())
 if($current.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected link in fixture; directory retained'}
 foreach($entry in Get-ChildItem -Force -LiteralPath $current.FullName){
  if($entry.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected link in fixture; directory retained'}
  if($entry.PSIsContainer){$todo.Push($entry.FullName)}
 }
}
[IO.Directory]::Delete($resolved,$true)
Write-Host 'Successful synthetic fixture removed.'
