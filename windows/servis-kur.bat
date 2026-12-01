@echo off
setlocal EnableExtensions
REM ============================================================
REM  PLAYOUT MAM - KALICI SERVIS KURULUMU (YONETICI olarak calistirin)
REM  - Windows acilisinda otomatik baslar (oturum acmaya gerek yok)
REM  - Kapanirsa otomatik yeniden baslar
REM  - Windows Guvenlik Duvari'nda portu acar
REM ============================================================
net session >nul 2>&1
if errorlevel 1 (
  echo [HATA] Bu script YONETICI olarak calistirilmali.
  echo        Dosyaya sag tiklayin ^> "Yonetici olarak calistir"
  pause & exit /b 1
)

pushd "%~dp0.."
set "ROOT=%CD%"
set "NODE="
if exist "%ROOT%\runtime\node\node.exe" set "NODE=%ROOT%\runtime\node\node.exe"
if not defined NODE ( where node >nul 2>nul && set "NODE=node" )
if not defined NODE (
  echo [HATA] Node.js yok. Once windows\kur.bat calistirin.
  goto :fail
)
set "CONFIG_PATH=%ROOT%\config.json"
if not exist "%CONFIG_PATH%" (
  echo [HATA] config.json yok. Once windows\kur.bat calistirin.
  goto :fail
)
for /f "usebackq delims=" %%P in (`"%NODE%" "%ROOT%\windows\yardimci.js" port`) do set "PORT=%%P"
if not defined PORT set "PORT=4100"

echo.
echo ==== PLAYOUT MAM - SERVIS KURULUMU ====
echo.
echo Servis hangi Windows hesabiyla calissin?
echo   - Ana depo YEREL bir diskteyse: bos birakin (SYSTEM hesabi).
echo   - Ana depo bir AG PAYLASIMINDAYSA (\\nas\arsiv): paylasima erisebilen
echo     bir hesap girin (orn. DOMAIN\mamservis veya .\mamservis).
echo     Not: SYSTEM hesabi ag paylasimlarina genelde erisemez ve
echo     eslenmis surucu harfleri (Z:) servislerde GORUNMEZ - UNC yol kullanin.
echo.
set "HESAP="
set /p "HESAP=Hesap (bos = SYSTEM): "

set "XML=%TEMP%\playout-mam-gorev.xml"
"%NODE%" "%ROOT%\windows\yardimci.js" taskxml "%XML%"
if errorlevel 1 goto :fail

schtasks /Delete /TN "PlayoutMAM" /F >nul 2>nul
if "%HESAP%"=="" (
  schtasks /Create /TN "PlayoutMAM" /XML "%XML%" /RU SYSTEM /F
) else (
  echo "%HESAP%" hesabinin parolasi sorulacak:
  schtasks /Create /TN "PlayoutMAM" /XML "%XML%" /RU "%HESAP%" /RP * /F
)
if errorlevel 1 (
  echo [HATA] Zamanlanmis gorev olusturulamadi.
  del /q "%XML%" >nul 2>nul
  goto :fail
)
del /q "%XML%" >nul 2>nul
echo [OK] Zamanlanmis gorev: PlayoutMAM (acilista otomatik)

netsh advfirewall firewall delete rule name="Playout MAM" >nul 2>nul
netsh advfirewall firewall add rule name="Playout MAM" dir=in action=allow protocol=TCP localport=%PORT% >nul
if errorlevel 1 (
  echo [UYARI] Guvenlik duvari kurali eklenemedi. TCP %PORT% portunu elle acin.
) else (
  echo [OK] Guvenlik duvari: TCP %PORT% gelen baglantilara acik
)

REM Elle baslatilmis bir kopya varsa kapat (port cakismasin)
for /f "usebackq delims=" %%A in (`powershell -NoProfile -ExecutionPolicy Bypass -File "%ROOT%\windows\pid-bul.ps1" %PORT%`) do taskkill /PID %%A /F >nul 2>nul

schtasks /Run /TN "PlayoutMAM" >nul
echo [OK] Servis baslatildi.
echo.
echo Arayuz: http://localhost:%PORT%   (agdan: http://VM-IP:%PORT%)
echo Konsol logu: %ROOT%\logs\servis-konsol.log
echo Durdurmak:      windows\durdur.bat
echo Yeniden baslat: windows\yeniden-baslat.bat
echo Kaldirmak:      windows\servis-kaldir.bat
echo.
popd
pause
exit /b 0

:fail
echo.
popd
pause
exit /b 1
