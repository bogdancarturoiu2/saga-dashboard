# Registers a Windows scheduled task that imports all Saga firms every night.
#
# Run once, in PowerShell, from the project folder:
#   .\scripts\schedule-nightly-import.ps1            (every night at 02:00)
#   .\scripts\schedule-nightly-import.ps1 -At 06:30  (another time)
# Check it:   Get-ScheduledTask -TaskName "Saga Dashboard import"
# Remove it:  Unregister-ScheduledTask -TaskName "Saga Dashboard import" -Confirm:$false
#
# The import only reads Saga's backups, so it picks up whatever Saga saved last.
# Results land in the imports table and show on the home page ("Ultimele importuri").

param([string]$At = "02:00")

$project = Split-Path -Parent $PSScriptRoot
# pythonw.exe: same Python, but no console window popping up in the night.
$python = Join-Path $project ".venv\Scripts\pythonw.exe"
if (-not (Test-Path $python)) { throw "Python venv not found at $python. Create it first (see .gitignore)." }

$action = New-ScheduledTaskAction -Execute $python -Argument "importer\import_firm.py --all" -WorkingDirectory $project
$trigger = New-ScheduledTaskTrigger -Daily -At $At
# StartWhenAvailable: if the PC was off at that hour, run at the next start-up.
$settings = New-ScheduledTaskSettingsSet -StartWhenAvailable -ExecutionTimeLimit (New-TimeSpan -Minutes 30)

Register-ScheduledTask -TaskName "Saga Dashboard import" -Action $action -Trigger $trigger -Settings $settings `
  -Description "Imports all Saga C firms into saga-dashboard (read-only on Saga)." -Force | Out-Null
Write-Host "Scheduled: every day at $At. Next run:" (Get-ScheduledTaskInfo -TaskName "Saga Dashboard import").NextRunTime
