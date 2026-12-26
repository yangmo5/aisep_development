param(
    [Parameter(Mandatory)][string]$NodePath,
    [Parameter(Mandatory)][string]$Probe,
    [Parameter(Mandatory)][string]$DataDir
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$child = & $NodePath $Probe "--data-dir=$DataDir"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
[ordered]@{
    cwd = (Get-Location).Path
    TEMP = $env:TEMP
    TMP = $env:TMP
    TMPDIR = $env:TMPDIR
    dataDir = $DataDir
    child = ($child | ConvertFrom-Json)
} | ConvertTo-Json -Depth 4 -Compress
