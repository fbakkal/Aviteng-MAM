const fs = require('fs');
const crypto = require('crypto');
const path = require('path');
const { state, pushLog } = require('./state');

// Kalıcı durum cache/ altında JSON olarak tutulur. Sunucu yeniden başladığında
// buradan okunur; böylece local depodaki aktarılmış asset'lerin süre ve kaynak
// bilgisi kaybolmaz.

function file(name) {
  return path.join(state.config.storage.cachePath, name);
}

function readJson(name, fallback) {
  try {
    // Ana dosya yoksa bile .bak denenir (yazım sırasında kesinti) — kontrolü safeJson yapar.
    return require('./safeJson').readJsonSafe(file(name), fallback, name);
  } catch (e) {
    return fallback;
  }
}

function writeJson(name, data) {
  try {
    fs.mkdirSync(state.config.storage.cachePath, { recursive: true });
    require('./safeJson').writeJsonAtomic(file(name), data);
  } catch (e) {
    pushLog('error', `${name} kaydedilemedi: ${e.message}`);
  }
}

// --- Local storage index ---
// Local depoya aktarılan asset'lerin listesi. Fiziksel dosya local depo
// diskinde durur; index süre/kaynak bilgisini taşır. Açılışta disk taranır
// ve gerçek dosya varlığı esas alınır (silinen dosya index'ten düşer).
function saveLocalIndex() {
  const list = state.localAssets
    .filter((a) => !a.isSubclip)
    .map((a) => ({
      id: a.id, name: a.name, category: a.category, relPath: a.relPath,
      sourceId: a.sourceId, duration: a.duration, transferStatus: a.transferStatus,
      addedAt: a.addedAt || Date.now()
    }));
  writeJson('local-index.json', list);
}


// Local asset kimligi — relPath'ten TURETILEN, KARARLI ve BENZERSIZ kimlik.
//
// KRITIK HATA DUZELTMESI: onceki surum kimligi soyle uretiyordu:
//   'local-' + Buffer.from(cat + '/' + name).toString('hex').slice(0, 12)
// Bu, dosya adinin yalnizca ILK 6 KARAKTERINI kullaniyordu. Sonuc: ayni
// kategorideki TUM dosyalar ayni kimligi aliyordu (orn. 'PROGRAM/...' ->
// hepsi 'local-50524f475241'). Bunun etkileri:
//   - MAM'da tum kliplerin ayni thumbnail'i gostermesi
//   - find(a => a.id === X) daima ILK asset'i dondurdugu icin API'de
//     YANLIS KLIBIN dondurulme riski
//   - silme isleminin yanlis dosyaya gitmesi, subclip baglarinin kopmasi
// Artik relPath'in md5 ozeti kullaniliyor: benzersiz ve yeniden baslatmalar
// arasinda kararli.
function localIdFor(relPath) {
  const norm = String(relPath || '').replace(/\\/g, '/');
  return 'local-' + crypto.createHash('md5').update(norm).digest('hex').slice(0, 12);
}

