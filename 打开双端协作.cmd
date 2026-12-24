@echo off
setlocal
cd /d "%~dp0"
node "dist\bridge.mjs" panel
if errorlevel 1 pause
