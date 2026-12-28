@echo off
setlocal
cd /d "%~dp0"
"%~dp0goodphone-server.exe" uninstall --from-cmd
set GP_CODE=%ERRORLEVEL%
pause
exit /b %GP_CODE%
