@echo off
rem Downloads the Saga Dashboard installer from GitHub and runs it.
rem The installer explains each step on screen; nothing else to do.
title Instalare Saga Dashboard
powershell -NoProfile -ExecutionPolicy Bypass -Command "$ErrorActionPreference='Stop'; $ProgressPreference='SilentlyContinue'; [Net.ServicePointManager]::SecurityProtocol=[Net.ServicePointManager]::SecurityProtocol -bor [Net.SecurityProtocolType]::Tls12; $f=Join-Path $env:TEMP 'saga-dashboard-setup.ps1'; Invoke-WebRequest 'https://raw.githubusercontent.com/bogdancarturoiu2/saga-dashboard/main/scripts/setup.ps1' -OutFile $f -UseBasicParsing; & $f"
if errorlevel 1 pause
