@echo off
setlocal
cd /d "%~dp0"
node src\desk\start.mjs --demo
if errorlevel 1 pause
