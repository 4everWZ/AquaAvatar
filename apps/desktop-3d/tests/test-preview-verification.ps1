#requires -Version 5.1
param([string]$SourceDirectory=(Join-Path $PSScriptRoot '..'),[switch]$KeepFixture)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
. (Join-Path $SourceDirectory 'preview-delivery.ps1')
$base=Join-Path ([IO.Path]::GetTempPath()) ('aqua-verification-fixture-'+[guid]::NewGuid().ToString('N'))
$repo=Join-Path $base 'repo';$root=Join-Path $repo '.local/deliveries';$app=Join-Path $repo 'apps/desktop-3d';$runtime=Join-Path $repo '.local/reviews/runtime';$bin=Join-Path $base 'bin';$trash=Join-Path $base 'synthetic-trash'
foreach($p in @($root,$runtime,$bin,$trash,(Join-Path $app 'tests'))){[IO.Directory]::CreateDirectory($p)|Out-Null}
$checks=0
function Check([bool]$ok,[string]$label){if(!$ok){throw "FAILED $label"};$script:checks++;Write-Host "PASS $label"}
$nl=[Environment]::NewLine
# Use the actual function's AST, not a second copy of the gate plan.
$tk=$null;$errors=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile((Join-Path $SourceDirectory 'package-local.ps1'),[ref]$tk,[ref]$errors)
if($errors.Count){throw ($errors|Out-String)}
$f=$ast.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Test-ExistingPreviewCandidate'},$true)
if(!$f){throw 'Missing actual gate runner'}
$entry=Join-Path $app 'package-local.ps1'
$runner=@'
param([string]$Root,[string]$RepoRoot)
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
. (Join-Path $PSScriptRoot 'preview-delivery.ps1')
'@ + $nl + $f.Extent.Text + $nl + @'
$ctx=New-PreviewLifecycle $Root -ProcessProbe {@()}
$lock=Enter-PreviewLock $ctx
try { Test-ExistingPreviewCandidate $ctx; exit 0 } catch { Write-Host $_.Exception.Message; exit 7 } finally { $lock.Dispose() }
'@
[IO.File]::WriteAllText($entry,$runner,[Text.UTF8Encoding]::new($true))
[IO.File]::Copy((Join-Path $SourceDirectory 'preview-delivery.ps1'),(Join-Path $app 'preview-delivery.ps1'))
$stubSource=Join-Path $app 'tests/stub.py'
$stub=@'
import json,os,sys
from pathlib import Path
a=sys.argv[1:]
n=Path(a[1] if a[0]=="-B" else a[0]).name
if n=="rear_hair_review.py":g="idle-pair"
elif n=="ordinary_presence_host.py" and "--with-q-courtesy-binding" in a:g="courtesy-ordinary"
elif n=="ordinary_presence_host.py" and "--with-window-layout" in a:
 g="native-ordinary-layout"
 assert "--with-local-stroll" in a and "--expect-mature-heel-support" not in a
 # A second native-package attempt must not overwrite its predecessor.
 out=Path(a[a.index("--output")+1]);out.mkdir(exist_ok=False)
elif n=="ordinary_presence_host.py" and "--with-local-functions" in a:
 g="native-ordinary-functions"
 out=Path(a[a.index("--output")+1]);assert out.parent.is_dir();out.mkdir(exist_ok=False)
elif n=="ordinary_presence_host.py" and "--with-local-play" in a:
 mature="--mature-reading-only" in a
 g="native-ordinary-reading-mature" if mature else "native-ordinary-play-q"
 out=Path(a[a.index("--output")+1]);assert out.parent.is_dir() and out.name==("local-reading-mature" if mature else "local-play-q");out.mkdir(exist_ok=False)
