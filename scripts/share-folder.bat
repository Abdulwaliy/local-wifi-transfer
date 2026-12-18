@echo off
setlocal
set "SCRIPT_DIR=%~dp0"
set "TARGET_DIR=%~1"
if "%TARGET_DIR%"=="" (
  node "%SCRIPT_DIR%..\src\cli.js"
) else (
  node "%SCRIPT_DIR%..\src\cli.js" --dir "%TARGET_DIR%"
)
pause
