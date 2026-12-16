# Installs or updates Saga Dashboard on the accountant's PC, with no terminal work:
# "Instaleaza Saga Dashboard.cmd" downloads this script from GitHub and runs it.
#
#   setup.ps1            full install: Node.js and Python (winget), the app from
#                        GitHub, its packages, first import, start at logon,
#                        nightly import, desktop shortcut
#   setup.ps1 -Update    only if GitHub has a newer version: replace the code and
#                        packages (start-app.ps1 calls this at every logon)
#
# Safe by design: it never touches Saga (the importer only reads backups) and
# never deletes data-private (the imported copies, caches, screenshots).
# For a test on the developer's PC: -SourceZip <archive> -InstallDir <folder> -NoTasks.

param(
  [switch]$Update,
  [string]$InstallDir = 'C:\saga-dashboard',
  [string]$Repo = 'bogdancarturoiu2/saga-dashboard',
  [string]$Branch = 'main',
  [string]$SourceZip = '',          # install from a local archive instead of GitHub
  [switch]$NoTasks,                 # no logon start, nightly import or shortcut
  [string]$TaskPrefix = 'Saga Dashboard',
  [string]$ShortcutDir = '',        # default: the Desktop
  [switch]$NoPause,                 # tests: do not wait for Enter at the end
  [switch]$NoOpen                   # tests: do not open the browser at the end
)

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'   # Invoke-WebRequest is 10x slower with the progress bar
# Older Windows PowerShell defaults to TLS 1.0, which GitHub refuses.
[Net.ServicePointManager]::SecurityProtocol = [Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12
# What an update or reinstall must never remove: data, Python env, Node packages.
$Keep = @('data-private', '.venv', 'node_modules', '.installed-version')
$VersionFile = Join-Path $InstallDir '.installed-version'
$ps = "$env:SystemRoot\System32\WindowsPowerShell\v1.0\powershell.exe"
# Written for Windows PowerShell 5.1 (what every Windows has), not only PowerShell 7:
# no ?. or ?? operators. Saved as UTF-8 with BOM, or 5.1 garbles the diacritics.

function Say($text) { Write-Host ""; Write-Host "== $text" -ForegroundColor Cyan }
function Fail($text) {
  Write-Host ""; Write-Host "EROARE: $text" -ForegroundColor Red
  Write-Host "Fă o poză acestei ferestre și trimite-o lui Bogdan."
  if (-not $Update -and -not $NoPause) { Read-Host "Apasă Enter ca să închizi" }
  exit 1
}

# Programs installed a moment ago are not in this window's PATH yet.
function Refresh-Path {
  $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
}

function Get-NodeVersion {
  try { return [version]((node -v) -replace '^v', '') } catch { return $null }
}

# Python through the "py" launcher if present, else a usual install folder.
function Find-Python {
  foreach ($cmd in @('py', 'python')) {
    try {
      $exe = & $cmd -3 -c "import sys; print(sys.executable)" 2>$null
      if ($LASTEXITCODE -eq 0 -and $exe) { return $exe.Trim() }
    } catch {}
  }
  $found = Get-ChildItem "$env:LOCALAPPDATA\Programs\Python\Python3*\python.exe", "$env:ProgramFiles\Python3*\python.exe" -ErrorAction SilentlyContinue |
    Sort-Object FullName -Descending | Select-Object -First 1
  if ($found) { return $found.FullName }
  return $null
}

function Install-WithWinget($id, $what) {
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    Fail "Lipsește „winget” (App Installer din Microsoft Store). Instalează $what de mână și pornește din nou."
  }
  Write-Host "Se instalează $what. Dacă Windows întreabă „Permiteți modificări?”, apasă Da."
  winget install -e --id $id --accept-source-agreements --accept-package-agreements --silent | Out-Host
  Refresh-Path
}

function Ensure-Prerequisites {
  Say 'Verific Node.js și Python'
  Refresh-Path
  # node:sqlite works without flags from Node 22.13.
  $node = Get-NodeVersion
  if (-not $node -or $node -lt [version]'22.13.0') { Install-WithWinget 'OpenJS.NodeJS.LTS' 'Node.js' }
  if (-not (Get-NodeVersion)) { Fail 'Node.js nu a putut fi instalat.' }
  Write-Host "Node.js $(Get-NodeVersion) – OK"

  if (-not (Find-Python)) {
    # The newest Python 3 winget knows, e.g. Python.Python.3.15.
    $ids = winget search --id Python.Python.3 --source winget --accept-source-agreements | Select-String -Pattern 'Python\.Python\.3\.(\d+)' -AllMatches |
      ForEach-Object { $_.Matches } | ForEach-Object { [int]$_.Groups[1].Value } | Sort-Object -Unique
    if (-not $ids) { Fail 'Nu găsesc Python în winget.' }
    Install-WithWinget "Python.Python.3.$($ids[-1])" 'Python'
  }
  $script:Python = Find-Python
  if (-not $script:Python) { Fail 'Python nu a putut fi instalat.' }
  Write-Host "Python – OK ($script:Python)"
}

