@echo off
setlocal

rem Keep this file ASCII only: cmd.exe mis-parses non-ASCII bytes under chcp 65001.
rem CalendarFIF for Windows, deploy: pull the latest main, type check and unit tests, build the PC app,
rem check it for private values, zip it and upload it to the CalendarFIF-Release repository.
rem It does not remove, install, start or stop the app installed on this PC. Use Windows-build-install.cmd for that.
rem scripts\deploy\ensure-tools.ps1 checks Node.js (and git for deploy), installing it with winget only when missing,
rem then runs scripts\deploy\windows.mjs, which prints the steps, the timing summary and the SUCCESS or FAIL band.
rem This file only starts it and keeps the window open. The full log is written to build\deploy-logs.
chcp 65001 > nul
cd /d "%~dp0.." || exit /b 1

powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\deploy\ensure-tools.ps1" -Deploy
set EXIT_CODE=%ERRORLEVEL%

echo.
if not defined CALFIF_NO_PAUSE pause
exit /b %EXIT_CODE%
