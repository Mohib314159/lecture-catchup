@echo off
rem Double-click this once. Catch-up then keeps itself up to date: it checks GitHub once an hour, downloads a new version
rem that passed every check, and puts it in when no browser window is open. Your progress, PDFs and settings stay.
rem It adds "Update Catch-up" to your desktop, for when you want to check yourself.
start "" conhost.exe --headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0updater\catch-up-update.ps1" -Setup
