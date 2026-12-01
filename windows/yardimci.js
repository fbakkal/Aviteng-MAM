// Windows .bat scriptlerinin yardımcısı. Komut satırına gömülü JavaScript
// yerine burada durur (cmd tırnak/özel karakter sorunlarını önler).
// Tüm yollar ortam değişkenleriyle gelir: ROOT, CONFIG_PATH, FFMPEG, FFPROBE, FFOK
//
//   node yardimci.js port     -> config'teki portu yazdırır
//   node yardimci.js setff    -> ffmpeg/ffprobe yollarını config'e yazar
//   node yardimci.js mkdirs   -> depo/cache/log klasörlerini oluşturur
const fs = require('fs');
const path = require('path');

const cmd = process.argv[2];
const cfgPath = process.env.CONFIG_PATH;
const root = process.env.ROOT || process.cwd();

function readCfg() {
  try { return JSON.parse(fs.readFileSync(cfgPath, 'utf8')); }
  catch (e) { console.error('config.json okunamadi: ' + e.message); process.exit(2); }
}

if (cmd === 'port') {
  let port = 4100;
  try { port = (readCfg().server || {}).port || 4100; } catch (e) { /* config yoksa/bozuksa varsayılan port */ }
  console.log(port);
} else if (cmd === 'setff') {
  const c = readCfg();
  c.paths = c.paths || {};
  if (process.env.FFOK === '1') {
    c.paths.ffmpeg = process.env.FFMPEG || 'ffmpeg';
    c.paths.ffprobe = process.env.FFPROBE || 'ffprobe';
    fs.writeFileSync(cfgPath, JSON.stringify(c, null, 2));
    console.log('  ffmpeg yolu config.json\'a yazildi');
  }
} else if (cmd === 'mkdirs') {
  const c = readCfg();
  const s = c.storage || {};
  for (const d of [s.mainPath, s.localPath, s.cachePath, (c.logging || {}).dir]) {
    if (!d) continue;
    if (/^\\\\/.test(d)) { console.log('  ag paylasimi (olusturulmaz): ' + d); continue; }
    const a = path.resolve(root, d);
    try { fs.mkdirSync(a, { recursive: true }); console.log('  klasor: ' + a); }
    catch (e) { console.log('  OLUSTURULAMADI: ' + a + ' -> ' + e.message); }
  }
} else if (cmd === 'taskxml') {
  // Zamanlanmış görev tanımı (UTF-16 LE, BOM'lu - schtasks bunu bekler).
  // ExecutionTimeLimit=PT0S: Windows'un varsayılan 72 saat sınırını KALDIRIR.
  // BootTrigger Delay=PT45S: ağ paylaşımlarının bağlanmasına zaman tanır.
  const out = process.argv[3];
  const x = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  const loop = path.join(root, 'windows', 'servis-dongu.bat');
  const xml = `<?xml version="1.0" encoding="UTF-16"?>
<Task version="1.2" xmlns="http://schemas.microsoft.com/windows/2004/02/mit/task">
  <RegistrationInfo><Description>Playout MAM - medya varlik yonetimi servisi</Description></RegistrationInfo>
  <Triggers><BootTrigger><Enabled>true</Enabled><Delay>PT45S</Delay></BootTrigger></Triggers>
  <Principals><Principal id="Author"><RunLevel>HighestAvailable</RunLevel></Principal></Principals>
  <Settings>
    <MultipleInstancesPolicy>IgnoreNew</MultipleInstancesPolicy>
    <DisallowStartIfOnBatteries>false</DisallowStartIfOnBatteries>
    <StopIfGoingOnBatteries>false</StopIfGoingOnBatteries>
    <AllowHardTerminate>true</AllowHardTerminate>
    <StartWhenAvailable>true</StartWhenAvailable>
    <RunOnlyIfNetworkAvailable>false</RunOnlyIfNetworkAvailable>
    <IdleSettings><StopOnIdleEnd>false</StopOnIdleEnd><RestartOnIdle>false</RestartOnIdle></IdleSettings>
    <AllowStartOnDemand>true</AllowStartOnDemand>
    <Enabled>true</Enabled>
    <Hidden>false</Hidden>
    <RunOnlyIfIdle>false</RunOnlyIfIdle>
    <WakeToRun>false</WakeToRun>
    <ExecutionTimeLimit>PT0S</ExecutionTimeLimit>
    <Priority>6</Priority>
    <RestartOnFailure><Interval>PT1M</Interval><Count>999</Count></RestartOnFailure>
  </Settings>
  <Actions Context="Author">
    <Exec><Command>"${x(loop)}"</Command><WorkingDirectory>${x(root)}</WorkingDirectory></Exec>
  </Actions>
</Task>
`;
  fs.writeFileSync(out, Buffer.concat([Buffer.from([0xFF, 0xFE]), Buffer.from(xml, 'utf16le')]));
  console.log('  gorev tanimi: ' + out);
} else {
  console.log('kullanim: node yardimci.js port|setff|mkdirs|taskxml <dosya>');
  process.exit(1);
}
