@echo off
setlocal

REM ---------------------------------------------------------------------------
REM  Keep.Cyper launcher for Windows.
REM  Installs dependencies on first run, starts the server, and opens a browser.
REM ---------------------------------------------------------------------------

cd /d "%~dp0"

echo.
echo   Keep.Cyper - self-hosted notes
echo   --------------------------
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo   ERROR: Node.js was not found on your PATH.
  echo   Install it from https://nodejs.org/ and run this file again.
  echo.
  pause
  exit /b 1
)

if not exist "node_modules\" (
  echo   First run - installing dependencies...
  echo.
  call npm install --no-audit --no-fund
  if errorlevel 1 (
    echo.
    echo   ERROR: npm install failed.
    pause
    exit /b 1
  )
  echo.
)

if "%PORT%"=="" set PORT=3000

echo   Starting on port %PORT%...
echo   Opening your browser. Press Ctrl+C in this window to stop the server.
echo.

start "" "http://localhost:%PORT%"

call npm start

echo.
echo   Keep.Cyper has stopped.
pause
