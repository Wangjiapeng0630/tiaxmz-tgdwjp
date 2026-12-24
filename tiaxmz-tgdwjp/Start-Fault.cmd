@echo off
setlocal DisableDelayedExpansion
chcp 65001 >nul
node "%~dp0scripts\tia-fault.cjs" start "%~1"
pause
