@echo off
title MAA KRUPA CREATION - Billing Software
cd /d "%~dp0"
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js is not installed on this computer.
  echo  Please install the LTS version from https://nodejs.org  ^(version 22 or newer^)
  echo  then double-click start.bat again.
  echo.
  pause
  exit /b
)
for /f "tokens=1 delims=." %%v in ('node -v') do set NV=%%v
set NV=%NV:v=%
if %NV% LSS 22 (
  echo.
  echo  Your Node.js is too old ^(need version 22 or newer^). Install the latest LTS from https://nodejs.org
  echo.
  pause
  exit /b
)
start "" http://localhost:3000
node server.js
pause
