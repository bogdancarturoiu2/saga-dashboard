@echo off
rem Starts Saga Dashboard in the background (if not running) and opens it.
rem Same as the desktop shortcut made by the installer.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-app.ps1" -Open
