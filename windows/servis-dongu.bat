@echo off
setlocal EnableExtensions
REM ============================================================
REM  PLAYOUT MAM - SERVIS DONGUSU (zamanlanmis gorev calistirir)
REM  Elle calistirmaniza gerek yok. Sunucu kapanirsa 5 sn sonra
REM  yeniden baslatir. Durdurmak icin: windows\durdur.bat
REM ============================================================
pushd "%~dp0.."
set "ROOT=%CD%"
set "NODE=node"
if exist "%ROOT%\runtime\node\node.exe" set "NODE=%ROOT%\runtime\node\node.exe"
if exist "%ROOT%\runtime\ffmpeg\bin" set "PATH=%ROOT%\runtime\ffmpeg\bin;%PATH%"
set "CONFIG_PATH=%ROOT%\config.json"
set "FLAG=%ROOT%\windows\.durdur"
set "CLOG=%ROOT%\logs\servis-konsol.log"
if not exist "%ROOT%\logs" mkdir "%ROOT%\logs"
if exist "%FLAG%" del /q "%FLAG%"

:dongu
echo [%date% %time%] MAM baslatiliyor >> "%CLOG%"
"%NODE%" "%ROOT%\server\src\server.js" >> "%CLOG%" 2>&1
echo [%date% %time%] MAM durdu (kod %errorlevel%) >> "%CLOG%"
if exist "%FLAG%" goto :son
REM 'timeout' arka planda calismaz; bekleme icin ping kullanilir (~5 sn)
ping -n 6 127.0.0.1 >nul
goto :dongu

:son
del /q "%FLAG%" >nul 2>nul
echo [%date% %time%] Servis durduruldu (istek uzerine) >> "%CLOG%"
popd
exit /b 0
