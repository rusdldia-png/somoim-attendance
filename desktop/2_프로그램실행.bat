@echo off
chcp 65001 >nul
cd /d "%~dp0"
if exist "크루 출석관리.exe" (
  start "" "크루 출석관리.exe"
  exit /b
)
set "NODE=runtime\node.exe"
if not exist "%NODE%" set "NODE=node"
start "" http://127.0.0.1:43151/
"%NODE%" "src\stage3_server.cjs" --port 43151
pause
