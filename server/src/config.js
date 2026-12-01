const fs = require('fs');
const path = require('path');

// config.json yolu: ortam değişkeni CONFIG_PATH ile değiştirilebilir
// (servis kurulumlarında config'i uygulama klasörünün dışında tutmak için).
const CONFIG_PATH = path.resolve(process.env.CONFIG_PATH || './config.json');

// ---------------------------------------------------------------------------
// PLAYOUT MAM — tek başına çalışan medya varlık yönetimi servisi.
// Tüm ayarların tek kaynağı. Kullanıcı düzenlemeleri deepMerge ile korunur;
// yeni sürümde eklenen anahtarlar varsayılandan gelir.
// ---------------------------------------------------------------------------
const DEFAULT_CONFIG = {
  // host '0.0.0.0' -> ağdaki diğer makinelerden erişilebilir (VM için gerekli).
  // Yalnızca bu makineden erişim için '127.0.0.1' yapın.
  server: { port: 4100, host: '0.0.0.0', name: 'MAM-1' },

  // ffmpeg/ffprobe: PATH'te ise sadece adı yeterli; değilse tam yol yazın.
  paths: { ffmpeg: 'ffmpeg', ffprobe: 'ffprobe' },

  storage: {
    // Ana depo (arşiv): alt klasörler kategori olarak okunur. Ağ paylaşımı olabilir
    // (Windows: \\\\nas\\arsiv  |  Linux: /mnt/arsiv). Salt-okunur erişim yeterli.
    mainPath: './storage/main',
    // Local depo: yayına hazırlanan kopyalar (hızlı disk önerilir).
    localPath: './storage/local',
    // Cache: thumbnail, indeks, metadata, süre önbelleği.
    cachePath: './cache',
    videoExtensions: ['.mp4', '.mov', '.mkv', '.ts', '.mxf'],
    imageExtensions: ['.png', '.jpg', '.jpeg'],
    allowDelete: true
  },

  mam: {
    // Watch folder: klasör olaylarını dinler; yeni dosya düşünce depo kendini tazeler.
    // NOT: Bazı ağ paylaşımlarında (SMB/NFS) olay gelmeyebilir; o zaman
    // rescanIntervalMin ile periyodik tarama açın.
    watchFolder: true,
    rescanIntervalMin: 0,           // 0 = kapalı; örn. 15 -> 15 dakikada bir ana depo taranır
    thumbnails: { enabled: true, atSec: 3, width: 320, quality: 4 },
    subclipMinSec: 1
  },

  // Makineden makineye erişim (ör. playout sunucusu MAM'ı sorgular).
  // İstekte 'X-API-Key: <key>' başlığı gönderilir. Ayarlar > API Anahtarları'ndan üretilir.
  api: { keys: [] },               // [{ id, name, key, createdAt }]

  auth: {
    sessionHours: 12,
    // mam        : katalogu görme, metadata düzenleme, local'e aktarma, subclip
    // mam_delete : local depodan fiziksel silme
    // settings   : ayarlar, kullanıcılar, API anahtarları (admin her zaman sahip)
    permissionKeys: ['mam', 'mam_delete', 'settings'],
    users: [
      { id: 'u-admin', username: 'admin', role: 'admin', salt: 'CHANGE_ME', hash: '',
        permissions: ['mam', 'mam_delete', 'settings'] },
      { id: 'u-op', username: 'operator', role: 'operator', salt: 'CHANGE_ME', hash: '',
        permissions: ['mam'] }
    ]
  },

  // level: debug | info | warn | error — Ayarlar > Genel'den yeniden başlatmadan değişir.
  // keepDays: bu günden eski log dosyaları silinir.
  logging: { toFile: true, dir: './logs', level: 'info', keepInMemory: 500, keepDays: 30 }
};

function deepMerge(base, override) {
  if (Array.isArray(base)) return Array.isArray(override) ? override : base;
  if (typeof base !== 'object' || base === null) return override === undefined ? base : override;
  const out = { ...base };
  for (const key of Object.keys(override || {})) {
    out[key] = key in base ? deepMerge(base[key], override[key]) : override[key];
  }
  return out;
}

function load() {
  if (!fs.existsSync(CONFIG_PATH)) {
    fs.mkdirSync(path.dirname(CONFIG_PATH), { recursive: true });
    fs.writeFileSync(CONFIG_PATH, JSON.stringify(DEFAULT_CONFIG, null, 2), 'utf8');
    return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  }
  try {
    const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8'));
    return deepMerge(DEFAULT_CONFIG, raw);
  } catch (e) {
    console.error(`config.json okunamadı (${e.message}), varsayılanlar kullanılıyor.`);
    return JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  }
}

// Atomik yazım: önce geçici dosya, sonra yeniden adlandırma. Elektrik kesintisinde
// yarım yazılmış (bozuk) config.json oluşmasını önler.
// config.json parola özetleri ve API anahtarları içerir: yalnızca servis hesabı
// okuyabilsin (0600). Windows'ta izin bitleri yok sayılır; orada klasör ACL'i geçerlidir.
function save(cfg) {
  const tmp = CONFIG_PATH + '.tmp';
  try { fs.unlinkSync(tmp); } catch (e) { /* yoksa sorun değil */ }
  fs.writeFileSync(tmp, JSON.stringify(cfg, null, 2), { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, CONFIG_PATH);
  try { fs.chmodSync(CONFIG_PATH, 0o600); } catch (e) { /* Windows'ta izin bitleri yok; klasör ACL'i geçerli */ }
}

module.exports = { load, save, DEFAULT_CONFIG, CONFIG_PATH, deepMerge };
