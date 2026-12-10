@echo off
REM Vibenite Drop Maps - start on Windows. Double-click this file.
REM To use another port, run in Command Prompt:  set PORT=3001   then   start.bat
cd /d "%~dp0"
if "%PORT%"=="" set PORT=3000
where node >nul 2>nul || (echo Node.js is not installed. Get the LTS version from https://nodejs.org and run this again. & pause & exit /b 1)
if not exist node_modules (echo Installing dependencies... & call npm install --omit=dev || (pause & exit /b 1))
netstat -ano | findstr /R /C:":%PORT% .*LISTENING" >nul && (
  echo.
  echo Port %PORT% is already in use - Vibenite is probably already running in another window.
  echo Close that window and run this again, or use another port: in Command Prompt run  set PORT=3001  then  start.bat
  echo.
  pause
  exit /b 1
)
where cloudflared >nul 2>nul && (
  echo Starting a free Cloudflare tunnel so friends can connect over the internet...
  echo Look for the https://....trycloudflare.com link in the new window and send it to your friends.
  start "Vibenite tunnel" cloudflared tunnel --url http://localhost:%PORT%
) || (
  echo Tip: install cloudflared to share over the internet - see README "Host it from your PC".
)
start "" http://localhost:%PORT%
call npm start
pause
