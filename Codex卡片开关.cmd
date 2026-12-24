@echo off
setlocal
cd /d "%~dp0"
node "dist\bridge.mjs" cards
pause
