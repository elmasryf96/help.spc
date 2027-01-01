# SPC Files: keeps the portal's attachments on this computer.
# It only calls OUT to the portal's server and waits for work. It opens no port, and
# can only save, read or set aside files inside its own "Files" folder.
param([string]$Server = "https://help-spc-backup.onrender.com", [string]$Root = (Split-Path -Parent $PSCommandPath), [switch]$Once)
$ErrorActionPreference = "Stop"
$Files = Join-Path $Root "Files"
$LogFile = Join-Path $Root "log.txt"

function Write-Log($text) {
  try {
    if ((Test-Path -LiteralPath $LogFile) -and (Get-Item -LiteralPath $LogFile).Length -gt 1MB) { Move-Item -LiteralPath $LogFile "$LogFile.old" -Force }
    Add-Content -LiteralPath $LogFile -Encoding UTF8 -Value ("{0:yyyy-MM-dd HH:mm:ss}  {1}" -f (Get-Date), $text)
  } catch { }
}

# One copy at a time
$mutex = New-Object System.Threading.Mutex($false, "Local\SpcFiles")
try { $mine = $mutex.WaitOne(0) } catch [System.Threading.AbandonedMutexException] { $mine = $true }
if (-not $mine) { exit }

# Keep the computer awake only while this program runs. No Windows setting is changed.
if ($env:OS -eq "Windows_NT") {
  Add-Type -Namespace Spc -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint f);'
  [void][Spc.Power]::SetThreadExecutionState([uint32]2147483649)
}

# The key is stored encrypted: only this Windows user on this computer can read it
$secure = Get-Content -LiteralPath (Join-Path $Root "key.dat") -Raw | ForEach-Object { $_.Trim() } | ConvertTo-SecureString
$key = (New-Object System.Management.Automation.PSCredential("k", $secure)).GetNetworkCredential().Password

Add-Type -AssemblyName System.Net.Http
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
$http = New-Object System.Net.Http.HttpClient
$http.DefaultRequestHeaders.ExpectContinue = $false
$http.Timeout = [TimeSpan]::FromSeconds(60)
$http.DefaultRequestHeaders.Add("X-Pc-Key", $key)

function Get-Sha([byte[]]$bytes) {
  $sha = [System.Security.Cryptography.SHA256]::Create()
  try { return ([BitConverter]::ToString($sha.ComputeHash($bytes)) -replace "-", "").ToLower() } finally { $sha.Dispose() }
}

# The id decides the folder, and only this exact shape is accepted
function Get-Folder([string]$id) {
  if ($id -cnotmatch '\Apc-(complaints|leave|notes)-(\d{4})(\d{2})-[0-9a-f]{24}\z') { throw "bad id" }
  return Join-Path (Join-Path $Files $Matches[1]) ($Matches[2] + "-" + $Matches[3])
}

function Find-Saved([string]$id) {
  $dir = Get-Folder $id
  if (-not (Test-Path -LiteralPath $dir)) { return $null }
  return Get-ChildItem -LiteralPath $dir -File | Where-Object { $_.Name.StartsWith($id + "__") -and -not $_.Name.EndsWith(".part") } | Select-Object -First 1
}

# Readable name for whoever opens the folder. Types that could run as a program get ".file" at the end
function Get-SafeName([string]$encoded) {
  $name = ([Uri]::UnescapeDataString($encoded) -replace '[\\/:*?"<>|\x00-\x1f\u200e\u200f\u202a-\u202e\u2066-\u2069]', "_").Trim(" .".ToCharArray())
  $ext = [IO.Path]::GetExtension($name)
  $base = [IO.Path]::GetFileNameWithoutExtension($name)
  if ($base.Length -gt 60) { $base = $base.Substring(0, 60) }
  if (-not $base) { $base = "file" }
  $known = ".pdf .jpg .jpeg .png .gif .webp .heic .heif .bmp .tif .tiff .txt .csv .doc .docx .xls .xlsx .ppt .pptx .msg .eml .mp3 .m4a .wav .ogg .opus .mp4 .mov .zip".Split(" ")
  if ($known -notcontains $ext.ToLower()) { $ext = ($ext -replace '[^\.\w]', "") + ".file" }
  return $base + $ext
}

