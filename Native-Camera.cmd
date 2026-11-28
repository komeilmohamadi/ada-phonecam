@echo off
setlocal
cd /d "%~dp0"
if /i "%~1"=="Status" goto status
if /i "%~1"=="Setup" goto install
if /i "%~1"=="Install" goto install
if /i "%~1"=="Ensure" goto ensure
if /i "%~1"=="Remove" goto remove
if /i "%~1"=="Start" goto start
echo Usage: Native-Camera.cmd Status ^| Install ^| Remove ^| Start
exit /b 1
:status
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Native-Camera-Status.ps1"
exit /b %errorlevel%
:ensure
if exist runtime\native-camera\installed.json if exist runtime\native-camera\AdaCameraBridge.exe exit /b 0
if exist runtime\native-camera\setup-deferred exit /b 0
if exist runtime\server.json exit /b 0
echo Ada PhoneCam can automatically install its optional Windows camera output.
echo This downloads the pinned DirectShow filter and requests administrator approval.
choice /C YN /N /M "Install Ada PhoneCam camera now? [Y/N] "
if errorlevel 2 goto defer
call "%~f0" Install
if errorlevel 1 goto defer
exit /b 0
:defer
if not exist runtime\native-camera mkdir runtime\native-camera
>runtime\native-camera\setup-deferred echo Setup deferred. Run Native-Camera.cmd Install to retry.
echo Windows camera setup deferred. Regular phone streaming is still available.
exit /b 0
:install
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Managed-Camera.ps1" -Action Install
exit /b %errorlevel%
:remove
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\Managed-Camera.ps1" -Action Remove
exit /b %errorlevel%
:start
call "%~dp0Start.bat"
exit /b %errorlevel%
