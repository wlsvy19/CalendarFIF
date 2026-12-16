@echo off
setlocal

rem Keep this file ASCII only: cmd.exe mis-parses non-ASCII bytes under chcp 65001.
rem CalendarFIF for Windows, build-install: type check and unit tests, build the PC app from the current source,
rem remove the installed app in release\CalendarFIF-win32-x64 and install the new build there, then start it and
rem confirm it is still running. Nothing is uploaded to GitHub.
rem The running app is closed only after the checks and the build passed. If the swap fails, the old app is put back.
rem scripts\deploy\ensure-tools.ps1 checks Node.js (and git for deploy), installing it with winget only when missing,
rem then runs scripts\deploy\windows.mjs, which prints the steps, the timing summary and the SUCCESS or FAIL band.
rem This file only starts it and keeps the window open. The full log is written to build\deploy-logs.
chcp 65001 > nul
cd /d "%~dp0.." || exit /b 1

powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\deploy\ensure-tools.ps1"
set EXIT_CODE=%ERRORLEVEL%

echo.
if not defined CALFIF_NO_PAUSE pause
exit /b %EXIT_CODE%
