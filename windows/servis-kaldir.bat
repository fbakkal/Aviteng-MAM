@echo off
setlocal EnableExtensions
REM ============================================================
REM  PLAYOUT MAM - SERVISI KALDIR (YONETICI olarak calistirin)
REM  Zamanlanmis gorev ve guvenlik duvari kurali silinir.
REM  Dosyalar, config.json, local depo ve cache SILINMEZ.
REM ============================================================
net session >nul 2>&1
if errorlevel 1 (
  echo [HATA] Yonetici olarak calistirin.
  pause & exit /b 1
)
call "%~dp0durdur.bat"
schtasks /Delete /TN "PlayoutMAM" /F >nul 2>nul && echo [OK] Zamanlanmis gorev silindi.
netsh advfirewall firewall delete rule name="Playout MAM" >nul 2>nul && echo [OK] Guvenlik duvari kurali silindi.
del /q "%~dp0.durdur" >nul 2>nul
echo.
echo Servis kaldirildi. Uygulama klasorunu artik silebilir veya windows\baslat.bat ile elle calistirabilirsiniz.
pause
