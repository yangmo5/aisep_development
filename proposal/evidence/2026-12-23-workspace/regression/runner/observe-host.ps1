param(
  [Parameter(Mandatory)][string]$Marker,
  [Parameter(Mandatory)][string]$Chrome,
  [DateTime]$EventsSince
)

$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = [Text.UTF8Encoding]::new($false)
$listeners = @(Get-NetTCPConnection -State Listen -ErrorAction SilentlyContinue |
  Sort-Object LocalPort,LocalAddress | ForEach-Object {
    $owner = Get-Process -Id $_.OwningProcess -ErrorAction SilentlyContinue
    [ordered]@{ address = $_.LocalAddress; port = $_.LocalPort; pid = $_.OwningProcess; started = $owner.StartTime }
  })
$owned = @(Get-CimInstance Win32_Process -Filter "Name = 'node.exe' OR Name = 'chrome.exe' OR Name = 'esbuild.exe' OR Name = 'cmd.exe' OR Name = 'git.exe' OR Name = 'powershell.exe'" |
  Where-Object {
    $_.ProcessId -ne $PID -and $_.CommandLine -and $_.CommandLine.IndexOf($Marker, [StringComparison]::OrdinalIgnoreCase) -ge 0
  } | ForEach-Object {
    [ordered]@{ name = $_.Name; pid = $_.ProcessId; parent = $_.ParentProcessId; started = $_.CreationDate }
  })
$crashes = @()
$eventQuery = 'not requested'
if ($PSBoundParameters.ContainsKey('EventsSince')) {
  try {
    $crashes = @(Get-WinEvent -FilterHashtable @{LogName='Application'; Id=1000,1001; StartTime=$EventsSince} |
      ForEach-Object {
        $message = $_.Message
        if ($message -match '(?i)\b(?:node|chrome|esbuild)\.exe\b') {
          [ordered]@{
            id = $_.Id; record = $_.RecordId; time = $_.TimeCreated; provider = $_.ProviderName
            applications = @([regex]::Matches($message, '(?i)\b(?:node|chrome|esbuild)\.exe\b').Value | Select-Object -Unique)
            codes = @([regex]::Matches($message, '(?i)\b(?:0x)?c[0-9a-f]{7}\b').Value | Select-Object -Unique)
          }
        }
      })
    $eventQuery = 'completed'
  } catch {
    $eventQuery = $_.FullyQualifiedErrorId
  }
}
[ordered]@{
  time = [DateTimeOffset]::Now.ToString('o'); os = [Environment]::OSVersion.Version.ToString()
  powershell = $PSVersionTable.PSVersion.ToString()
  chrome = (Get-Item -LiteralPath $Chrome).VersionInfo.ProductVersion
  listeners = $listeners; owned = $owned; applicationEvents = $crashes; eventQuery = $eventQuery
} | ConvertTo-Json -Depth 6 -Compress
