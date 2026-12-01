@echo off
setlocal EnableExtensions
REM ============================================================
REM  PLAYOUT MAM - ELLE BASLAT (deneme / bakim icin)
REM  Kalici calisma icin servis-kur.bat kullanin.
REM  Kapatmak icin bu pencerede Ctrl+C.
REM ============================================================
pushd "%~dp0.."
set "ROOT=%CD%"

set "NODE="
if exist "%ROOT%\runtime\node\node.exe" set "NODE=%ROOT%\runtime\node\node.exe"
if not defined NODE ( where node >nul 2>nul && set "NODE=node" )
if not defined NODE (
  echo [HATA] Node.js yok. Once windows\kur.bat calistirin.
  popd & pause & exit /b 1
)
if exist "%ROOT%\runtime\ffmpeg\bin" set "PATH=%ROOT%\runtime\ffmpeg\bin;%PATH%"

set "CONFIG_PATH=%ROOT%\config.json"
if not exist "%CONFIG_PATH%" (
  echo [HATA] config.json yok. Once windows\kur.bat calistirin.
  popd & pause & exit /b 1
)

for /f "usebackq delims=" %%P in (`"%NODE%" "%ROOT%\windows\yardimci.js" port`) do set "PORT=%%P"
if not defined PORT set "PORT=4100"

echo.
echo ==== PLAYOUT MAM baslatiliyor ====
echo Arayuz: http://localhost:%PORT%   (agdan: http://VM-IP:%PORT%)
echo.
start "" /min cmd /c "timeout /t 3 >nul & start http://localhost:%PORT%"
"%NODE%" "%ROOT%\server\src\server.js"
echo.
echo Sunucu durdu.
popd
pause
