@echo off
REM Vibenite Drop Maps - start on Windows. Double-click this file.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
if not exist node_modules (echo Installing dependencies... & call npm install --omit=dev || (pause & exit /b 1))
where cloudflared >nul 2>nul && (
  echo Starting a free Cloudflare tunnel so friends can connect over the internet...
  echo Look for the https://....trycloudflare.com link in the new window and send it to your friends.
  start "Vibenite tunnel" cloudflared tunnel --url http://localhost:3000
) || (
  echo Tip: install cloudflared to share over the internet - see README "Host it from your PC".
)
start "" http://localhost:3000
call npm start
pause
