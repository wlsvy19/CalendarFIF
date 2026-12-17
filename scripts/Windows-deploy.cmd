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

rem Company PCs can force AllSigned or Restricted by group policy, which overrides -ExecutionPolicy Bypass and stops -File.
rem Then the same script is run as a script block (execution policy applies to script files only). CALFIF_PS_INLINE=1 forces that path for tests.
set PS_INLINE=%CALFIF_PS_INLINE%
if not defined PS_INLINE powershell -NoProfile -ExecutionPolicy Bypass -Command "if ((Get-ExecutionPolicy) -in 'AllSigned','Restricted') { exit 3 }"
if not defined PS_INLINE if errorlevel 3 set PS_INLINE=1
if defined PS_INLINE (
  powershell -NoProfile -Command "& ([scriptblock]::Create([IO.File]::ReadAllText('scripts\deploy\ensure-tools.ps1'))) -Deploy"
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\deploy\ensure-tools.ps1" -Deploy
)
set EXIT_CODE=%ERRORLEVEL%

echo.
if not defined CALFIF_NO_PAUSE pause
exit /b %EXIT_CODE%
