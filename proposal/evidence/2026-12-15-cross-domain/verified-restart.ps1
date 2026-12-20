function Stop-AisepCrossService([string]$run='studio'){
 $dir=Resolve-Path -LiteralPath '../../../code/data/cross-showcase-apps'
 $instance=Get-Content -LiteralPath (Join-Path $dir "$run.instance.json") -Raw | ConvertFrom-Json
 if ($instance.run -ne $run) {throw 'Name mismatch'}
 $url=[uri]$instance.url; $listener=Get-NetTCPConnection -LocalAddress $url.Host -LocalPort $url.Port -State Listen -ErrorAction Stop
 if($listener.OwningProcess -ne $instance.pid){throw 'Listener mismatch'}
 $p=Get-CimInstance Win32_Process -Filter "ProcessId = $($instance.pid)"
 $pattern=if($run -eq 'studio'){'*studio.mjs --port 4346 --data-dir data/studio-cross-showcase'}else{"*server.mjs --host $($url.Host) --port $($url.Port) --data-dir *cross-showcase-apps\$run\state*"}
 if ($p.Name -ne 'node.exe' -or $p.CommandLine -notlike $pattern -or [Math]::Abs(($p.CreationDate.ToUniversalTime()-([datetimeoffset]$instance.started).UtcDateTime).TotalSeconds) -gt 18) { throw 'Command or start mismatch' }
 Stop-Process -Id $p.ProcessId -ErrorAction Stop; Write-Output "Stopped own $run $($instance.pid)";Start-Sleep -Milliseconds 450
}
