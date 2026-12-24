@echo off
setlocal
cd /d "%~dp0"
node "scripts\install.mjs"
if errorlevel 1 (
  echo Installation failed. Please see the message above.
  pause
  exit /b 1
)
echo Duo Bridge installed. Open a new chat to use it.
pause
