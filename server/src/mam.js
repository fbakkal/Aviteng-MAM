const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const { state, id, pushLog } = require('./state');

// Not: ffmpeg/ffprobe bu modülde ÇALIŞTIRILMAZ. Thumbnail ve teknik analiz
// mamWorker.js sürecinde yapılır (mamService üzerinden); ana süreç yalnızca
// yol çözer ve önbellek dosya adını hesaplar.

// ---------- yol yardımcıları ----------
// relPath her platformda '/' ayırıcısıyla tutulur. Eski (Windows) kayıtlardaki
// '\' ayırıcıları okunurken bu biçime çevrilir.
function normRel(relPath) {
  return String(relPath || '').replace(/\\/g, '/');
}

function cacheDir(sub) {
  const dir = path.join(state.config.storage.cachePath, sub);
  fs.mkdirSync(dir, { recursive: true });
  return dir;
}

function mainFullPath(asset) {
  return path.join(state.config.storage.mainPath, asset.relPath);
}

function localFullPath(asset) {
  if (asset.isSubclip) {
    const parent = state.localAssets.find((a) => a.id === asset.parentId);
    return parent ? path.join(state.config.storage.localPath, parent.category, parent.name) : null;
  }
  return path.join(state.config.storage.localPath, asset.category, asset.name);
}

// ---------- thumbnail ----------
// Bir asset'in fiziksel kaynak dosyasını çözer (main / local / subclip).
// Local asset için önce local kopya, yoksa ana depodaki orijinal.
// source: 'main' | 'local' (çağıran bilir; bilinmiyorsa local listesinde aranır).
function resolveSourcePath(asset, source) {
  // Subclip: parent'ın fiziksel dosyası (local'de yoksa ana depo)
  if (asset.isSubclip) {
    const parent = state.localAssets.find((a) => a.id === asset.parentId);
    if (parent) {
      const lp = localFullPath(parent);
      if (lp && fs.existsSync(lp)) return lp;
      if (parent.relPath) {
        const mp = path.join(state.config.storage.mainPath, parent.relPath);
        if (fs.existsSync(mp)) return mp;
      }
    }
    if (asset.parentRelPath) {
      const mp = path.join(state.config.storage.mainPath, asset.parentRelPath);
      if (fs.existsSync(mp)) return mp;
    }
    return null;
  }
  const isLocal = source ? source === 'local' : state.localAssets.some((a) => a.id === asset.id);
  if (isLocal) {
    const lp = localFullPath(asset);
    if (lp && fs.existsSync(lp)) return lp;
  }
  if (asset.relPath) {
    const mp = path.join(state.config.storage.mainPath, asset.relPath);
    if (fs.existsSync(mp)) return mp;
  }
  return null;
}

// Thumbnail için hangi saniyeden kare alınacağı (subclip -> inSec).
function thumbSeekSec(asset) {
  if (asset.isSubclip && typeof asset.inSec === 'number') return asset.inSec;
  return state.config.mam.thumbnails.atSec || 0;
}

function isImageName(name) {
  return (state.config.storage.imageExtensions || []).includes(path.extname(name || '').toLowerCase());
}

function thumbKey(asset, fullPath) {
  let mtime = 0;
  try { mtime = fs.statSync(fullPath).mtimeMs; } catch (e) { /* dosya yoksa mtime 0: anahtar yine yola göre benzersiz */ }
  // Subclip'ler aynı parent dosyasından üretilir; inSec ile ayrıştır ki
  // her subclip kendi karesini alsın ve cache çakışmasın.
  const disc = asset.isSubclip ? `sub|${asset.id}|${asset.inSec || 0}` : (asset.relPath || asset.name || asset.id);
  return crypto.createHash('md5').update(`${disc}|${mtime}`).digest('hex');
}

function thumbFile(asset, fullPath) {
  return path.join(cacheDir('thumbs'), `${thumbKey(asset, fullPath)}.jpg`);
}

// Worker'a gönderilecek thumbnail işi; kaynak yoksa/boşsa null.
function thumbJob(asset, source) {
  const src = resolveSourcePath(asset, source);
  if (!src) return null;
  try { if (fs.statSync(src).size === 0) return null; } catch (e) { return null; }
  return {
    key: asset.id, srcPath: src, outPath: thumbFile(asset, src),
    seekSec: thumbSeekSec(asset), isImage: isImageName(asset.name)
  };
}

// ---------- metadata sidecar ----------
// MAM metadata'sı cache/mam-metadata.json içinde relPath anahtarıyla tutulur.
function metaFile() {
  return path.join(state.config.storage.cachePath, 'mam-metadata.json');
}

