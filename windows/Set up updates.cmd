@echo off
rem Double-click this once. Catch-up then keeps itself up to date: it checks GitHub once an hour, downloads a new version
rem that passed every check, and gets it ready. "Update Catch-up" on your desktop puts it in, with your browser open the
rem whole time. Your progress, PDFs and settings stay.
start "" conhost.exe --headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0updater\catch-up-update.ps1" -Setup
