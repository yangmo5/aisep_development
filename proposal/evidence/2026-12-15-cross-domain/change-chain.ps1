. ./local.ps1
Get-Process -Id 72140 -ErrorAction SilentlyContinue | Wait-Process -Timeout 1500
$restart=Get-Content -LiteralPath 'deployment-chain-restart.json' -Encoding utf8 -Raw | ConvertFrom-Json
$original=Get-Content -LiteralPath 'deployment-chain-first.json' -Encoding utf8 -Raw | ConvertFrom-Json
if($restart.browser -and $restart.after -eq 'running' -and $restart.revision -eq 'rev_001' -and $restart.dataDirectory -eq $original.dataDirectory -and !(Test-Path -LiteralPath 'chain-five.log')){ Start-AisepResearchRun 'chain-five' @('upgrade.mjs','chain5day','D18','deliver-chain2','engineering9','change','--live') }
