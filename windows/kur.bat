@echo off
setlocal EnableExtensions
REM ============================================================
REM  PLAYOUT MAM - WINDOWS KURULUM (VM / sunucu)
REM  - Node.js ve ffmpeg'i bulur (paketteki runtime veya sistem)
REM  - config.json'u ornekten olusturur, ffmpeg yollarini yazar
REM  - Depo / cache / log klasorlerini olusturur
REM  Yonetici yetkisi GEREKMEZ (servis kurulumu ayri: servis-kur.bat)
REM ============================================================

pushd "%~dp0.."
set "ROOT=%CD%"
echo.
echo ==== PLAYOUT MAM - KURULUM ====
echo Paket: %ROOT%
echo.

REM ---------------------------------------------------- 1) Node.js
set "NODE="
if exist "%ROOT%\runtime\node\node.exe" set "NODE=%ROOT%\runtime\node\node.exe"
if not defined NODE (
  where node >nul 2>nul && set "NODE=node"
)
if not defined NODE (
  echo [HATA] Node.js bulunamadi.
  echo   Secenek 1: windows\runtime-indir.bat  ^(tasinabilir, sisteme kurmaz^)
  echo   Secenek 2: nodejs.org adresinden Node.js 24 LTS kurun
  goto :fail
)
"%NODE%" -e "process.exit(parseInt(process.versions.node)>=18?0:1)"
if errorlevel 1 (
  echo [HATA] Node.js surumu eski. En az 18 gerekli ^(24 LTS onerilir^).
  goto :fail
)
for /f "usebackq delims=" %%V in (`"%NODE%" -v`) do echo [OK] Node.js %%V  ^(%NODE%^)

REM ---------------------------------------------------- 2) ffmpeg / ffprobe
set "FFMPEG=ffmpeg"
set "FFPROBE=ffprobe"
set "FFOK=0"
if exist "%ROOT%\runtime\ffmpeg\bin\ffmpeg.exe" (
  set "FFMPEG=%ROOT%\runtime\ffmpeg\bin\ffmpeg.exe"
  set "FFPROBE=%ROOT%\runtime\ffmpeg\bin\ffprobe.exe"
  set "FFOK=1"
) else (
  where ffmpeg >nul 2>nul && where ffprobe >nul 2>nul && set "FFOK=1"
)
if "%FFOK%"=="1" (
  echo [OK] ffmpeg: %FFMPEG%
) else (
  echo [UYARI] ffmpeg/ffprobe bulunamadi. MAM calisir ama thumbnail ve sure okunamaz.
  echo         Cozum: windows\runtime-indir.bat
)

REM ---------------------------------------------------- 3) uygulama dosyalari
if not exist "%ROOT%\server\src\server.js" (
  echo [HATA] server\src\server.js yok. Paket eksik.
  goto :fail
)
if not exist "%ROOT%\server\node_modules\express" (
  echo [BILGI] server\node_modules eksik, npm ile kuruluyor ^(internet gerekir^)...
  pushd "%ROOT%\server"
  call npm install --omit=dev --no-audit --no-fund
  popd
  if not exist "%ROOT%\server\node_modules\express" (
    echo [HATA] Bagimliliklar kurulamadi.
    goto :fail
  )
)
echo [OK] Sunucu bagimliliklari hazir
if exist "%ROOT%\web\dist\index.html" (
  echo [OK] Arayuz hazir ^(web\dist^)
) else (
  echo [UYARI] web\dist yok - arayuz acilmaz. Paketi yeniden indirin.
)

REM ---------------------------------------------------- 4) config.json
set "CONFIG_PATH=%ROOT%\config.json"
if not exist "%CONFIG_PATH%" (
  copy /Y "%ROOT%\config.ornek.json" "%CONFIG_PATH%" >nul
  echo [OK] config.json olusturuldu
) else (
  echo [OK] config.json mevcut, korundu
)
REM Yollar ortam degiskeniyle aktarilir (ters bolu / bosluk sorunu olmaz)
"%NODE%" "%ROOT%\windows\yardimci.js" setff

REM ---------------------------------------------------- 5) klasorler
"%NODE%" "%ROOT%\windows\yardimci.js" mkdirs

echo.
echo ==== KURULUM TAMAM ====
echo.
echo Siradaki adimlar:
echo   1) config.json dosyasini Not Defteri ile acin:
echo        storage.mainPath  = ana arsiv ^(orn. D:\\arsiv veya \\\\nas\\arsiv^)
echo        storage.localPath = local depo ^(hizli disk^)
echo      ^(JSON icinde her ters bolu ikilenir: D:\\arsiv^)
echo   2) Deneme icin:   windows\baslat.bat
echo   3) Kalici calisma: windows\servis-kur.bat  ^(Yonetici olarak^)
echo.
popd
pause
exit /b 0

:fail
echo.
popd
pause
exit /b 1
