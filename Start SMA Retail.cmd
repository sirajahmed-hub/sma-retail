@echo off
if "%~1"=="open" goto open
title SMA Retail - keep this window open
curl -s -o nul -m 3 http://localhost:5280/
if not errorlevel 1 (
  echo SMA Retail is on already.
  if not "%~1"=="quiet" start "" http://localhost:5280/
  exit /b
)
rem It works from the sma-retailv2 folder and from the folder above it.
if exist "%~dp0server\SmaRetail.Server.csproj" (cd /d "%~dp0server") else (cd /d "%~dp0sma-retailv2\server")
echo.
echo   SMA Retail is starting. The page opens by itself in about half a minute.
rem The till's own program starts it with "quiet" and opens its own window.
echo.
echo   KEEP THIS WINDOW OPEN while you work. You can make it small.
echo   To turn SMA Retail off, close this window.
echo.
if not "%~1"=="quiet" start "" /b cmd /c ""%~f0" open"
dotnet run -- --contentRoot "%CD%" --Handhelds "https://*:5443" --demo
echo.
echo   SMA Retail has stopped. If there is an error above, send a picture of it.
pause
exit /b

:open
for /l %%i in (1,1,150) do (
  curl -s -o nul -m 2 http://localhost:5280/ && (start "" http://localhost:5280/ & exit)
  ping -n 2 127.0.0.1 >nul
)
exit