elif "--with-q-courtesy" in a:g="courtesy-pointer"
elif n=="native_walk_host.py":g="classic-walk" if "--classic-paint" in a else "walk-"+a[a.index("--form")+1]+("-mirror" if "--mirror" in a else "")
elif "--test-package-idle-profile" in a:g="idle-"+a[a.index("--test-package-idle-profile")+1]
elif "--test-package-desk" in a:g="classic-desk" if "--classic-paint" in a else "desk"
elif "--test-package-air-ball" in a:g="air-ball-journey"
elif "--test-package-body" in a:g="anatomical-passive" if "--with-anatomical-passive-path" in a else "anatomical-contact" if "--with-anatomical-touch" in a else "body-contact"
elif "--test-package-resource" in a:g="mature-floor-sit"
elif "--test-package-editor" in a:g="editor-routing"
elif "--test-package-memory-edit" in a:g="memory-edit"
else:g="native-package"
with open(os.environ["FIXTURE_CALLS"],"a",encoding="utf8") as f:f.write(g+"\n")
print("synthetic only",g,flush=True)
if g==os.environ.get("FIXTURE_FAIL"):sys.exit(9)
token=os.environ["FIXTURE_TOKEN"]
if g in ("idle-active","idle-rollback") and g!=os.environ.get("FIXTURE_STALE"):
 p=Path(os.environ["FIXTURE_RUNTIME"])/("desktop-idle-package-"+g[5:]+".json")
 p.write_text(json.dumps(dict(synthetic=True,mode=g,token=token)),encoding="utf8")
if g=="idle-pair":
 for p in a[-2:]:
  if json.loads(Path(p).read_text())["token"]!=token:sys.exit(11)
