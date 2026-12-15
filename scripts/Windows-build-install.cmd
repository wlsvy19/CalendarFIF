@echo off
setlocal

rem Keep this file ASCII only: cmd.exe mis-parses non-ASCII bytes under chcp 65001.
rem CalendarFIF for Windows, build-install: type check and unit tests, build the PC app from the current source,
rem remove the installed app in release\CalendarFIF-win32-x64 and install the new build there, then start it and
rem confirm it is still running. Nothing is uploaded to GitHub.
rem The work is done by scripts\deploy\windows.mjs; this file only starts it and keeps the window open.
rem Stops at the first failed step. The full log is written to build\deploy-logs.
rem The running app is closed only after the checks and the build passed. If the swap fails, the app left in
rem place is started again.
chcp 65001 > nul
cd /d "%~dp0.." || exit /b 1

echo CalendarFIF Windows build-install (this PC only, no release upload)
echo Source: %CD%
echo.
echo If CalendarFIF is running from release\CalendarFIF-win32-x64 it is closed and restarted after the build.
echo.

rem Node.js (the version in .nvmrc) is checked first and installed with winget only when missing or too old.
rem scripts\deploy\ensure-tools.ps1 (shared with Windows-deploy.cmd) then runs scripts\deploy\windows.mjs.
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\deploy\ensure-tools.ps1"
set EXIT_CODE=%ERRORLEVEL%

:finish
rem Final result in color: blue SUCCESS or red FAIL. ESC is made at run time to keep this file ASCII.
for /f %%a in ('echo prompt $E^| cmd /d') do set "ESC=%%a"
echo.
if "%EXIT_CODE%"=="0" (
  echo %ESC%[94m==============================%ESC%[0m
  echo %ESC%[94mSUCCESS: build and local install finished. CalendarFIF is running.%ESC%[0m
  echo %ESC%[94m==============================%ESC%[0m
) else (
  echo %ESC%[91m==============================%ESC%[0m
  echo %ESC%[91mFAIL: stopped with exit code %EXIT_CODE%. See the message above.%ESC%[0m
  echo %ESC%[91m==============================%ESC%[0m
)

echo.
if not defined CALFIF_NO_PAUSE pause
exit /b %EXIT_CODE%
