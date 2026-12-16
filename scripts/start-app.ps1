# Makes sure Saga Dashboard is running, in the background (no window to keep
# open), and optionally opens it in the browser.
#   start-app.ps1 -Update   at logon (scheduled task): take a new version first, if any
#   start-app.ps1 -Open     desktop shortcut: start if needed, then open the browser
# Windows PowerShell 5.1 compatible; UTF-8 with BOM.

param([switch]$Update, [switch]$Open)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$dir = Split-Path -Parent $PSScriptRoot
$port = if ($env:PORT) { $env:PORT } else { '3000' }
# The browser opens "localhost" (where the app's favourites and read news are
# remembered). The check asks 127.0.0.1 directly: the server listens on IPv4
# only, and Windows PowerShell tries IPv6 (::1) first for "localhost" and
# waits there until its timeout.
$url = "http://localhost:$port"
$check = "http://127.0.0.1:$port/api/health"

function Test-Up {
  try { return (Invoke-WebRequest $check -UseBasicParsing -TimeoutSec 2).StatusCode -eq 200 } catch { return $false }
}

# Update only while the app is stopped: its files are replaced.
if ($Update -and -not (Test-Up)) {
  try { & (Join-Path $PSScriptRoot 'setup.ps1') -Update -InstallDir $dir } catch { }
}

if (-not (Test-Up)) {
  $node = Get-Command node -ErrorAction SilentlyContinue
  $nodeExe = if ($node) { $node.Source } else { "$env:ProgramFiles\nodejs\node.exe" }
  $logs = Join-Path $dir 'data-private'
  New-Item -ItemType Directory -Force $logs | Out-Null
  # A separate, hidden process: it keeps running after this script ends.
  Start-Process -FilePath $nodeExe -ArgumentList 'server.js' -WorkingDirectory $dir -WindowStyle Hidden `
    -RedirectStandardOutput (Join-Path $logs 'server.log') -RedirectStandardError (Join-Path $logs 'server-errors.log')
  for ($i = 0; $i -lt 40 -and -not (Test-Up); $i++) { Start-Sleep -Milliseconds 500 }
}

if ($Open) { Start-Process $url }