sys.exit(0)
'@
[IO.File]::WriteAllText($stubSource,$stub,[Text.UTF8Encoding]::new($false))
$pythonExe=(Get-Command python.exe -ErrorAction Stop).Source
[IO.File]::WriteAllText((Join-Path $bin 'python.cmd'),('@echo off'+$nl+'"%FIXTURE_PYTHON%" "%FIXTURE_STUB%" %*'+$nl+'exit /b %ERRORLEVEL%'+$nl),[Text.Encoding]::ASCII)
[IO.File]::WriteAllText((Join-Path $repo '.gitignore'),'.local/'+$nl,[Text.Encoding]::ASCII)
function Git-Local([string[]]$Arguments){& git -C $repo @Arguments|Out-Host;if($LASTEXITCODE -ne 0){throw 'fixture git failed'}}
Git-Local @('init','--quiet');Git-Local @('add','.');Git-Local @('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--quiet','-m','synthetic fixture')
$ctx=New-PreviewLifecycle $root -RecycleAction {param($p)[IO.Directory]::Move($p,(Join-Path $trash ([guid]::NewGuid().ToString('N'))))} -ProcessProbe {@()}
$flags=[pscustomobject]@{ReviewedChibiExpression=$false;ReviewedCombinedChibi=$true;ReviewedWalkingProfile=$true;ReviewedQuietIdle=$true;ReviewedRearHair=$true;RearHairQuietIdleTrial=$false;RoundedMatureContact=$true;ReviewedMatureFloorRest=$true;CourtesyVisits=$true}
function Candidate {
 $lock=Enter-PreviewLock $ctx
 try{$stage='.stage-'+[guid]::NewGuid().ToString('N');$p=Get-PreviewSlot $ctx $stage;[IO.Directory]::CreateDirectory((Join-Path $p 'models'))|Out-Null
 foreach($f in Get-PreviewExpectedFiles $flags){[IO.File]::WriteAllText((Join-Path $p $f),"synthetic "+$stage+" "+$f)}
 $id=New-PreviewSeal $ctx $stage 'a111111' $flags $false;Publish-PreviewCandidate $ctx $stage;return $id
 }finally{$lock.Dispose()}
}
$progress=Join-Path $root '.preview-verification.json';$calls=Join-Path $base 'calls.txt'
$oldPath=$env:PATH;$env:PATH="$bin;$oldPath";$env:FIXTURE_PYTHON=$pythonExe;$env:FIXTURE_STUB=$stubSource;$env:FIXTURE_CALLS=$calls;$env:FIXTURE_RUNTIME=$runtime
$ps=(Get-Command powershell.exe).Source
function Run([string]$Fail,[bool]$Success=$false,[string]$Stale=''){
 [IO.File]::WriteAllText($calls,'')
 $env:FIXTURE_FAIL=$Fail;$env:FIXTURE_STALE=$Stale;$env:FIXTURE_TOKEN=[guid]::NewGuid().ToString('N')
 & $ps -NoLogo -NoProfile -NonInteractive -File $entry -Root $root -RepoRoot $repo | Out-Host
 Check (($LASTEXITCODE -eq 0) -eq $Success) "stand-in child expected exit ($Fail/$Stale)"
 return @([IO.File]::ReadAllLines($calls))
}
function Record {ConvertFrom-Json -InputObject ([IO.File]::ReadAllText($progress))}
try{
 $id=Candidate;$a=@(Run 'native-ordinary-functions')
 Check (($a -join ',') -eq 'native-package,native-ordinary-layout,native-ordinary-functions' -and @((Record).completed).Count -eq 0 -and (Record).lastFailure.gates[0] -eq 'native-package') 'ordinary failure cannot seal the partial native gate'
 $a=@(Run 'native-ordinary-reading-mature')
 Check (($a -join ',') -eq 'native-package,native-ordinary-layout,native-ordinary-functions,native-ordinary-play-q,native-ordinary-reading-mature' -and @((Record).completed).Count -eq 0 -and (Record).lastFailure.gates[0] -eq 'native-package') 'M ordinary standing reading failure cannot seal Q or previous native legs'
 $a=@(Run 'body-contact')
 Check (($a -join ',') -eq 'native-package,native-ordinary-layout,native-ordinary-functions,native-ordinary-play-q,native-ordinary-reading-mature,desk,air-ball-journey,body-contact') 'native group restarts its actual command legs; actual prefix'
 $r=Record;Check ($r.candidateId -eq $id -and @($r.completed).Count -eq 3 -and $r.lastFailure.gates[0] -eq 'body-contact') 'only exit-zero gates stored'
 Check ((Read-PreviewBundle $ctx 'candidate-preview').Data.state -eq 'prepared') 'partial progress not acceptance'
 $docDir=Join-Path $repo 'docs';[IO.Directory]::CreateDirectory($docDir)|Out-Null;[IO.File]::WriteAllText((Join-Path $docDir 'research.md'),'untracked unrelated research')
 [IO.File]::WriteAllText((Join-Path $root '.preview-verification.tmp'),'interrupted partial write')
 $ab=@(Run 'courtesy-ordinary')
 Check ($ab[0] -eq 'body-contact' -and $ab[-2] -eq 'courtesy-pointer' -and $ab[-1] -eq 'courtesy-ordinary' -and ((Record).completed.gates -cnotcontains 'courtesy-visit')) 'no visit receipt from a positive gesture without the ordinary model round-trip'
 $b=@(Run 'idle-rollback')
 Check ($b[0] -eq 'courtesy-pointer' -and $b[1] -eq 'courtesy-ordinary' -and $b -cnotcontains 'native-package' -and $b -cnotcontains 'native-ordinary-layout' -and $b -cnotcontains 'native-ordinary-functions' -and $b -cnotcontains 'native-ordinary-play-q' -and $b -cnotcontains 'native-ordinary-reading-mature' -and $b[-2] -eq 'idle-active' -and $b[-1] -eq 'idle-rollback') 'new process resumes despite unrelated docs and interrupted temp, idle pair fails as one'
 $r=Record;Check (@($r.completed|ForEach-Object{$_.gates}|Where-Object{$_ -like 'idle-*'}).Count -eq 0 -and !(Test-Path -LiteralPath (Join-Path $root '.preview-verification.tmp'))) 'no partial pair receipt; abandoned temp retired'
 $dir=Join-Path $runtime ("candidate-a111111-"+$r.verificationId+"-painted-idle")
 $c=@(Run '' $false 'idle-active');Check (($c -join ',') -eq 'idle-active') 'exit zero with stale report does not accept pair'
 Check ([IO.File]::Exists((Join-Path $dir 'previous-active.log')) -and [IO.File]::Exists((Join-Path $dir 'previous-rollback.log'))) 'previous real failure logs kept'
 $d=@(Run '' $true);Check (($d -join ',') -eq 'idle-active,idle-rollback,idle-pair') 'restarts both modes and same-attempt comparison'
 $bundle=Read-PreviewBundle $ctx 'candidate-preview'
 Check ($bundle.Data.state -eq 'accepted' -and @($bundle.Data.gates).Count -eq 19 -and !(Compare-Object @(Get-PreviewRequiredGates $flags) @($bundle.Data.gates) -CaseSensitive)) 'includes ordinary visitor acceptance'
 Check (!(Test-Path -LiteralPath $progress) -and !(Test-Path -LiteralPath (Get-PreviewSlot $ctx 'current'))) 'progress cleaned; current unchanged'
 $one=Candidate;$null=Run 'desk';$two=Candidate;$n=@(Run 'native-package')
 Check ($one -ne $two -and ($n -join ',') -eq 'native-package') 'new build id/inventory invalidates'
 $exe=Join-Path (Get-PreviewSlot $ctx 'candidate-preview') 'Aqua.exe';$orig=[IO.File]::ReadAllBytes($exe);[IO.File]::WriteAllText($exe,'changed synthetic executable')
 $z=@(Run '');Check ($z.Count -eq 0) 'changed actual exe never executes'
 [IO.File]::WriteAllBytes($exe,$orig)
 $null=Run 'desk';$saved=[IO.File]::ReadAllBytes($stubSource);[IO.File]::AppendAllText($stubSource,$nl+'# dirty')
 $dirty=@(Run 'native-package');Check (($dirty -join ',') -eq 'native-package' -and !(Test-Path -LiteralPath $progress)) 'dirty test code invalidates'
 [IO.File]::WriteAllBytes($stubSource,$saved);$null=Run 'desk'
 [IO.File]::AppendAllText($stubSource,$nl+'# committed');Git-Local @('add','apps/desktop-3d/tests/stub.py');Git-Local @('-c','user.name=Fixture','-c','user.email=fixture@example.invalid','commit','--quiet','-m','test change')
 $changed=@(Run 'native-package');Check (($changed -join ',') -eq 'native-package') 'changed committed QA invalidates'
 $null=Run 'desk';$r=Record;$r.completed[0].exitCode=9;[IO.File]::WriteAllText($progress,($r|ConvertTo-Json -Depth 8),[Text.UTF8Encoding]::new($false))
 $bad=@(Run 'native-package');Check (($bad -join ',') -eq 'native-package') 'nonzero receipt invalid'
 foreach($value in @('{','')){[IO.File]::WriteAllText($progress,$value);$bad=@(Run 'native-package');Check (($bad -join ',') -eq 'native-package') 'malformed or empty progress invalid'}
 Write-Host "Fixture passed $checks checks."
}finally{$env:PATH=$oldPath;foreach($var in @('FIXTURE_PYTHON','FIXTURE_STUB','FIXTURE_CALLS','FIXTURE_RUNTIME','FIXTURE_FAIL','FIXTURE_TOKEN','FIXTURE_STALE')){Remove-Item ('Env:'+$var) -ErrorAction SilentlyContinue}}
if($KeepFixture){Write-Host "Synthetic fixture retained at $base";return}
$resolved=Assert-PreviewDirectory $base;$temp=[IO.Path]::GetFullPath([IO.Path]::GetTempPath()).TrimEnd('\')
if([IO.Path]::GetDirectoryName($resolved) -ine $temp -or [IO.Path]::GetFileName($resolved) -notmatch '^aqua-verification-fixture-[a-f0-9]{32}$'){throw 'Refusing fixture cleanup outside its unique temp root'}
$todo=New-Object 'Collections.Generic.Stack[string]';$todo.Push($resolved)
while($todo.Count){$current=Get-Item -Force -LiteralPath ($todo.Pop());if($current.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected fixture link'}
 foreach($x in Get-ChildItem -Force -LiteralPath $current.FullName){if($x.Attributes -band [IO.FileAttributes]::ReparsePoint){throw 'Unexpected fixture link'};if($x.PSIsContainer){$todo.Push($x.FullName)}}}
Remove-Item -LiteralPath $resolved -Recurse -Force -ErrorAction Stop
