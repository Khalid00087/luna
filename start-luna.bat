@echo off
title Luna — PC Remote Control
cd /d "%~dp0"

if not exist "node_modules" (
  echo Installing dependencies...
  call npm install
)

if not exist "dist" (
  echo Building Luna app...
  call npm run build
)

echo Starting Luna local server on port 3000...
start "Luna Server" /min cmd /c "set NODE_ENV=production && npm start"
timeout /t 2 /nobreak > nul

where msedge >nul 2>nul
if %errorlevel%==0 (
  start "" msedge --app=http://localhost:3000
  goto :eof
)

where chrome >nul 2>nul
if %errorlevel%==0 (
  start "" chrome --app=http://localhost:3000
  goto :eof
)

start "" http://localhost:3000
