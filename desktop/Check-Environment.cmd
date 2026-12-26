@echo off
echo LogicForge - Windows desktop runtime check
where dotnet.exe >nul 2>&1
if errorlevel 1 goto missing
dotnet --list-runtimes | findstr /L /C:"Microsoft.WindowsDesktop.App 8." >nul
if errorlevel 1 goto missing
echo Microsoft .NET Desktop Runtime 8 detected.
where node.exe >nul 2>&1 && node --version || echo Install Node.js 22 or newer and check PATH.
echo Open LogicForge.exe for full local checks.
pause
exit /b 0
:missing
echo Install Microsoft .NET 8 Desktop Runtime for Windows, then run this check again.
pause
exit /b 1
