@echo off
chcp 65001 >nul
cd /d "%~dp0"
set "NODE=runtime\node.exe"
if not exist "%NODE%" set "NODE=node"
"%NODE%" "src\crew_setup.cjs" --open
pause
