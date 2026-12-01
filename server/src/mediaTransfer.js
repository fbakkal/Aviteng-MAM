const fs = require('fs');
const path = require('path');

// Ana depodaki bir dosyayı local depoya kopyalar. Kategori klasör yapısı korunur.
//
// Güvenli kopyalama:
//  - Önce '<ad>.part' olarak kopyalanır, bitince gerçek ada yeniden adlandırılır.
//    Kopyalama yarıda kesilirse (VM kapanması, ağ kopması) yarım dosya hiçbir
//    zaman "hazır" görünmez; tarayıcı .part uzantısını yok sayar.
//  - Kuyruk: aynı anda en fazla MAX_CONCURRENT kopya çalışır; çok sayıda dosya
//    seçildiğinde disk/ağ boğulmaz.

const MAX_CONCURRENT = 2;
let running = 0;
const queue = [];

function pump() {
  while (running < MAX_CONCURRENT && queue.length) {
    const job = queue.shift();
    running++;
    copyOne(job).then((res) => {
      running--;
      job.resolve(res);
      pump();
    });
  }
}

function copyOne({ srcFull, destFull }) {
  return new Promise((resolve) => {
    const part = destFull + '.part';
    try {
      fs.mkdirSync(path.dirname(destFull), { recursive: true });
      try { fs.unlinkSync(part); } catch (e) { /* eski yarım kopya yoksa sorun değil */ }
    } catch (e) {
      return resolve({ status: 'error', message: e.message });
    }
    fs.copyFile(srcFull, part, (err) => {
      if (err) {
        try { fs.unlinkSync(part); } catch (e) { /* yarım dosya hiç oluşmadıysa silinecek bir şey yok */ }
        return resolve({ status: 'error', message: err.message });
      }
      fs.rename(part, destFull, (err2) => {
        if (err2) {
          try { fs.unlinkSync(part); } catch (e) { /* yarım dosya hiç oluşmadıysa silinecek bir şey yok */ }
          return resolve({ status: 'error', message: err2.message });
        }
        resolve({ status: 'done', message: 'Transfer tamamlandı' });
      });
    });
  });
}

function transferToLocal(asset, mainPath, localPath) {
  const srcFull = path.join(mainPath, asset.relPath);
  const destFull = path.join(localPath, asset.category, asset.name);
  if (!fs.existsSync(srcFull)) {
    return Promise.resolve({ status: 'error', message: 'Kaynak dosya ana depoda bulunamadı.' });
  }
  return new Promise((resolve) => {
    queue.push({ srcFull, destFull, resolve });
    pump();
  });
}

function queueInfo() {
  return { running, queued: queue.length };
}

module.exports = { transferToLocal, queueInfo };
