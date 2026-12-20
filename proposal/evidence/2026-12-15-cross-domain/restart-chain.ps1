. ./local.ps1
Get-Process -Id 100184 -ErrorAction SilentlyContinue | Wait-Process -Timeout 1500
$first=Get-Content -LiteralPath 'deployment-chain-first.json' -Encoding utf8 -Raw | ConvertFrom-Json
if($first.browser -and $first.after -eq 'running' -and $first.revision -eq 'rev_001' -and !(Test-Path -LiteralPath 'chain-deploy-restart.log')){ Start-AisepResearchRun 'chain-deploy-restart' @('deploy.mjs','build-chain1','chain-restart','existing','original') }
