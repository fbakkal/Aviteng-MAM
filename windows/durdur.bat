@echo off
setlocal EnableExtensions
REM ============================================================
REM  PLAYOUT MAM - DURDUR (servis veya elle baslatilmis)
REM  Servis olarak kuruluysa yonetici olarak calistirin.
REM ============================================================
pushd "%~dp0.."
set "ROOT=%CD%"
set "NODE=node"
if exist "%ROOT%\runtime\node\node.exe" set "NODE=%ROOT%\runtime\node\node.exe"
set "CONFIG_PATH=%ROOT%\config.json"
set "PORT=4100"
if exist "%CONFIG_PATH%" (
  for /f "usebackq delims=" %%P in (`"%NODE%" "%ROOT%\windows\yardimci.js" port`) do set "PORT=%%P"
)

REM Servis dongusune "yeniden baslatma" demesi icin isaret birak
echo durdur> "%ROOT%\windows\.durdur"
schtasks /End /TN "PlayoutMAM" >nul 2>nul

set "BULUNDU="
for /f "usebackq delims=" %%A in (`powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\windows\pid-bul.ps1" %PORT%`) do (
  set "BULUNDU=1"
  taskkill /PID %%A /F >nul 2>nul
)
if defined BULUNDU (
  echo [OK] Playout MAM durduruldu ^(port %PORT%^).
) else (
  echo Port %PORT% uzerinde calisan MAM bulunamadi ^(zaten kapali olabilir^).
  del /q "%ROOT%\windows\.durdur" >nul 2>nul
)
echo Tekrar baslatmak icin: schtasks /Run /TN PlayoutMAM  ^(servis^) veya windows\baslat.bat
popd
timeout /t 3 >nul 2>nul
