@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
node "%~dp0scripts\launch-repair.cjs" "%~1"
pause
