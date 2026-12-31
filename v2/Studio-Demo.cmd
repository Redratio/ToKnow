@echo off
cd /d "%~dp0"
if not exist "frontend\node_modules\.bin\vite.cmd" (
  echo Run npm ci --prefix frontend first.
  pause
  exit /b 1
)
if not exist "frontend\dist\index.html" (
  call npm.cmd run studio:build
  if errorlevel 1 (
    pause
    exit /b 1
  )
)
node src\desk\start.mjs --studio --managed --demo
if errorlevel 1 pause
