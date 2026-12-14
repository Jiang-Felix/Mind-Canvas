@echo off
setlocal
powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File "%~dp0start.ps1" %*
if errorlevel 1 (
    if "%~1"=="" pause
    exit /b 1
)
