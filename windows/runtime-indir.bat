@echo off
REM ============================================================
REM  Tasinabilir Node.js + ffmpeg indir (INTERNET gerekir).
REM  VM'de internet yoksa bunu internetli bir PC'de calistirip
REM  olusan 'runtime' klasorunu VM'deki paketin icine kopyalayin.
REM ============================================================
powershell -ExecutionPolicy Bypass -NoProfile -File "%~dp0runtime-indir.ps1"
echo.
pause
