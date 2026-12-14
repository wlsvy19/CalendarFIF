@echo off
setlocal

rem Keep this file ASCII only: cmd.exe mis-parses non-ASCII bytes under chcp 65001.
rem CalendarFIF for Windows, publish: does what "install" does (checks, build, install on this PC,
rem start it and confirm it is running), then publishes the zip to the CalendarFIF-Release repository.
rem The work is done by scripts\deploy\windows.mjs --publish; this file only finds node and keeps the window open.
rem Stops at the first failed step. The full log is written to build\deploy-logs.
chcp 65001 > nul
cd /d "%~dp0.." || exit /b 1

echo CalendarFIF Windows publish (install on this PC, then upload to CalendarFIF-Release)
echo Source: %CD%
echo.
echo If CalendarFIF is running from release\CalendarFIF-win32-x64 it is closed and restarted.
echo.

where node > nul 2>&1
if errorlevel 1 (
  echo Node.js was not found. Install Node.js 24, then run this file again.
  set EXIT_CODE=1
  goto finish
)

node "scripts\deploy\windows.mjs" --publish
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
