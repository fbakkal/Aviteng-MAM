@echo off
setlocal EnableExtensions
REM ============================================================
REM  PLAYOUT MAM - SERVISI YENIDEN BASLAT
REM  Sunucu sureci kapatilir; servis dongusu 5 sn icinde yeniden
REM  baslatir (config.json'da port vb. degistirdiyseniz kullanin).
REM  Servis kuruluysa YONETICI olarak calistirin.
REM ============================================================
pushd "%~dp0.."
set "ROOT=%CD%"
set "NODE=node"
if exist "%ROOT%\runtime\node\node.exe" set "NODE=%ROOT%\runtime\node\node.exe"
set "CONFIG_PATH=%ROOT%\config.json"
set "PORT=4100"
for /f "usebackq delims=" %%P in (`"%NODE%" "%ROOT%\windows\yardimci.js" port`) do set "PORT=%%P"
del /q "%ROOT%\windows\.durdur" >nul 2>nul

set "BULUNDU="
for /f "usebackq delims=" %%A in (`powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\windows\pid-bul.ps1" %PORT%`) do (
  set "BULUNDU=1"
  taskkill /PID %%A /F >nul 2>nul
)
if defined BULUNDU (
  echo [OK] Sunucu kapatildi, servis 5 sn icinde yeniden baslatacak.
) else (
  echo Calisan sunucu bulunamadi; servis baslatiliyor...
  schtasks /Run /TN "PlayoutMAM" >nul 2>nul || echo Servis kurulu degil. windows\baslat.bat kullanin.
)
echo NOT: config.json'da PORT degistirdiyseniz once durdur.bat ile eski portu kapatin.
popd
timeout /t 4 >nul 2>nul
