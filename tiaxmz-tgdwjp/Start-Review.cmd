@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
node "%~dp0scripts\launch-review.cjs" "%~1"
if errorlevel 1 pause
