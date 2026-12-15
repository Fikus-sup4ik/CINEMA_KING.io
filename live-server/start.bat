@echo off
chcp 65001 >nul
cd /d "%~dp0"
if not exist node_modules (
  echo Встановлюю залежності, зачекайте...
  call npm install
)
start "" http://localhost:8787/
node server.js
pause
