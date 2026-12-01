// KRİTİK VERİ DOSYALARI İÇİN GÜVENLİ JSON OKUMA/YAZMA
//
// Neden? Önceki sürüm metadata/subclip/indeks dosyalarını doğrudan üzerine yazıyordu.
// Yazma sırasında elektrik kesilir veya VM çökerse dosya yarım kalıyordu; açılışta
// okunamayan dosya SESSİZCE boş kabul ediliyor, ilk kayıtta da bu boş içerik diske
// yazılıyordu -> tüm arşivin metadata'sı geri dönüşsüz kayboluyordu.
//
// Yazma:  geçici dosya -> fsync (diske kesin yaz) -> mevcut dosya .bak olur -> geçici dosya yerine geçer
// Okuma:  dosya bozuk/eksikse sessizce boş DÖNMEZ:
//           1) bozuk dosyayı "<ad>.bozuk-<zaman>" olarak saklar (veri kaybolmaz, incelenebilir)
//           2) .bak'tan kurtarmayı dener ve log'a yazar
//           3) ikisi de yoksa varsayılanı döndürür ve HATA loglar

const fs = require('fs');

function log(level, msg) {
  try { require('./state').pushLog(level, msg, 'system'); } catch (e) { /* log hazır değilse */ }
}

function writeJsonAtomic(file, data, pretty = true) {
  const tmp = file + '.tmp';
  const bak = file + '.bak';
  const body = pretty ? JSON.stringify(data, null, 2) : JSON.stringify(data);
  const fd = fs.openSync(tmp, 'w');
  try {
    fs.writeSync(fd, body, 0, 'utf8');
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  // Mevcut sürüm yedeğe, yenisi yerine. İki yeniden adlandırma arasında çökülürse
  // asıl dosya yoktur ama .bak vardır; readJsonSafe onu kullanır.
  if (fs.existsSync(file)) {
    try { fs.renameSync(file, bak); } catch (e) { /* yedek alınamadıysa yine de yazmaya devam */ }
  }
  fs.renameSync(tmp, file);
}

function tryParse(file) {
  const raw = fs.readFileSync(file, 'utf8');
  return JSON.parse(raw);
}

function readJsonSafe(file, fallback, label) {
  const bak = file + '.bak';
  const name = label || file;
  const hadFile = fs.existsSync(file);
  const hadBak = fs.existsSync(bak);
  if (!hadFile && !hadBak) return fallback;   // hiç oluşturulmamış: normal ilk açılış

  if (hadFile) {
    try {
      return tryParse(file);
    } catch (e) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-');
      const corrupt = `${file}.bozuk-${stamp}`;
      try { fs.renameSync(file, corrupt); } catch (e2) { /* taşınamadıysa yerinde kalsın */ }
      log('error', `${name} bozuk (${e.message}). Bozuk dosya saklandı: ${corrupt}`);
    }
  }
  if (hadBak) {
    try {
      const data = tryParse(bak);
      log('warn', hadFile
        ? `${name} yedekten (.bak) kurtarıldı — son kayıttaki değişiklik kaybolmuş olabilir.`
        : `${name} eksikti (yazım sırasında kesinti), yedekten (.bak) geri yüklendi.`);
      try { writeJsonAtomic(file, data); } catch (e) { log('warn', `${name} yedekten okundu ama yeniden yazılamadı: ${e.message}`); }
      return data;
    } catch (e) {
      log('error', `${name} yedeği de okunamadı (${e.message}).`);
    }
  }
  log('error', `${name} kurtarılamadı; boş başlatılıyor. Saklanan .bozuk-* dosyasını inceleyin.`);
  return fallback;
}

module.exports = { writeJsonAtomic, readJsonSafe };
