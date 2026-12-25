#requires -Version 5.1
param([string]$SourceDirectory=(Join-Path $PSScriptRoot '..'))
Set-StrictMode -Version Latest
$ErrorActionPreference='Stop'
. (Join-Path $SourceDirectory 'preview-delivery.ps1')
$errors=$null;$tokens=$null
$ast=[System.Management.Automation.Language.Parser]::ParseFile((Join-Path $SourceDirectory 'package-local.ps1'),[ref]$tokens,[ref]$errors)
if($errors.Count){throw ($errors|Out-String)}
$f=$ast.Find({param($n) $n -is [System.Management.Automation.Language.FunctionDefinitionAst] -and $n.Name -eq 'Test-ExistingPreviewCandidate'},$true)
if(!$f){throw 'missing actual gate runner'}
. ([scriptblock]::Create($f.Extent.Text.Replace('$PSScriptRoot','$SourceDirectory')))
# Pure construction witness: actual existing package gate function runs with a fake
# already-validated manifest and a no-action receipt collector. No external commands.
$repoRoot=$SourceDirectory
$flags=[pscustomobject]@{ReviewedChibiExpression=$false;ReviewedCombinedChibi=$true;ReviewedWalkingProfile=$true;ReviewedQuietIdle=$true;ReviewedRearHair=$true;RearHairQuietIdleTrial=$false;RoundedMatureContact=$true;ReviewedMatureFloorRest=$true;CourtesyVisits=$true;ReviewedMatureHeelSupport=$true}
$script:gates=@{};$script:modifier=@{};$script:body=@{}
function Assert-NoPreviewTransaction($c){}
function Read-PreviewBundle($c,$slot){[pscustomobject]@{Path=$SourceDirectory;Data=[pscustomobject]@{kind='release';state='prepared';version='abcdef1';flags=$flags}}}
function Assert-PreviewIdle($c,$b){}
function New-PreviewVerification($c,$b,$r){[pscustomobject]@{Data=[pscustomobject]@{verificationId='00000000000000000000000000000001'}}}
function Invoke-PreviewVerificationGate($v,[string[]]$names,[scriptblock]$action){
 foreach($n in $names){
  $script:body[$n]=$action.ToString()
  $script:modifier[$n]=@($heelExpectation)
  if($n -like 'walk-*'){$script:gates[$n]=@($walkArguments)}
  elseif($n -eq 'classic-walk'){$script:gates[$n]=@($classicWalk)}
  elseif($n -eq 'native-package'){$script:gates[$n]=@($ordinaryLayoutArguments);$script:localFunctions=@($ordinaryFunctionArguments);$script:playQ=@();$script:readingM=@();if($rounded){$script:playQ=@($ordinaryPlayArguments);$script:readingM=@($ordinaryReadingArguments)}}
  elseif($n -eq 'desk'){$script:gates[$n]=@($deskArguments)}
  elseif($n -eq 'classic-desk'){$script:gates[$n]=@($classicDesk)}
 }
}
function Complete-PreviewVerification($v){}
function Write-Host {} # suppress the real runner success banner in this no-action fixture
Test-ExistingPreviewCandidate ([pscustomobject]@{})
if(Compare-Object @($body.Keys|Sort-Object) @(Get-PreviewRequiredGates $flags) -CaseSensitive){throw 'gates differ'}
$layout=$gates['native-package']
if($layout -cnotcontains '--with-window-layout' -or $layout -cnotcontains '--with-local-stroll' -or $layout -cnotcontains '--expect-mature-heel-support' -or $layout -cnotcontains '--package' -or $layout -cnotcontains '--output' -or $body['native-package'] -cnotmatch '@ordinaryLayoutArguments'){throw 'ordinary package layout/stroll not wired inside existing native gate'}
if($localFunctions -cnotcontains '--with-local-functions' -or $localFunctions -cnotcontains '--package' -or $localFunctions -cnotcontains '--output' -or $body['native-package'] -cnotmatch '@ordinaryFunctionArguments'){throw 'ordinary local functions not inside existing native gate'}
if($playQ -cnotcontains '--with-local-play' -or $playQ -ccontains '--mature-reading-only' -or $readingM -cnotcontains '--with-local-play' -or $readingM -cnotcontains '--mature-reading-only' -or (Split-Path -Leaf $playQ[[array]::IndexOf($playQ,'--output')+1]) -ne 'local-play-q' -or (Split-Path -Leaf $readingM[[array]::IndexOf($readingM,'--output')+1]) -ne 'local-reading-mature' -or $body['native-package'] -cnotmatch '(?s)if \(\$rounded\).*@ordinaryPlayArguments.*@ordinaryReadingArguments'){throw 'ordinary play/reading are not exact separate legs of the existing rounded native gate'}
foreach($n in @('walk-mature','walk-mature-mirror')){
 $a=$gates[$n]
 if($a -cnotcontains '--raf-mode' -or $a -cnotcontains 'legacy' -or $a -cnotcontains '--with-shoe-material' -or $a -cnotcontains 'heel-support-mature' -or $a -ccontains '--expect-rear-hair'){throw "bad new M gate $n"}
}
foreach($n in @('walk-chibi','walk-chibi-mirror','classic-walk')){
 $a=$gates[$n]
 if($a -cnotcontains 'heel-support-mature' -or $a -ccontains '--with-shoe-material'){throw "bad unchanged Q gate $n"}
}
foreach($n in @('desk','classic-desk')){
 if($gates[$n] -cnotcontains '--expect-rounded-desk-model' -or $gates[$n] -cnotcontains '--expect-mature-heel-support'){throw "bad expected desk marker $n"}
}
foreach($n in @('mature-floor-sit','courtesy-visit','idle-active','idle-rollback')){
 if($modifier[$n] -cnotcontains '--expect-mature-heel-support' -or $body[$n] -cnotmatch '(?:@heelExpectation|\$heelExpectation)'){throw "bad expectation wiring $n"}
}
$flags.ReviewedMatureHeelSupport=$false
Test-ExistingPreviewCandidate ([pscustomobject]@{})
if($playQ -cnotcontains '--with-local-play' -or $readingM -cnotcontains '--mature-reading-only'){throw 'older rounded family must use same play/reading legs'}
$flags.RoundedMatureContact=$false;$flags.ReviewedMatureFloorRest=$false;$flags.CourtesyVisits=$false
Test-ExistingPreviewCandidate ([pscustomobject]@{})
$legacy=$gates['native-package']
if($legacy -cnotcontains '--with-window-layout' -or $legacy -ccontains '--with-local-stroll' -or $legacy -ccontains '--expect-mature-heel-support'){throw 'legacy ordinary layout incorrectly claims exact contact-phase stroll'}
if($playQ.Count -or $readingM.Count){throw 'legacy must not acquire rounded ordinary play/reading'}
Write-Output "Pure exact gate argument construction passed: $($body.Count) unchanged gate names, two M actual RAF shoe witnesses, no commands executed"