# Saga's folder and its Firebird: the defaults, else ask once and remember.
function Ensure-SagaPaths {
  Say 'Caut Saga'
  $saga = if ($env:SAGA_DIR) { $env:SAGA_DIR } else { 'C:\SAGA C.3.0' }
  if (-not (Test-Path (Join-Path $saga 'salv_bd'))) {
    $guess = Get-PSDrive -PSProvider FileSystem | ForEach-Object { Join-Path $_.Root 'SAGA C.3.0' } | Where-Object { Test-Path (Join-Path $_ 'salv_bd') } | Select-Object -First 1
    if (-not $guess) {
      Add-Type -AssemblyName System.Windows.Forms
      $dialog = New-Object System.Windows.Forms.FolderBrowserDialog
      $dialog.Description = 'Alege folderul în care e instalat Saga C (cel care conține „salv_bd”)'
      if ($dialog.ShowDialog() -ne 'OK') { Fail 'Nu am găsit folderul Saga.' }
      $guess = $dialog.SelectedPath
      if (-not (Test-Path (Join-Path $guess 'salv_bd'))) { Fail "În $guess nu există folderul salv_bd (backup-urile Saga)." }
    }
    $saga = $guess
    [Environment]::SetEnvironmentVariable('SAGA_DIR', $saga, 'User')
    $env:SAGA_DIR = $saga
  }
  Write-Host "Saga: $saga"

  $fb = if ($env:FIREBIRD_DIR) { $env:FIREBIRD_DIR } else { 'C:\Program Files\Firebird\Firebird30_Saga' }
  if (-not (Test-Path (Join-Path $fb 'gfix.exe'))) {
    $guess = Get-ChildItem "$env:ProgramFiles\Firebird", "${env:ProgramFiles(x86)}\Firebird" -Directory -ErrorAction SilentlyContinue |
      Where-Object { Test-Path (Join-Path $_.FullName 'gfix.exe') } | Select-Object -First 1
    if (-not $guess) { Fail 'Nu găsesc Firebird-ul instalat de Saga (gfix.exe).' }
    $fb = $guess.FullName
    [Environment]::SetEnvironmentVariable('FIREBIRD_DIR', $fb, 'User')
    $env:FIREBIRD_DIR = $fb
  }
  Write-Host "Firebird: $fb"
}

function Latest-Version {
  if ($SourceZip) { return (Get-FileHash $SourceZip -Algorithm SHA256).Hash.Substring(0, 12) }
  $headers = @{ 'User-Agent' = 'saga-dashboard-setup' }
  return (Invoke-RestMethod "https://api.github.com/repos/$Repo/commits/$Branch" -Headers $headers).sha
}

# Replaces the app's code with the given version, keeping data and environments.
function Install-Code($version) {
  Say 'Descarc aplicația'
  $tmp = Join-Path $env:TEMP "saga-dashboard-$PID"
  New-Item -ItemType Directory -Force $tmp | Out-Null
  try {
    $zip = $SourceZip
    if (-not $zip) {
      $zip = Join-Path $tmp 'app.zip'
      Invoke-WebRequest "https://codeload.github.com/$Repo/zip/$version" -OutFile $zip -UseBasicParsing
    }
    Expand-Archive $zip (Join-Path $tmp 'x') -Force
    # GitHub puts everything in one top folder (repo-sha); a git archive does not.
    $src = Join-Path $tmp 'x'
    $inner = Get-ChildItem $src -Directory
    if ((Get-ChildItem $src).Count -eq 1 -and $inner.Count -eq 1) { $src = $inner[0].FullName }
    if (-not (Test-Path (Join-Path $src 'server.js'))) { Fail 'Arhiva descărcată nu conține aplicația.' }

    if (Test-Path $InstallDir) {
      # Guard: only ever clean a folder that really is this app (or is empty).
      $pkg = Join-Path $InstallDir 'package.json'
      $isApp = (Test-Path $pkg) -and ((Get-Content $pkg -Raw) -match '"name":\s*"saga-dashboard"')
      $isEmpty = -not (Get-ChildItem $InstallDir -Force | Where-Object { $Keep -notcontains $_.Name })
      if (-not ($isApp -or $isEmpty)) { Fail "$InstallDir conține alte fișiere; nu îl modific." }
      Get-ChildItem $InstallDir -Force | Where-Object { $Keep -notcontains $_.Name } | Remove-Item -Recurse -Force
    } else {
      New-Item -ItemType Directory -Force $InstallDir | Out-Null
    }
    Copy-Item (Join-Path $src '*') $InstallDir -Recurse -Force
  } finally {
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
  }
}

