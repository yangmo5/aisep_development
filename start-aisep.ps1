[CmdletBinding()]
param(
    [int]$Port,
    [string]$DataDir,
    [string]$Workflow,
    [switch]$NoBrowser,
    [switch]$Legacy,
    [switch]$CheckConfig
)
$ErrorActionPreference = 'Stop'
$entry = if ($Legacy) { 'code\studio.mjs' } else { 'code\studio-prototype\local\start.mjs' }
$studio = Join-Path $PSScriptRoot $entry
$options = @('--reuse')
if ($PSBoundParameters.ContainsKey('Port')) { $options += "--port=$Port" }
if ($PSBoundParameters.ContainsKey('DataDir')) { $options += "--data-dir=$DataDir" }
if ($PSBoundParameters.ContainsKey('Workflow')) { $options += "--workflow=$Workflow" }
if ($CheckConfig) { $options += '--check-config' }
& node $studio @options | ForEach-Object {
    Write-Output $_
    if (-not $CheckConfig -and -not $NoBrowser -and $_ -match '^AISEP Studio (http://127\.0\.0\.1:\d+)\s') {
        Start-Process -FilePath $Matches[1]
    }
}
exit $LASTEXITCODE
