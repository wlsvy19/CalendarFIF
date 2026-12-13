@echo off
setlocal

rem Keep this file ASCII only: cmd.exe mis-parses non-ASCII bytes under chcp 65001.
rem Double-click: checks, build the PC app, install it on this PC (release\CalendarFIF-win32-x64)
rem and restart it, then publish the zip to the CalendarFIF-Release repository.
rem Stops at the first failed step. The full log is written to build\deploy-logs.
chcp 65001 > nul
cd /d "%~dp0.." || exit /b 1

echo CalendarFIF Windows build, local install and release deployment
echo Source: %CD%
echo.
echo If CalendarFIF is running from release\CalendarFIF-win32-x64 it is closed and restarted.
echo.

where node > nul 2>&1
if errorlevel 1 (
  echo Node.js was not found. Install Node.js 24, then run npm ci in this folder.
  set EXIT_CODE=1
  goto finish
)

node "scripts\deploy-release-windows.mjs"
set EXIT_CODE=%ERRORLEVEL%

:finish
rem Final result in color: blue SUCCESS or red FAIL. ESC is made at run time to keep this file ASCII.
for /f %%a in ('echo prompt $E^| cmd /d') do set "ESC=%%a"
echo.
if "%EXIT_CODE%"=="0" (
  echo %ESC%[94m==============================%ESC%[0m
  echo %ESC%[94mSUCCESS: build, local install and deployment finished.%ESC%[0m
  echo %ESC%[94m==============================%ESC%[0m
) else (
  echo %ESC%[91m==============================%ESC%[0m
  echo %ESC%[91mFAIL: stopped with exit code %EXIT_CODE%. See the message above.%ESC%[0m
  echo %ESC%[91m==============================%ESC%[0m
)

echo.
if not defined CALFIF_NO_PAUSE pause
exit /b %EXIT_CODE%
