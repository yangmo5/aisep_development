$env:NODE_PATH='C:/Program Files/WindowsApps/OpenAI.CodexPrimaryRuntime.v26-1215-108-0_26.1215.108.0_x64__3k8sg7r9htsxt/dependencies/node/node_modules'
function Start-AisepResearchRun([string]$label,[string[]]$parameters){
 if ((Test-Path -LiteralPath "$label.log") -or (Test-Path -LiteralPath "$label.err")){throw 'Run label exists'}
 $p=Start-Process -FilePath (Get-Command node).Source -WindowStyle Hidden -ArgumentList $parameters -WorkingDirectory (Get-Location).Path -RedirectStandardOutput "$label.log" -RedirectStandardError "$label.err" -PassThru
 Add-Content -LiteralPath './jobs.tsv' -Value "$(Get-Date -Format O)`t$label`t$($p.Id)`t$parameters"; Write-Output "$label $($p.Id)"
}
