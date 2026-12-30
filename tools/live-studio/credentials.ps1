[CmdletBinding()]
param(
  [Parameter(Mandatory=$true)][ValidateSet('protect','read')][string]$Mode,
  [Parameter(Mandatory=$true)][string]$Path
)
$ErrorActionPreference = 'Stop'
try {
  Add-Type -AssemblyName System.Security
  if ($Mode -eq 'protect') {
    $data = [Console]::In.ReadToEnd()
    if (-not $data) { throw 'Empty input' }
    $bytes = [Text.Encoding]::UTF8.GetBytes($data)
    $protected = [Security.Cryptography.ProtectedData]::Protect(
      $bytes, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    $stream = [IO.File]::Open($Path, [IO.FileMode]::CreateNew, [IO.FileAccess]::Write, [IO.FileShare]::None)
    try { $stream.Write($protected, 0, $protected.Length) } finally { $stream.Dispose() }
    [Array]::Clear($bytes, 0, $bytes.Length)
  } else {
    $protected = [IO.File]::ReadAllBytes($Path)
    $bytes = [Security.Cryptography.ProtectedData]::Unprotect(
      $protected, $null, [Security.Cryptography.DataProtectionScope]::CurrentUser)
    try {
      $output = [Console]::OpenStandardOutput()
      $output.Write($bytes, 0, $bytes.Length)
      $output.Flush()
    } finally { [Array]::Clear($bytes, 0, $bytes.Length) }
  }
} catch {
  [Console]::Error.Write('Credential operation failed.')
  exit 1
}
