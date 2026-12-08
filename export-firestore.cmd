@echo off
setlocal
cd /d "%~dp0"
set "PROJECT_ID=%~1"
if not defined PROJECT_ID set "PROJECT_ID=saba-613a2"
where node >nul 2>&1
if errorlevel 1 (
  echo Node.js is required. Install it, then run this file again.
  exit /b 1
)
if not exist "node_modules\firebase-admin" (
  echo Dependencies are missing. Run: npm install
  exit /b 1
)
if not exist "node_modules\xlsx" (
  echo Dependencies are missing. Run: npm install
  exit /b 1
)
node scripts\export-firestore.mjs --project "%PROJECT_ID%"
exit /b %errorlevel%
