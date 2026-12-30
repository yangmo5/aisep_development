[CmdletBinding()]
param([ValidateSet('start','stop','restart','status','prelogin')][string]$Action)
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
if ($Action -eq 'prelogin') {
  Write-Host '1: Native app - teacher'
  Write-Host '2: Native app - student A'
  Write-Host '3: Native app - student B'
  Write-Host '4: Harness app - teacher'
  Write-Host '5: Harness app - student A'
  Write-Host '6: Harness app - student B'
  $choice = Read-Host 'Choose 1-6'
  $choices = @{
    '1'=@('native','teacher'); '2'=@('native','student-a'); '3'=@('native','student-b')
    '4'=@('harness','teacher'); '5'=@('harness','student-a'); '6'=@('harness','student-b')
  }
  if (-not $choices.ContainsKey($choice)) { throw 'Invalid choice.' }
  & node (Join-Path $PSScriptRoot 'prelogin.mjs') --app $choices[$choice][0] --role $choices[$choice][1]
} else {
  & node (Join-Path $PSScriptRoot 'control.mjs') $Action
}
if ($LASTEXITCODE -ne 0) { Write-Host 'Operation failed; review the message above.' }
if ($Action -ne 'prelogin') { Read-Host 'Press Enter to close' | Out-Null }
exit $LASTEXITCODE
