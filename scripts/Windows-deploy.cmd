@echo off
setlocal

rem Keep this file ASCII only: cmd.exe mis-parses non-ASCII bytes under chcp 65001.
rem CalendarFIF for Windows, deploy: pull the latest main, type check and unit tests, build the PC app,
rem check it for private values, zip it and upload it to the CalendarFIF-Release repository.
rem It does not remove, install, start or stop the app installed on this PC. Use Windows-build-install.cmd for that.
rem The work is done by scripts\deploy\windows.mjs --deploy; this file only starts it and keeps the window open.
rem Stops at the first failed step. The full log is written to build\deploy-logs.
chcp 65001 > nul
cd /d "%~dp0.." || exit /b 1

echo CalendarFIF Windows deploy (upload to CalendarFIF-Release only)
echo Source: %CD%
echo.
echo The app installed on this PC is not touched.
echo.

rem Node.js (the version in .nvmrc) and git are checked first and installed with winget only when missing or too old.
rem scripts\deploy\ensure-tools.ps1 (shared with Windows-build-install.cmd) then runs scripts\deploy\windows.mjs --deploy.
powershell -NoProfile -ExecutionPolicy Bypass -File "scripts\deploy\ensure-tools.ps1" -Deploy
set EXIT_CODE=%ERRORLEVEL%

:finish
rem Final result in color: blue SUCCESS or red FAIL. ESC is made at run time to keep this file ASCII.
for /f %%a in ('echo prompt $E^| cmd /d') do set "ESC=%%a"
echo.
if "%EXIT_CODE%"=="0" (
  echo %ESC%[94m==============================%ESC%[0m
  echo %ESC%[94mSUCCESS: build and upload to CalendarFIF-Release finished.%ESC%[0m
  echo %ESC%[94m==============================%ESC%[0m
) else (
  echo %ESC%[91m==============================%ESC%[0m
  echo %ESC%[91mFAIL: stopped with exit code %EXIT_CODE%. See the message above.%ESC%[0m
  echo %ESC%[91m==============================%ESC%[0m
)

echo.
if not defined CALFIF_NO_PAUSE pause
exit /b %EXIT_CODE%
