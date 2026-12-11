@echo off
rem One-click build of the Windows installer; the steps are in tools\windows-oneclick.ps1.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\windows-oneclick.ps1"