function Install-Packages {
  Say 'Instalez pachetele aplicației'
  Push-Location $InstallDir
  try {
    npm ci --no-audit --no-fund | Out-Host
    if ($LASTEXITCODE -ne 0) { Fail 'npm ci a eșuat.' }
    $venvPython = Join-Path $InstallDir '.venv\Scripts\python.exe'
    if (-not (Test-Path $venvPython)) {
      if (-not $script:Python) { $script:Python = Find-Python }
      & $script:Python -m venv .venv
    }
    & $venvPython -m pip install -q --disable-pip-version-check -r requirements.txt | Out-Host
    if ($LASTEXITCODE -ne 0) { Fail 'Instalarea pachetelor Python a eșuat.' }
  } finally { Pop-Location }
}

function Register-Tasks {
  Say 'Pornire automată, import de noapte și iconiță pe Desktop'
  $start = Join-Path $InstallDir 'scripts\start-app.ps1'
  # At logon: update if there is a new version, then start the app in the background.
  $action = New-ScheduledTaskAction -Execute $ps -Argument "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$start`" -Update"
  $settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30)
  Register-ScheduledTask -TaskName "$TaskPrefix start" -Action $action -Trigger (New-ScheduledTaskTrigger -AtLogOn -User $env:USERNAME) `
    -Settings $settings -Description 'Pornește Saga Dashboard la deschiderea sesiunii.' -Force | Out-Null

  $pyw = Join-Path $InstallDir '.venv\Scripts\pythonw.exe'
  $import = New-ScheduledTaskAction -Execute $pyw -Argument 'importer\import_firm.py --all' -WorkingDirectory $InstallDir
  Register-ScheduledTask -TaskName "$TaskPrefix import" -Action $import -Trigger (New-ScheduledTaskTrigger -Daily -At '02:00') `
    -Settings $settings -Description 'Importă noaptea toate firmele din backup-urile Saga (doar citire).' -Force | Out-Null

  # The shortcut makes sure the app runs (it may have been stopped) and opens it.
  $shell = New-Object -ComObject WScript.Shell
  $folder = if ($ShortcutDir) { $ShortcutDir } else { [Environment]::GetFolderPath('Desktop') }
  $link = $shell.CreateShortcut((Join-Path $folder 'Saga Dashboard.lnk'))
  $link.TargetPath = $ps
  $link.Arguments = "-NoProfile -WindowStyle Hidden -ExecutionPolicy Bypass -File `"$start`" -Open"
  $link.WorkingDirectory = $InstallDir
  $link.WindowStyle = 7   # minimized: no window flashing
  $icon = Join-Path $InstallDir 'public\favicon.ico'
  if (Test-Path $icon) { $link.IconLocation = $icon }
  $link.Description = 'Deschide Saga Dashboard'
  $link.Save()
}

# ---------- main ----------
if ($Update) {
  # Quiet path, run at every logon: nothing to do when already up to date.
  if (-not (Test-Path $VersionFile)) { exit 0 }
  try { $latest = Latest-Version } catch { exit 0 }   # offline: keep the current version
  if ((Get-Content $VersionFile -Raw).Trim() -eq $latest) { exit 0 }
  Install-Code $latest
  Install-Packages
  Set-Content $VersionFile $latest
  exit 0
}

Write-Host 'Instalare Saga Dashboard' -ForegroundColor Green
Write-Host 'Aplicația citește doar backup-urile Saga; nu modifică nimic în Saga.'
Ensure-Prerequisites
Ensure-SagaPaths
try { $latest = Latest-Version } catch { Fail "Nu pot ajunge la GitHub ($Repo). Verifică internetul." }
Install-Code $latest
Install-Packages
Set-Content $VersionFile $latest

Say 'Primul import din Saga (poate dura câteva minute)'
Push-Location $InstallDir
& (Join-Path $InstallDir '.venv\Scripts\python.exe') importer\import_firm.py --all | Out-Host
$importOk = $LASTEXITCODE -eq 0
Pop-Location
if (-not $importOk) { Write-Host 'Importul nu a reușit pentru toate firmele; aplicația pornește oricum și se poate reîncerca din Dashboard.' -ForegroundColor Yellow }

if (-not $NoTasks) { Register-Tasks }

Say 'Gata!'
Write-Host 'Aplicația pornește singură la fiecare deschidere a calculatorului.'
Write-Host 'O deschizi cu iconița „Saga Dashboard” de pe Desktop.'
if (-not $NoTasks -and -not $NoOpen) { & $ps -NoProfile -ExecutionPolicy Bypass -File (Join-Path $InstallDir 'scripts\start-app.ps1') -Open }
if (-not $NoPause) { Read-Host 'Apasă Enter ca să închizi' }
