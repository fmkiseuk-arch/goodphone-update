@echo off
setlocal
cd /d "%~dp0"
"%~dp0goodphone-server.exe" install --from-cmd
set GP_CODE=%ERRORLEVEL%
pause
exit /b %GP_CODE%
