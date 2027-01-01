# Installs SPC Files for the current Windows user. No administrator rights, no port, no Windows setting changed.
# Prints only the FINGERPRINT of the key, which is safe to share. The key itself never leaves this computer.
param([string]$Root = (Join-Path $env:USERPROFILE "SPC Files"))
$ErrorActionPreference = "Stop"
[void](New-Item -ItemType Directory -Force -Path (Join-Path $Root "Files"))
$from = Split-Path -Parent $PSCommandPath
foreach ($f in "spc-files.ps1", "uninstall.ps1") { Copy-Item -LiteralPath (Join-Path $from $f) (Join-Path $Root $f) -Force }

$keyFile = Join-Path $Root "key.dat"
if (-not (Test-Path -LiteralPath $keyFile)) {
  $raw = New-Object byte[] 32
  $rng = [System.Security.Cryptography.RandomNumberGenerator]::Create(); $rng.GetBytes($raw); $rng.Dispose()
  $key = ([BitConverter]::ToString($raw) -replace "-", "").ToLower()
  ConvertTo-SecureString $key -AsPlainText -Force | ConvertFrom-SecureString | Set-Content -LiteralPath $keyFile -Encoding ASCII
} else {
  $secure = (Get-Content -LiteralPath $keyFile -Raw).Trim() | ConvertTo-SecureString
  $key = (New-Object System.Management.Automation.PSCredential("k", $secure)).GetNetworkCredential().Password
}
$sha = [System.Security.Cryptography.SHA256]::Create()
$print = ([BitConverter]::ToString($sha.ComputeHash([Text.Encoding]::UTF8.GetBytes($key))) -replace "-", "").ToLower()

if ($env:OS -eq "Windows_NT") {
  # Starts by itself each time this user signs in to Windows
  $lnk = (New-Object -ComObject WScript.Shell).CreateShortcut((Join-Path ([Environment]::GetFolderPath("Startup")) "SPC Files.lnk"))
  $lnk.TargetPath = Join-Path $env:SystemRoot "System32\WindowsPowerShell\v1.0\powershell.exe"
  $lnk.Arguments = '-NoProfile -ExecutionPolicy Bypass -WindowStyle Hidden -File "' + (Join-Path $Root "spc-files.ps1") + '"'
  $lnk.WorkingDirectory = $Root
  $lnk.WindowStyle = 7
  $lnk.Description = "Keeps the portal attachments on this computer"
  $lnk.Save()
  Start-Process -FilePath $lnk.TargetPath -ArgumentList $lnk.Arguments -WindowStyle Hidden
}
Write-Output "FINGERPRINT $print"
