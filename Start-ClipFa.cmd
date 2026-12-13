@echo off
setlocal
cd /d "%~dp0"
where node >nul 2>&1 || (echo Install Node.js 22 or newer first. & pause & exit /b 1)
set "HOST=127.0.0.1"
set "PORT=4317"
node -e "fetch('http://127.0.0.1:4317/api/feed',{signal:AbortSignal.timeout(1800)}).then(r=>r.json()).then(d=>process.exit(Array.isArray(d.clips)?0:1)).catch(()=>process.exit(1))"
if not errorlevel 1 (
  start "" "http://127.0.0.1:4317"
  exit /b
)
echo Leave this window open for scheduled updates. Press Ctrl+C to stop.
start "" "http://127.0.0.1:4317"
node server.mjs
if errorlevel 1 pause
