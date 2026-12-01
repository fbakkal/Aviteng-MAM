# ==============================================================
#  PLAYOUT MAM - TASINABILIR CALISMA ORTAMI INDIRME (Windows)
#
#  Node.js (taşınabilir zip) ve ffmpeg/ffprobe'u paket içindeki
#  'runtime' klasörüne indirir. Sisteme hiçbir şey KURMAZ.
#
#  VM'de internet VARSA : bu scripti doğrudan VM'de çalıştırın.
#  VM'de internet YOKSA : internetli bir bilgisayarda çalıştırın,
#                         oluşan 'runtime' klasörünü VM'deki paketin
#                         içine kopyalayın.
#
#  Kullanım:  windows\runtime-indir.bat  (çift tıklayın)
# ==============================================================

$ErrorActionPreference = 'Stop'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Root    = Split-Path -Parent $PSScriptRoot
$Runtime = Join-Path $Root 'runtime'
$Tmp     = Join-Path $env:TEMP 'playout-mam-runtime'
New-Item -ItemType Directory -Force -Path $Runtime, $Tmp | Out-Null

function Get-File($url, $dest) {
  Write-Host "  indiriliyor: $url" -ForegroundColor Gray
  try { Invoke-WebRequest -Uri $url -OutFile $dest -UseBasicParsing }
  catch {
    Write-Host "  Invoke-WebRequest başarısız, curl deneniyor..." -ForegroundColor Yellow
    & curl.exe -L --fail -o $dest $url
    if ($LASTEXITCODE -ne 0) { throw "İndirilemedi: $url" }
  }
}

Write-Host ""
Write-Host "==== PLAYOUT MAM - calisma ortami indiriliyor ====" -ForegroundColor Cyan
Write-Host "Hedef: $Runtime"
Write-Host ""

# ---------------------------------------------------------- 1) Node.js (24 LTS)
Write-Host "[1/2] Node.js (24 LTS, taşınabilir)" -ForegroundColor Green
$NodeVer = 'v24.23.0'   # yedek sürüm; çevrimiçi güncel 24.x LTS aranır
try {
  $idx = Invoke-RestMethod -Uri 'https://nodejs.org/dist/index.json' -UseBasicParsing
  $pick = $idx | Where-Object { $_.lts -and $_.version -like 'v24.*' -and $_.files -contains 'win-x64-zip' } | Select-Object -First 1
  if ($pick) { $NodeVer = $pick.version }
} catch { Write-Host "  Sürüm listesi alınamadı, $NodeVer kullanılacak." -ForegroundColor Yellow }

$NodeZip = Join-Path $Tmp "node-$NodeVer-win-x64.zip"
Get-File "https://nodejs.org/dist/$NodeVer/node-$NodeVer-win-x64.zip" $NodeZip
if (Test-Path (Join-Path $Runtime 'node')) { Remove-Item (Join-Path $Runtime 'node') -Recurse -Force }
Expand-Archive -Path $NodeZip -DestinationPath $Tmp -Force
Move-Item (Join-Path $Tmp "node-$NodeVer-win-x64") (Join-Path $Runtime 'node')
Write-Host "  OK: runtime\node\node.exe ($NodeVer)" -ForegroundColor Green

# ---------------------------------------------------------- 2) ffmpeg (essentials)
# MAM yalnızca thumbnail ve ffprobe kullanır; DeckLink gerekmez -> 'essentials' yeterli.
Write-Host ""
Write-Host "[2/2] ffmpeg + ffprobe (gyan.dev essentials)" -ForegroundColor Green
$FfZip = Join-Path $Tmp 'ffmpeg-essentials.zip'
Get-File 'https://www.gyan.dev/ffmpeg/builds/ffmpeg-release-essentials.zip' $FfZip
$FfTmp = Join-Path $Tmp 'ff'
if (Test-Path $FfTmp) { Remove-Item $FfTmp -Recurse -Force }
Expand-Archive -Path $FfZip -DestinationPath $FfTmp -Force
$inner = Get-ChildItem $FfTmp -Directory | Select-Object -First 1
if (Test-Path (Join-Path $Runtime 'ffmpeg')) { Remove-Item (Join-Path $Runtime 'ffmpeg') -Recurse -Force }
Move-Item $inner.FullName (Join-Path $Runtime 'ffmpeg')

$ffExe = Join-Path $Runtime 'ffmpeg\bin\ffmpeg.exe'
$fpExe = Join-Path $Runtime 'ffmpeg\bin\ffprobe.exe'
if ((Test-Path $ffExe) -and (Test-Path $fpExe)) {
  $v = (& $ffExe -hide_banner -version 2>&1 | Select-Object -First 1)
  Write-Host "  OK: $v" -ForegroundColor Green
} else {
  Write-Host "  [HATA] ffmpeg.exe / ffprobe.exe bulunamadı." -ForegroundColor Red
}

Remove-Item $Tmp -Recurse -Force -ErrorAction SilentlyContinue

Write-Host ""
Write-Host "==== TAMAMLANDI ====" -ForegroundColor Cyan
Write-Host "Sıradaki adım: windows\kur.bat"
Write-Host "(VM internetsizse: '$Runtime' klasörünü VM'deki paketin içine kopyalayın.)"
Write-Host ""