function loadMeta() {
  try { fs.mkdirSync(state.config.storage.cachePath, { recursive: true }); } catch (e) {
    pushLog('error', `Cache klasörü oluşturulamadı: ${state.config.storage.cachePath} (${e.message})`, 'mam', null, { err: e });
  }
  // Bozuksa sessizce boş DÖNMEZ: bozuk dosyayı saklar, .bak'tan kurtarır (safeJson).
  const raw = require('./safeJson').readJsonSafe(metaFile(), {}, 'Metadata (mam-metadata.json)');
  // Eski Windows kayıtları: 'KAT\\dosya' anahtarlarını 'KAT/dosya' biçimine taşı.
  // Aynı klibin iki biçimde kaydı varsa '/' biçimindeki (yeni) kazanır.
  const meta = {};
  let migrated = 0;
  for (const k of Object.keys(raw || {})) {
    const nk = normRel(k);
    if (nk !== k) { migrated++; if (nk in raw) continue; }
    meta[nk] = raw[k];
  }
  if (migrated > 0) {
    saveMeta(meta);
    pushLog('info', `Metadata: ${migrated} kayıt yeni yol biçimine ('/') taşındı.`, 'mam');
  }
  return meta;
}

function saveMeta(meta) {
  try {
    fs.mkdirSync(state.config.storage.cachePath, { recursive: true });
    require('./safeJson').writeJsonAtomic(metaFile(), meta);
  } catch (e) {
    pushLog('error', `MAM metadata kaydedilemedi: ${e.message}`);
  }
}

// Zengin MAM metadata şeması — EBU Core esinli (kendi uyarlamamız).
// Bir içeriğin editöryel ve teknik tanımı; scheduling, kural motoru ve
// rights takibi bu alanları kullanır. Tüm alanlar opsiyoneldir.
function emptyMeta() {
  return {
    // Editöryel
    title: '',            // insan-okur başlık (dosya adından bağımsız)
    description: '',
    genre: '',            // tür: haber, dizi, belgesel, müzik, spor, reklam...
    editorialFormat: '',  // editöryel format: program, promo, jenerik, bumper, filler, trailer
    atmosphere: '',       // atmosfer/mood: sakin, enerjik, dramatik, neşeli...
    tempo: '',            // tempo: yavaş, orta, hızlı
    tags: [],
    rating: 0,
    // İlişkiler
    series: '',           // dizi/program adı
    episode: '',          // bölüm no/adı
    // Rights / telif (rights takibi modülü kullanır)
    rights: {
      owner: '',          // hak sahibi
      validFrom: '',      // yayın hakkı başlangıç (ISO tarih)
      validUntil: '',     // yayın hakkı bitiş (ISO tarih)
      maxPlays: 0,        // izinli oynatma sayısı (0 = sınırsız)
      playCount: 0        // yayınlanma sayısı (as-run ile artar)
    }
  };
}

// Dışarıdan (REST ve WebSocket) yazılabilen alanlar. Başka anahtar kabul edilmez.
const META_FIELDS = ['title', 'description', 'genre', 'editorialFormat', 'atmosphere', 'tempo',
  'tags', 'rating', 'series', 'episode', 'rights'];
const RIGHTS_FIELDS = ['owner', 'validFrom', 'validUntil', 'maxPlays', 'playCount'];

// Gelen yamayı süzer ve tipleri doğrular. Hata varsa { error } döner.
function cleanMetaPatch(input) {
  const src = input && typeof input === 'object' ? input : {};
  const patch = {};
  for (const k of META_FIELDS) {
    if (!(k in src)) continue;
    const v = src[k];
    if (k === 'tags') {
      if (!Array.isArray(v)) return { error: 'tags dizi olmalı.' };
      patch.tags = v.map((t) => String(t).trim()).filter(Boolean).slice(0, 100);
    } else if (k === 'rating') {
      patch.rating = Math.min(5, Math.max(0, Math.round(Number(v) || 0)));
    } else if (k === 'rights') {
      if (!v || typeof v !== 'object' || Array.isArray(v)) return { error: 'rights nesne olmalı.' };
      const r = {};
      for (const rk of RIGHTS_FIELDS) {
        if (!(rk in v)) continue;
        r[rk] = (rk === 'maxPlays' || rk === 'playCount') ? Math.max(0, Math.floor(Number(v[rk]) || 0)) : String(v[rk] == null ? '' : v[rk]);
      }
      patch.rights = r;
    } else {
      patch[k] = String(v == null ? '' : v);
    }
  }
  return { patch };
}

// Bu relPath katalogdaki bir klibe mi ait? (olmayan yola metadata açılmasın)
function knownRelPath(relPath) {
  return state.mainAssets.some((a) => a.relPath === relPath) ||
    state.localAssets.some((a) => !a.isSubclip && a.relPath === relPath);
}

function setMeta(relPath, input) {
  const r = cleanMetaPatch(input);
  if (r.error || !r.patch) throw new Error(r.error || 'Geçersiz metadata.');
  const patch = r.patch;
  const current = state.mamMeta[relPath] || emptyMeta();
  // rights alt-nesnesini sığ birleştir (patch kısmi gelebilir)
  const merged = { ...current, ...patch };
  if (patch.rights) merged.rights = { ...(current.rights || {}), ...patch.rights };
  state.mamMeta[relPath] = merged;
  saveMeta(state.mamMeta);
  return merged;
}

// Bir asset'in tam metadata'sını döndürür (şema + kayıtlı değerler).
function getMeta(relPath) {
  return { ...emptyMeta(), ...(state.mamMeta[relPath] || {}),
    rights: { ...emptyMeta().rights, ...((state.mamMeta[relPath] || {}).rights || {}) } };
}

