const fs = require('fs');
const path = require('path');

const crypto = require('crypto');
const { state, pushLog } = require('./state');

// SÜRE ÖNBELLEĞİ — taramanın BLOKLAMAMASI için.
//
// ESKİ DAVRANIŞ (kaldırıldı): tarama sırasında her video için spawnSync(ffprobe)
// çağrılıyordu. Node tek iş parçacıklı olduğu için 1000 dosyalık bir arşivde bu,
// event loop'u dakikalarca kilitliyordu: WebSocket, HTTP ve en kritiği otomasyon
// saati (playbackEngine tick) duruyordu -> klip geçişleri geç kalıyordu.
//
// YENİ DAVRANIŞ: tarama SADECE dosya listesi çıkarır (milisaniyeler sürer).
// Süre, diskteki önbellekten okunur; önbellekte yoksa 0 kalır ve MAM servisi
// (ayrı süreçte) arka planda asenkron olarak doldurur.
let _durCache = null;

function durCachePath() {
  return path.join(state.config.storage.cachePath, 'duration-cache.json');
}

function loadDurationCache() {
  if (_durCache) return _durCache;
  try {
    _durCache = require('./safeJson').readJsonSafe(durCachePath(), {}, 'Süre önbelleği (duration-cache.json)');
  } catch (e) {
    pushLog('warn', `Süre önbelleği okunamadı, boş başlatılıyor: ${e.message}`, 'mam', null, { err: e });
    _durCache = {};
  }
  return _durCache;
}

function saveDurationCache() {
  if (!_durCache) return;
  try {
    fs.mkdirSync(state.config.storage.cachePath, { recursive: true });
    require('./safeJson').writeJsonAtomic(durCachePath(), _durCache, false);
  } catch (e) {
    pushLog('warn', `Süre önbelleği kaydedilemedi: ${e.message}`, 'mam', null, { err: e });
  }
}

// Anahtar: yol + boyut + değişim zamanı. Dosya değişirse önbellek otomatik geçersiz olur.
function durKey(relPath, stat) {
  return `${relPath}|${stat.size}|${Math.round(stat.mtimeMs)}`;
}

function cachedDuration(relPath, stat) {
  const cache = loadDurationCache();
  const v = cache[durKey(relPath, stat)];
  return typeof v === 'number' ? v : 0;
}

function setCachedDuration(relPath, stat, duration) {
  const cache = loadDurationCache();
  cache[durKey(relPath, stat)] = duration;
}

// Ana depo kimliği: relPath'ten türetilir -> yeniden başlatma ve taramalarda AYNI kalır.
// (Önceki sürüm her taramada rastgele kimlik üretiyordu; API kullanan sistemler
// kaydettikleri kimlikle klibi bir daha bulamazdı.)
function mainIdFor(relPath) {
  const norm = String(relPath || '').replace(/\\/g, '/');
  return 'main-' + crypto.createHash('md5').update(norm).digest('hex').slice(0, 16);
}

// Ana depoyu tarar: alt klasörler kategori, içindeki video/görseller asset olur.
// Ana depoya ASLA yazmaz. Yol yoksa/erişilemiyorsa boş liste döner (çökmez);
// durum arayüzde "Ana depoya erişilemiyor" olarak görünür.
function scanMain(basePath) {
  const cfg = state.config.storage;
  const assets = [];
  let categories = [];
  try {
    categories = fs.readdirSync(basePath, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch (e) {
    return assets;
  }
  for (const catDir of categories) {
    const catPath = path.join(basePath, catDir.name);
    let files = [];
    try { files = fs.readdirSync(catPath, { withFileTypes: true }).filter((f) => f.isFile()); }
    catch (e) { pushLog('warn', `Ana depo klasörü okunamadı: ${catDir.name} (${e.message})`, 'mam'); continue; }
    for (const f of files) {
      const ext = path.extname(f.name).toLowerCase();
      const isVideo = cfg.videoExtensions.includes(ext);
      const isImage = cfg.imageExtensions.includes(ext);
      if (!isVideo && !isImage) continue;
      // relPath her platformda '/' ile tutulur (Windows'ta path.join '\\' üretirdi;
      // local depo ve metadata anahtarlarıyla eşleşmesi için tek biçim şart).
      const relPath = catDir.name + '/' + f.name;
      let st = null;
      try { st = fs.statSync(path.join(catPath, f.name)); } catch (e) {
        pushLog('debug', `Dosya bilgisi okunamadı, atlandı: ${catDir.name}/${f.name} (${e.message})`, 'mam');
        continue;
      }
      assets.push({
        id: mainIdFor(relPath),
        name: f.name,
        category: catDir.name,
        duration: isVideo ? cachedDuration(relPath, st) : 0,
        relPath,
        size: st.size
      });
    }
  }
  return assets;
}

module.exports = { scanMain, mainIdFor, cachedDuration, setCachedDuration, saveDurationCache };