function Move-ToDeleted([string]$id) {
  $file = Find-Saved $id
  if (-not $file) { return }
  $bin = Join-Path $Root "Deleted"
  [void](New-Item -ItemType Directory -Force -Path $bin)
  Move-Item -LiteralPath $file.FullName (Join-Path $bin $file.Name) -Force
}

function Send-Result($job, [string]$result, [byte[]]$bytes, [string]$sha) {
  for ($try = 1; ; $try++) {
    $req = New-Object System.Net.Http.HttpRequestMessage([System.Net.Http.HttpMethod]::Post, "$Server/pc-files/pc/job/$($job.job)")
    $req.Headers.Add("X-Result", $result)
    if ($sha) { $req.Headers.Add("X-Sha256", $sha) }
    $req.Content = New-Object System.Net.Http.ByteArrayContent(, $bytes)
    try { $res = $http.SendAsync($req).GetAwaiter().GetResult(); $code = [int]$res.StatusCode; $res.Dispose(); return $code }
    catch { if ($try -ge 3) { return 0 }; Start-Sleep -Seconds 2 }
  }
}

function Invoke-Job($job) {
  $none = New-Object byte[] 0
  try {
    if ($job.op -eq "save") {
      $dir = Get-Folder $job.id
      $res = $http.GetAsync("$Server/pc-files/pc/job/$($job.job)").GetAwaiter().GetResult()
      if (-not $res.IsSuccessStatusCode) { $res.Dispose(); return }
      $bytes = $res.Content.ReadAsByteArrayAsync().GetAwaiter().GetResult()
      $res.Dispose()
      [void](New-Item -ItemType Directory -Force -Path $dir)
      $path = Join-Path $dir ($job.id + "__" + (Get-SafeName $job.name))
      $stream = New-Object IO.FileStream("$path.part", [IO.FileMode]::Create)
      try { $stream.Write($bytes, 0, $bytes.Length); $stream.Flush($true) } finally { $stream.Dispose() }
      [IO.File]::Move("$path.part", $path)
      $sha = Get-Sha ([IO.File]::ReadAllBytes($path))
      # Nobody was waiting any more: the portal told the user it failed, so this copy must not stay
      if ((Send-Result $job "ok" $none $sha) -eq 410) { Move-ToDeleted $job.id }
      Write-Log "saved $($job.id) ($($bytes.Length) bytes)"
    }
    elseif ($job.op -eq "open") {
      $file = Find-Saved $job.id
      if (-not $file) { [void](Send-Result $job "missing" $none ""); Write-Log "missing $($job.id)"; return }
      $bytes = [IO.File]::ReadAllBytes($file.FullName)
      [void](Send-Result $job "ok" $bytes (Get-Sha $bytes))
    }
    elseif ($job.op -eq "remove") {
      Move-ToDeleted $job.id
      [void](Send-Result $job "ok" $none "")
      Write-Log "set aside $($job.id)"
    }
  } catch {
    Write-Log "error on $($job.op) $($job.id): $($_.Exception.Message)"
    [void](Send-Result $job "error" $none "")
  }
}

Write-Log "started"
$down = $false
while ($true) {
  try {
    $res = $http.GetAsync("$Server/pc-files/pc/next").GetAwaiter().GetResult()
    $code = [int]$res.StatusCode
    $text = $res.Content.ReadAsStringAsync().GetAwaiter().GetResult()
    $res.Dispose()
    if ($code -ne 200 -and $code -ne 204) { throw "the server answered $code" }
    if ($down) { Write-Log "connected again"; $down = $false }
    if ($code -eq 200) { Invoke-Job ($text | ConvertFrom-Json) }
  } catch {
    if (-not $down) { Write-Log "not connected: $($_.Exception.Message)"; $down = $true }
    Start-Sleep -Seconds 5
  }
  if ($Once) { break }
}
