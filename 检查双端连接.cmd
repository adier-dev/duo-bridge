@echo off
setlocal
cd /d "%~dp0"
node "dist\bridge.mjs" doctor --connect --summary
pause
