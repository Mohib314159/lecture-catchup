@echo off
rem Takes away the hourly check and the shortcuts that "Set up updates" added. Catch-up itself stays, with everything in it.
start "" conhost.exe --headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0updater\catch-up-update.ps1" -Remove