// Açılışta VEYA elle yeniden taramada local storage'ı geri yükle.
// Disk gerçek kaynaktır; index yalnızca meta (süre/sourceId) sağlar.
// Subclip'ler ve devam eden kopyalamalar KORUNUR (üzerine yazılmaz).
function loadLocalStorage() {
  const base = state.config.storage.localPath;
  /** @type {import('./state').Asset[]} */
  const restored = [];

  // Mevcut durumdan korunacaklar: subclip'ler ve henüz diske inmemiş kopyalar.
  const keepSubclips = state.localAssets.filter((a) => a.isSubclip);
  const inFlight = state.localAssets.filter((a) => !a.isSubclip && a.transferStatus === 'copying');
  // Halihazırda bilinen meta (süre/sourceId) — yeniden taramada kaybolmasın.
  const prevByRel = new Map();
  for (const a of state.localAssets) if (!a.isSubclip && a.relPath) prevByRel.set(a.relPath, a);

  // 1) Diski tara — gerçek durum kaynağı budur. Okunamayan klasör atlanır
  //    (açılış çökmez, log'a düşer).
  const exts = new Set([...state.config.storage.videoExtensions, ...state.config.storage.imageExtensions]);
  let cats = [];
  try {
    if (fs.existsSync(base)) cats = fs.readdirSync(base, { withFileTypes: true }).filter((d) => d.isDirectory());
  } catch (e) {
    pushLog('error', `Local depo okunamadı: ${base} (${e.message})`, 'mam');
  }
  for (const cat of cats) {
    if (cat.name === 'SUBCLIP') continue;
    let files = [];
    try { files = fs.readdirSync(path.join(base, cat.name), { withFileTypes: true }).filter((f) => f.isFile()); }
    catch (e) { pushLog('warn', `Local depo klasörü okunamadı: ${cat.name} (${e.message})`, 'mam'); continue; }
    for (const f of files) {
      if (!exts.has(path.extname(f.name).toLowerCase())) continue;
      const relPath = cat.name + '/' + f.name;
      restored.push({
        id: localIdFor(relPath),
        name: f.name, category: cat.name, relPath,
        sourceId: null, duration: 0, transferStatus: 'done', addedAt: Date.now()
      });
    }
  }

  // 2) Index'ten ve önceki bellek durumundan meta (süre/sourceId) geri doldur.
  //    Aramalar Map ile yapılır: 20.000 klipte doğrusal arama açılışı ve her
  //    watch folder taramasını saniyelerce bekletiyordu.
  const index = readJson('local-index.json', []);
  const indexByRel = new Map();
  for (const i of Array.isArray(index) ? index : []) {
    if (!i || !i.relPath) continue;
    const k = mamNormRel(i.relPath);
    if (!indexByRel.has(k)) indexByRel.set(k, i);   // ilk kayıt (eski davranış)
  }
  const norm = (s) => String(s || '').replace(/\.[a-zA-Z0-9]+$/, '').replace(/[_\s-]+/g, ' ').trim().toLocaleLowerCase('tr-TR');
  // Ana depo eşleme tabloları yalnızca gerekirse (sourceId'siz klip varsa) kurulur.
  /** @type {Map<string, import('./state').Asset>} */
  const mainByRel = new Map();
  /** @type {Map<string, import('./state').Asset>} */
  const mainByName = new Map();
  let mainBuilt = false;
  const mainLookup = () => {
    if (mainBuilt) return;
    mainBuilt = true;
    for (const x of state.mainAssets) {
      mainByRel.set(x.relPath, x);
      const n = norm(x.name);
      if (!mainByName.has(n)) mainByName.set(n, x);   // ilk eşleşme (eski davranış)
    }
  };
  for (const item of restored) {
    const meta = indexByRel.get(item.relPath);
    const prev = prevByRel.get(item.relPath);
    if (meta) {
      item.duration = meta.duration || item.duration;
      item.sourceId = meta.sourceId || item.sourceId;
      item.addedAt = meta.addedAt || item.addedAt;
      // NOT: meta.id BILEREK kullanilmiyor. Eski indekslerde cakisan kimlikler
      // var; kimlik daima relPath'ten yeniden turetilir (benzersiz + kararli).
    }
    if (prev) {
      if (!item.duration) item.duration = prev.duration || 0;
      if (!item.sourceId) item.sourceId = prev.sourceId || null;
      if (prev.hasThumb) item.hasThumb = true;
      // prev.id de kullanilmiyor (yukaridaki gerekce).
    }
    // 3) sourceId hâlâ yoksa ana depoda yol/isim eşleşmesiyle yeniden bağla.
    if (!item.sourceId) {
      mainLookup();
      const m = mainByRel.get(item.relPath) || mainByName.get(norm(item.name));
      if (m) {
        item.sourceId = m.id;
        if (!item.duration) item.duration = m.duration || 0;
      }
    }
  }

  // Subclip parent'larının id'leri korunmalı: subclip'i parent relPath ile yeni id'ye bağla.
  const restoredByRel = new Map(restored.map((r) => [r.relPath, r]));
  for (const sub of keepSubclips) {
    if (sub.parentRelPath) {
      const parent = restoredByRel.get(sub.parentRelPath);
      if (parent) sub.parentId = parent.id;
    }
  }

  state.localAssets = [...restored, ...inFlight.filter((f) => !restoredByRel.has(f.relPath)), ...keepSubclips];
  if (restored.length > 0) pushLog('ok', `Local storage geri yüklendi: ${restored.length} asset (local depo diskinden).`, 'mam');
  return restored.length;
}

// mam.js -> persistence döngüsel bağımlılığı olmasın diye burada da tanımlı.
function mamNormRel(relPath) {
  return String(relPath || '').replace(/\\/g, '/');
}

module.exports = { localIdFor, saveLocalIndex, loadLocalStorage, writeJson, readJson };
