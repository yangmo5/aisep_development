[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidateSet('ports','inspect','terminate','launch')][string]$Mode,
  [int]$TargetPid,
  [string]$ExpectedImage,
  [string]$ExpectedScript,
  [string]$Service,
  [int]$Port,
  [string]$Creation,
  [string]$CommandHash,
  [string]$RuntimeRoot
)
$ErrorActionPreference = 'Stop'
try {
  if ($Mode -eq 'launch') {
    if (-not $ExpectedImage -or -not $ExpectedScript -or -not $RuntimeRoot -or -not $env:AISEP_LIVE_PIPE -or -not $env:AISEP_LIVE_TOKEN) {
      throw 'Missing launch parameters.'
    }
    function Quote-Argument([string]$Value) {
      return '"' + ($Value -replace '(\\*)"', '$1$1\"' -replace '(\\+)$', '$1$1') + '"'
    }
    $args = @((Quote-Argument $ExpectedScript), "--service=$Service", "--port=$Port",
      (Quote-Argument "--root=$RuntimeRoot")) -join ' '
    $child = Start-Process -FilePath $ExpectedImage -ArgumentList $args -WorkingDirectory $RuntimeRoot -WindowStyle Hidden -PassThru
    [Console]::Out.Write((@{pid=$child.Id;creation=$child.StartTime.ToUniversalTime().ToFileTimeUtc().ToString()} |
      ConvertTo-Json -Compress))
    exit 0
  }
  if ($Mode -eq 'ports') {
    $result = @(Get-NetTCPConnection -State Listen | Where-Object { $_.LocalPort -in @(4328,4391,4393) } |
      Select-Object LocalPort, OwningProcess)
    [Console]::Out.Write((ConvertTo-Json -InputObject $result -Compress))
    exit 0
  }
  Add-Type -TypeDefinition @'
using System;
using System.Text;
using System.Runtime.InteropServices;
using FILETIME = System.Runtime.InteropServices.ComTypes.FILETIME;
public static class LiveProcessHandle {
  [DllImport("kernel32.dll", SetLastError=true)] public static extern IntPtr OpenProcess(uint a, bool inherit, int id);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool CloseHandle(IntPtr h);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool GetProcessTimes(IntPtr h, out FILETIME c, out FILETIME e, out FILETIME k, out FILETIME u);
  [DllImport("kernel32.dll", CharSet=CharSet.Unicode, SetLastError=true)] public static extern bool QueryFullProcessImageName(IntPtr h, int f, StringBuilder s, ref int n);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern uint WaitForSingleObject(IntPtr h, uint ms);
  [DllImport("kernel32.dll", SetLastError=true)] public static extern bool TerminateProcess(IntPtr h, uint code);
  public static string Started(IntPtr h) {
    FILETIME c,e,k,u;
    if (!GetProcessTimes(h,out c,out e,out k,out u)) throw new System.ComponentModel.Win32Exception();
    return (((long)(uint)c.dwHighDateTime << 32) | (uint)c.dwLowDateTime).ToString();
  }
  public static string Image(IntPtr h) {
    var s=new StringBuilder(32768); int n=s.Capacity;
    if (!QueryFullProcessImageName(h,0,s,ref n)) throw new System.ComponentModel.Win32Exception();
    return s.ToString();
  }
}
'@
  $access = 0x00101000
  if ($Mode -eq 'terminate') { $access = $access -bor 1 }
  $handle = [LiveProcessHandle]::OpenProcess($access, $false, $TargetPid)
  if ($handle -eq [IntPtr]::Zero) {
    if (-not (Get-Process -Id $TargetPid -ErrorAction SilentlyContinue)) {
      [Console]::Out.Write('{"exists":false}')
      exit 0
    }
    throw 'The process cannot be inspected safely.'
  }
  try {
    if ([LiveProcessHandle]::WaitForSingleObject($handle, 0) -ne 258) {
      [Console]::Out.Write('{"exists":false}')
      exit 0
    }
    $started = [LiveProcessHandle]::Started($handle)
    $image = [LiveProcessHandle]::Image($handle)
    $item = Get-CimInstance -ClassName Win32_Process -Filter "ProcessId=$TargetPid"
    if (-not $item -or -not $item.CommandLine) { throw 'The process command line is unavailable.' }
    if ([LiveProcessHandle]::WaitForSingleObject($handle, 0) -ne 258) {
      [Console]::Out.Write('{"exists":false}')
      exit 0
    }
    $line = [string]$item.CommandLine
    $bytes = [Text.Encoding]::UTF8.GetBytes($line)
    $sha = [Security.Cryptography.SHA256]::Create()
    try { $hash = [BitConverter]::ToString($sha.ComputeHash($bytes)).Replace('-','').ToLowerInvariant() }
    finally { $sha.Dispose() }
    $same = $image.Equals($ExpectedImage, [StringComparison]::OrdinalIgnoreCase) -and
      $line.IndexOf($ExpectedScript, [StringComparison]::OrdinalIgnoreCase) -ge 0 -and
      $line.Contains('--service=' + $Service) -and $line.Contains('--port=' + $Port)
    if ($Mode -eq 'terminate') {
      if (-not $same -or $started -ne $Creation -or $hash -ne $CommandHash) {
        throw 'Process identity changed; refusing to terminate.'
      }
      if (-not [LiveProcessHandle]::TerminateProcess($handle, 1)) { throw 'Termination failed.' }
      [void][LiveProcessHandle]::WaitForSingleObject($handle, 5000)
      [Console]::Out.Write('{"terminated":true}')
    } else {
      [Console]::Out.Write((@{exists=$true;matches=$same;creation=$started;commandHash=$hash} | ConvertTo-Json -Compress))
    }
  } finally { [void][LiveProcessHandle]::CloseHandle($handle) }
} catch {
  [Console]::Error.Write('Process inspection failed safely.')
  exit 1
}
