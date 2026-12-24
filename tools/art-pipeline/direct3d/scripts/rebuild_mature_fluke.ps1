param(
 [Parameter(Mandatory=$true)][string]$SourceModels,
 [Parameter(Mandatory=$true)][string]$Output,
 [Parameter(Mandatory=$true)][string]$Blender,
 [string]$Python="python"
)
$ErrorActionPreference='Stop'
$src=(Resolve-Path -LiteralPath $SourceModels).Path
$dst=[IO.Path]::GetFullPath($Output)
$expectedSource='95EED157DBA64980959F5E1B1E56ECF6AE7FA4384CF66D8D99A61CBA2378C8FE'
$expectedFinal='B90DC1EF9DF760D7D6DC3FB7E25BB3BD0E3C02F4898E267EC44FDFDF8025339B'
if((Get-FileHash -LiteralPath (Join-Path $src 'mature.glb')).Hash -ne $expectedSource){throw 'Expected exact selected original r18 M carrier'}
if(Test-Path -LiteralPath $dst){if((Get-ChildItem -LiteralPath $dst -Force|Measure-Object).Count){throw 'Use your explicitly selected new empty output directory; no overwrite or deletion'}}
else{New-Item -ItemType Directory -Path $dst|Out-Null}
& $Python (Join-Path $PSScriptRoot 'build_mature_fluke_cap.py') $src $dst
if($LASTEXITCODE -ne 0){throw 'Planform geometry did not pass'}
& $Blender --background --factory-startup --disable-autoexec --threads 1 --python-exit-code 1 --python (Join-Path $PSScriptRoot 'repair_mature_fluke_cap.py') -- $dst $src
if($LASTEXITCODE -ne 0){throw 'Cap separation did not pass'}
$candidate=Join-Path $dst 'mature-rounded-candidate.glb'
if(!(Test-Path -LiteralPath $candidate)){throw 'No corrected candidate'}
$sha=(Get-FileHash -LiteralPath $candidate).Hash
if($sha -ne $expectedFinal){throw "Unexpected reconstructed bytes: $sha; no model certification"}
Write-Output $candidate
Write-Output "SHA256 $sha (new isolated asset; no daily install or original certification)"
