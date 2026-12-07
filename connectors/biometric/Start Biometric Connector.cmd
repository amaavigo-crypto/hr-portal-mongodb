@echo off
setlocal
cd /d "%~dp0"
where node.exe >nul 2>nul
if errorlevel 1 (
  echo Install Node.js 22 LTS from https://nodejs.org/ then reopen this file.
  pause
  exit /b 1
)
if not exist "node_modules\node-zklib\package.json" (
  echo Installing connector dependencies...
  call npm.cmd install --ignore-scripts --no-audit --no-fund
  if errorlevel 1 (
    echo Installation failed. Check your internet connection.
    pause
    exit /b 1
  )
)
node setup.cjs
pause
