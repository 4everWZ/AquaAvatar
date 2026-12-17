param(
    [Parameter(Mandatory=$true)][ValidatePattern('^run-[a-zA-Z0-9]{6}$')][string]$RunName,
    [Parameter(Mandatory=$true)][ValidatePattern('^alpha\.[0-9]+$')][string]$Package,
    [Parameter(Mandatory=$true)][ValidatePattern('^[a-z-]+-[124]$')][string]$Scenario,
    [ValidatePattern('^AquaQA_[0-9a-f]{32}$')][string]$PrivateDesktop
)

$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..\..\..\..'))
$work = Join-Path $root "tmp\desktop-qa\$RunName\worker"
$release = Join-Path $root ".local\desktop-release\AquaAvatar-2.0.0-$Package-win32-x64"

function Assert-LocalEntry([string]$Path) {
    $node = Get-Item -LiteralPath $Path -Force
    while ($node.FullName -ne $root) {
        if (($node.Attributes -band [IO.FileAttributes]::ReparsePoint) -ne 0) { throw 'Linked path' }
        if ($node -is [IO.FileInfo]) { $node = $node.Directory } else { $node = $node.Parent }
        if (!$node) { throw 'Unexpected location' }
    }
}

function Copy-OfflineInputs([bool]$Drop) {
    $exe = Join-Path $release 'AquaAvatar.exe'
    Assert-LocalEntry $exe
    [IO.File]::Copy($exe, (Join-Path $work 'AquaAvatar.exe'), $false)
    if (!$Drop) { return }

    $assets = Join-Path $release 'characters\drop-demo'
    $files = @('manifest.json','dew.png','foam.png')
    foreach ($file in $files) { Assert-LocalEntry (Join-Path $assets $file) }
    $manifest = Get-Content -LiteralPath (Join-Path $assets 'manifest.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    if ($manifest.character.id -cne 'drop-demo') { throw 'Unexpected character id' }
    $characters = Join-Path $work 'characters'
    if (Test-Path -LiteralPath $characters) { throw 'Occupied destination' }
    $target = Join-Path $characters 'drop-demo'
    [void][IO.Directory]::CreateDirectory($target)
    foreach ($file in $files) { [IO.File]::Copy((Join-Path $assets $file), (Join-Path $target $file), $false) }
}

try {
    Assert-LocalEntry $work
    $cases = Get-Content -LiteralPath (Join-Path $PSScriptRoot 'scenarios.json') -Raw -Encoding UTF8 | ConvertFrom-Json
    $arguments = $cases.PSObject.Properties[$Scenario].Value
    if (!$arguments -or $args.Count) { throw 'Unsupported scenario' }
    if (!$PrivateDesktop -and @(Get-ChildItem -LiteralPath $work -Force).Count) { throw 'Workspace occupied' }

    # Only this process and its private children receive these environment changes.
    $env:TEMP = $env:TMP = $work
    Get-ChildItem Env: | Where-Object { $_.Name -match '^(WEBVIEW2_|AQUA_)' } | ForEach-Object {
        [Environment]::SetEnvironmentVariable($_.Name, $null, 'Process')
    }
    Add-Type -Path (Join-Path $PSScriptRoot 'PrivateDesktop.cs')
    if ($PrivateDesktop) {
        Copy-OfflineInputs ($arguments -contains 'drop-demo')
        exit [PrivateDesktop]::Verify($PrivateDesktop, $work, ($arguments -join ' '))
    }
    exit [PrivateDesktop]::Run($PSCommandPath, $work, $RunName, $Package, $Scenario)
} catch {
    [Console]::Error.WriteLine('Isolated QA could not start (launcher line ' + $_.InvocationInfo.ScriptLineNumber + ').')
    exit 77
}
