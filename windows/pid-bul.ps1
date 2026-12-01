# Verilen TCP portunu DİNLEYEN node süreçlerinin PID'lerini yazdırır.
# netstat çıktısı Windows diline göre çevrildiği için (TR: "DİNLİYOR") onun yerine
# dil bağımsız Get-NetTCPConnection kullanılır. Yalnızca 'node' süreçleri döner;
# porta başka bir program bağlıysa ona dokunulmaz.
param([int]$Port = 4100)
$ErrorActionPreference = 'SilentlyContinue'
$pids = (Get-NetTCPConnection -LocalPort $Port -State Listen).OwningProcess | Sort-Object -Unique
foreach ($p in $pids) {
  $proc = Get-Process -Id $p
  if ($proc -and $proc.ProcessName -eq 'node') { Write-Output $p }
}