// ---------- subclip ----------
function subclipFile() {
  return path.join(state.config.storage.cachePath, 'subclips.json');
}

function loadSubclips() {
  const list = require('./safeJson').readJsonSafe(subclipFile(), [], 'Subclip listesi (subclips.json)');
  if (!Array.isArray(list)) return [];
  for (const s of list) if (s.parentRelPath) s.parentRelPath = normRel(s.parentRelPath);
  return list;
}

function saveSubclips() {
  try {
    fs.mkdirSync(state.config.storage.cachePath, { recursive: true });
    const list = state.localAssets.filter((a) => a.isSubclip).map((a) => ({
      id: a.id, name: a.name, parentId: a.parentId, parentRelPath: a.parentRelPath,
      inSec: a.inSec, outSec: a.outSec, category: a.category, createdAt: a.createdAt
    }));
    require('./safeJson').writeJsonAtomic(subclipFile(), list);
  } catch (e) {
    pushLog('error', `Subclip listesi kaydedilemedi: ${e.message}`);
  }
}

// Subclip sanaldır: fiziksel dosya üretmez, parent dosyaya in/out ile bakar.
// Böylece anında oluşur ve disk tüketmez; playout motoru -ss/-t uygular.
function createSubclip({ parentId, inSec, outSec, name }) {
  const parent = state.localAssets.find((a) => a.id === parentId && !a.isSubclip);
  if (!parent) return { ok: false, message: 'Ana klip local depoda bulunamadı.' };

  const min = state.config.mam.subclipMinSec || 1;
  if (!(outSec > inSec) || outSec - inSec < min) {
    return { ok: false, message: `Mark out, mark in'den en az ${min} sn sonra olmalı.` };
  }

  const base = name && name.trim()
    ? name.trim()
    : `${parent.name.replace(/\.[a-zA-Z0-9]+$/, '')}_SUB${String(state.localAssets.filter((a) => a.isSubclip && a.parentId === parentId).length + 1).padStart(2, '0')}`;

  /** @type {import('./state').Asset} */
  const sub = {
    id: id(),
    isSubclip: true,
    parentId: parent.id,
    parentRelPath: parent.relPath,
    name: base,
    category: 'SUBCLIP',
    inSec: Math.round(inSec * 100) / 100,
    outSec: Math.round(outSec * 100) / 100,
    duration: Math.round((outSec - inSec) * 100) / 100,
    relPath: parent.relPath,
    transferStatus: 'done',
    createdAt: Date.now()
  };
  state.localAssets.push(sub);
  saveSubclips();
  pushLog('ok', `Subclip oluşturuldu: ${sub.name} (${sub.duration}s, ${parent.name})`);
  return { ok: true, subclip: sub };
}

function deleteSubclip(subId) {
  const idx = state.localAssets.findIndex((a) => a.id === subId && a.isSubclip);
  if (idx < 0) return false;
  state.localAssets.splice(idx, 1);
  saveSubclips();
  return true;
}

// Sunucu açılışında kalıcı subclip'leri local asset listesine geri yükler.
function restoreSubclips() {
  const list = loadSubclips();
  let restored = 0;
  for (const s of list) {
    // Zaten yüklüyse tekrar ekleme (bu fonksiyon her transferden sonra çağrılır)
    if (state.localAssets.some((a) => a.id === s.id)) continue;
    const parent = state.localAssets.find((a) => a.relPath === s.parentRelPath && !a.isSubclip);
    if (!parent) continue;
    state.localAssets.push({
      ...s, isSubclip: true, parentId: parent.id, duration: s.outSec - s.inSec,
      relPath: parent.relPath, transferStatus: 'done'
    });
    restored++;
  }
  if (restored > 0) pushLog('ok', `${restored} subclip geri yüklendi.`);
}

// Local storage'dan bir asset'i (ve türetilmiş subclip'lerini) siler.
// Fiziksel dosyayı diskten kaldırır. Ana depo (main) DOKUNULMAZ.
function deleteLocalAsset(assetId) {
  const asset = state.localAssets.find((a) => a.id === assetId && !a.isSubclip);
  if (!asset) return { ok: false, message: 'Asset bulunamadı.' };

  const full = localFullPath(asset);
  try {
    if (full && fs.existsSync(full)) fs.unlinkSync(full);
  } catch (e) {
    return { ok: false, message: `Dosya silinemedi: ${e.message}` };
  }

  // Bu asset'e bağlı subclip'leri de kaldır
  const subIds = state.localAssets.filter((a) => a.isSubclip && a.parentId === assetId).map((a) => a.id);
  state.localAssets = state.localAssets.filter((a) => a.id !== assetId && !subIds.includes(a.id));
  saveSubclips();
  return { ok: true, name: asset.name };
}

module.exports = {
  normRel, thumbJob, mainFullPath, localFullPath, resolveSourcePath,
  loadMeta, saveMeta, setMeta, getMeta, emptyMeta, cleanMetaPatch, knownRelPath, META_FIELDS,
  createSubclip, deleteSubclip, restoreSubclips, saveSubclips, deleteLocalAsset
};
