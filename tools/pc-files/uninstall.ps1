# Stops SPC Files and its automatic start. The saved files stay where they are.
$lnk = Join-Path ([Environment]::GetFolderPath("Startup")) "SPC Files.lnk"
if (Test-Path -LiteralPath $lnk) { Remove-Item -LiteralPath $lnk }
$script = Join-Path (Split-Path -Parent $PSCommandPath) "spc-files.ps1"
Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains($script) } | ForEach-Object { Stop-Process -Id $_.ProcessId }
Write-Output "SPC Files is stopped. The files are still in the Files folder."
