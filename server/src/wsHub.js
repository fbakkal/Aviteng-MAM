// MAM WebSocket merkezi — arayüzün tüm komutlarının girdiği tek kapı.
//
// Güvenlik (ağa açık VM için):
//  - Bağlantı yalnızca geçerli oturumla kabul edilir (HttpOnly çerez ya da
//    ?token=). Oturumsuz bağlantı 4401 koduyla kapatılır.
//  - Her komut, gerektirdiği yetkiye göre kontrol edilir (mam / mam_delete /
//    settings). Yetkisiz komut uygulanmaz, kullanıcıya bildirim gider.
//  - Kullanıcı listesi ve ayar ayrıntıları yalnızca 'settings' yetkisi olanlara
//    gönderilir; API anahtarları her zaman maskelenir.

const crypto = require('crypto');
const path = require('path');
const { WebSocketServer } = require('ws');
const { state, id, pushLog } = require('./state');
const configModule = require('./config');
const { ensureLocalAsset } = require('./assetResolver');
const mam = require('./mam');
const mamService = require('./mamService');
const auth = require('./auth');
const persistence = require('./persistence');
const logger = require('./logger');
const { queueInfo } = require('./mediaTransfer');

// Komut -> gereken yetki
const REQUIRED = {
  RESCAN_MAIN: 'mam', RESCAN_LOCAL: 'mam', RESTART_MAM: 'mam',
  SEND_TO_LOCAL: 'mam', MAM_GENERATE_THUMBS: 'mam', MAM_SET_META: 'mam',
  MAM_CREATE_SUBCLIP: 'mam', MAM_DELETE_SUBCLIP: 'mam',
  DELETE_LOCAL_ASSET: 'mam_delete',
  SAVE_SETTINGS: 'settings', CREATE_USER: 'settings', UPDATE_USER: 'settings',
  DELETE_USER: 'settings', CREATE_API_KEY: 'settings', DELETE_API_KEY: 'settings'
};

// Log'a düşen insan-okur eylem açıklamaları
const DESCRIBE = {
  RESCAN_MAIN: () => 'Ana depo yeniden tarandı',
  RESCAN_LOCAL: () => 'Local depo yeniden tarandı',
  RESTART_MAM: () => 'MAM servisi yeniden başlatıldı',
  SEND_TO_LOCAL: (m) => `Local depoya aktarım başlatıldı (${(m.ids || []).length} klip)`,
  MAM_GENERATE_THUMBS: () => 'Eksik thumbnail üretimi başlatıldı',
  MAM_SET_META: (m) => `Metadata güncellendi: ${m.relPath || ''}`,
  MAM_CREATE_SUBCLIP: (m) => `Subclip oluşturuldu: ${m.name || ''}`,
  MAM_DELETE_SUBCLIP: () => 'Subclip silindi',
  DELETE_LOCAL_ASSET: () => 'Local depodan klip silindi',
  SAVE_SETTINGS: () => 'Ayarlar kaydedildi',
  CREATE_USER: (m) => `Kullanıcı oluşturuldu: ${(m.user || {}).username || ''}`,
  UPDATE_USER: (m) => `Kullanıcı güncellendi: ${(m.user || {}).username || ''}`,
  DELETE_USER: () => 'Kullanıcı silindi',
  CREATE_API_KEY: (m) => `API anahtarı oluşturuldu: ${m.name || ''}`,
  DELETE_API_KEY: () => 'API anahtarı silindi'
};

function hasPerm(session, perm) {
  if (!session) return false;
  if (session.role === 'admin') return true;
  return (session.permissions || []).includes(perm);
}

function parseCookies(header) {
  const out = {};
  String(header || '').split(';').forEach((p) => {
    const i = p.indexOf('=');
    if (i > 0) out[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim());
  });
  return out;
}

function maskKey(k) {
  return k ? '••••••••' + String(k).slice(-4) : '';
}

// Arayüze giden config: parola özetleri ve API anahtarlarının kendisi asla gitmez.
// 'settings' yetkisi yoksa kullanıcı listesi de gönderilmez.
function sanitizedConfig(canSettings) {
  const c = JSON.parse(JSON.stringify(state.config));
  if (c.auth && Array.isArray(c.auth.users)) {
    c.auth.users = canSettings
      ? c.auth.users.map((u) => ({ id: u.id, username: u.username, role: u.role, permissions: u.permissions }))
      : [];
  }
  if (c.api && Array.isArray(c.api.keys)) {
    c.api.keys = canSettings
      ? c.api.keys.map((k) => ({ id: k.id, name: k.name, createdAt: k.createdAt, masked: maskKey(k.key) }))
      : [];
  }
  return c;
}

let _runtime = { tools: {}, storage: {} };
function setRuntimeInfo(info) { _runtime = { ..._runtime, ...info }; }

// Arayüze giden durum iki parçadır:
//  - katalog (mainAssets/localAssets/mamMeta): büyük (20.000 klipte ~2.6 MB)
//  - durum   (config, worker/aktarım ilerlemesi, depo/araç kontrolleri): küçük
// Katalog yalnızca DEĞİŞTİĞİNDE gönderilir; aksi halde sadece durum gider.
// (Thumbnail üretimi sırasında saniyede birkaç kez yayın olur; her seferinde
// tüm katalogu her istemciye göndermek büyük arşivde ağı ve tarayıcıyı boğar.)
function statusPart(canSettings) {
  return {
    config: sanitizedConfig(canSettings),
    mamStatus: { ...mamService.status(), transfer: queueInfo() },
    runtime: _runtime,
    serverNowMs: Date.now()
  };
}

function catalogJson() {
  return JSON.stringify({ mainAssets: state.mainAssets, localAssets: state.localAssets, mamMeta: state.mamMeta });
}

// İki JSON nesnesini tek nesnede birleştirir (büyük katalogu ikinci kez serileştirmeden).
function mergeJson(a, b) {
  return a.slice(0, -1) + ',' + b.slice(1);
}

function fullStateMessage(canSettings, catalog) {
  return '{"type":"STATE","state":' + mergeJson(JSON.stringify(statusPart(canSettings)), catalog || catalogJson()) + '}';
}

function attach(server) {
  const wss = new WebSocketServer({ noServer: true });
  const clients = new Set();
  // Bağlantı başına bilgi: oturum belirteci ve istemcinin aldığı son katalog sürümü.
  /** @type {WeakMap<object, {token: string, cv: number}>} */
  const conn = new WeakMap();
  const tokenOf = (/** @type {object} */ ws) => (conn.get(ws) || { token: '' }).token;

  // Yükseltme (upgrade) aşamasında oturumu doğrula: oturumsuz bağlantı reddedilir.
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname !== '/ws') { socket.destroy(); return; }
    const token = url.searchParams.get('token') || parseCookies(req.headers.cookie).mam_session || '';
    if (!auth.verify(token)) {
      socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    wss.handleUpgrade(req, socket, head, (ws) => {
      conn.set(ws, { token, cv: -1 });
      wss.emit('connection', ws, req);
    });
  });

  // Debounce'lu yayın: tarama/transfer sırasında saniyede onlarca güncelleme
  // olabilir; arayüze en fazla ~4 kez/sn gönderilir.
  // Katalog sürümü: katalog her değiştiğinde artar. Her istemcinin aldığı son
  // sürüm ayrı tutulur; geride kalan istemci (ör. yavaş bağlantıda bir yayını
  // atlamış olan) bir sonraki yayında tam katalogu alır.
  let bcTimer = null;
  let lastCatalog = '';
  let catalogVersion = 0;
  function broadcast() {
    if (bcTimer) return;
    bcTimer = setTimeout(() => {
      bcTimer = null;
      const catalog = catalogJson();
      if (catalog !== lastCatalog) { lastCatalog = catalog; catalogVersion++; }
      const cache = {};
      const msg = (settings, full) => {
        const k = (settings ? 'S' : 'L') + (full ? 'F' : 's');
        if (!cache[k]) {
          cache[k] = full
            ? fullStateMessage(settings, catalog)
            : JSON.stringify({ type: 'STATUS', status: statusPart(settings) });
        }
        return cache[k];
      };
      for (const ws of clients) {
        if (ws.readyState !== ws.OPEN) continue;
        const s = auth.verify(tokenOf(ws));
        if (!s) { try { ws.close(4401, 'Oturum süresi doldu'); } catch (e) { /* bağlantı zaten kapalı */ } continue; }
        // Tamponu dolmuş (yavaş bağlantı) istemciye yığma; sürüm takibi sayesinde
        // bir sonraki yayında eksik katalogu alır.
        if (ws.bufferedAmount > 8 * 1024 * 1024) continue;
        const meta = conn.get(ws);
        const needFull = !meta || meta.cv !== catalogVersion;
        ws.send(msg(hasPerm(s, 'settings'), needFull));
        if (needFull && meta) meta.cv = catalogVersion;
      }
    }, 250);
  }

  function notice(ws, level, message) {
    try { ws.send(JSON.stringify({ type: 'NOTICE', level, message })); } catch (e) { /* istemci bağlantıyı kapatmış */ }
  }

  wss.on('connection', (ws) => {
    clients.add(ws);
    const s0 = auth.verify(tokenOf(ws));
    ws.send(fullStateMessage(hasPerm(s0, 'settings')));
    // Az önce güncel katalog gönderildi. Henüz yayınlanmamış bir değişiklik varsa
    // sonraki yayında sürüm artacağı için bu istemci de onu alır.
    const m0 = conn.get(ws);
    if (m0) m0.cv = catalogVersion;
    ws.on('close', () => clients.delete(ws));

    ws.on('message', async (raw) => {
      let msg;
      try { msg = JSON.parse(String(raw)); } catch (e) { logger.debug(`Geçersiz WebSocket mesajı yok sayıldı (${e.message})`, 'ws'); return; }

      const session = auth.verify(msg.token || tokenOf(ws));
      if (!session) { try { ws.close(4401, 'Oturum süresi doldu'); } catch (e) { /* bağlantı zaten kapalı */ } return; }

      const need = REQUIRED[msg.type];
      if (!need) return; // bilinmeyen komut
      if (!hasPerm(session, need)) {
        logger.warn(`Yetkisiz işlem denemesi: ${msg.type}`, 'auth', session.username);
        notice(ws, 'error', 'Bu işlem için yetkiniz yok.');
        return;
      }

      // Her komut kendi işlem kimliğiyle çalışır; içinden yazılan tüm loglar
      // (worker işleri dahil) bu kimliği ve kullanıcıyı taşır.
      const reqId = logger.newId();
      await logger.runWith({ reqId, user: session.username }, async () => {
        const t0 = Date.now();
        try {
          const d = DESCRIBE[msg.type];
          if (d) logger.info(d(msg), 'mam', null, { cmd: msg.type });
          else logger.debug(`Komut: ${msg.type}`, 'ws', null, { cmd: msg.type });
          await handle(msg, ws);
        } catch (e) {
          logger.error(`İşlem hatası (${msg.type}): ${e.message}`, 'ws', null, { cmd: msg.type, err: e, durMs: Date.now() - t0 });
          notice(ws, 'error', `İşlem başarısız: ${e.message} (hata kodu: ${reqId})`);
        }
      });
      broadcast();
    });
  });

  async function handle(msg, ws) {
    switch (msg.type) {
      case 'RESCAN_MAIN': mamService.rescanMain(broadcast); break;
      case 'RESCAN_LOCAL': mamService.rescanLocal(broadcast); break;
      case 'RESTART_MAM': mamService.restart(broadcast); break;

      case 'SEND_TO_LOCAL': {
        const ids = Array.isArray(msg.ids) ? msg.ids : [];
        const toSend = state.mainAssets.filter((a) => ids.includes(a.id));
        for (const asset of toSend) ensureLocalAsset(asset, broadcast);
        notice(ws, 'info', `${toSend.length} klip local depoya aktarım kuyruğuna alındı.`);
        break;
      }

      // Thumbnail/süre üretimi AYRI worker sürecinde (ana süreç bloklanmaz).
      case 'MAM_GENERATE_THUMBS': mamService.enrich(broadcast); break;

      case 'MAM_SET_META': {
        const rel = mam.normRel(msg.relPath);
        if (!rel) throw new Error('relPath eksik');
        if (!mam.knownRelPath(rel)) { notice(ws, 'error', 'Metadata kaydedilemedi: klip katalogda yok.'); break; }
        mam.setMeta(rel, msg.patch || {});   // alan beyaz listesi setMeta içinde
        break;
      }

      case 'MAM_CREATE_SUBCLIP': {
        const res = mam.createSubclip({
          parentId: msg.parentId, inSec: Number(msg.inSec), outSec: Number(msg.outSec), name: msg.name
        });
        if (!res.ok) notice(ws, 'error', `Subclip oluşturulamadı: ${res.message}`);
        break;
      }
      case 'MAM_DELETE_SUBCLIP':
        if (!mam.deleteSubclip(msg.id)) notice(ws, 'error', 'Subclip bulunamadı.');
        break;

      case 'DELETE_LOCAL_ASSET': {
        if (!state.config.storage.allowDelete) { notice(ws, 'error', 'Local silme Ayarlar\'dan kapatılmış.'); break; }
        const r = mam.deleteLocalAsset(msg.id);
        if (r.ok) { persistence.saveLocalIndex(); pushLog('info', `Local asset silindi: ${r.name}`, 'mam'); }
        else notice(ws, 'error', `Silinemedi: ${r.message}`);
        break;
      }

      // --- Ayarlar: yalnızca izin verilen alanlar değişir (port/host config.json'dan) ---
      case 'SAVE_SETTINGS': {
        const p = msg.patch || {};
        const c = state.config;
        if (p.storage) {
          for (const k of ['mainPath', 'localPath', 'cachePath']) {
            if (typeof p.storage[k] === 'string' && p.storage[k].trim()) c.storage[k] = path.resolve(p.storage[k].trim());
          }
          if (typeof p.storage.allowDelete === 'boolean') c.storage.allowDelete = p.storage.allowDelete;
          if (Array.isArray(p.storage.videoExtensions)) c.storage.videoExtensions = p.storage.videoExtensions.map(normExt).filter(Boolean);
          if (Array.isArray(p.storage.imageExtensions)) c.storage.imageExtensions = p.storage.imageExtensions.map(normExt).filter(Boolean);
        }
        if (p.paths) {
          if (typeof p.paths.ffmpeg === 'string' && p.paths.ffmpeg.trim()) c.paths.ffmpeg = p.paths.ffmpeg.trim();
          if (typeof p.paths.ffprobe === 'string' && p.paths.ffprobe.trim()) c.paths.ffprobe = p.paths.ffprobe.trim();
        }
        if (p.mam) {
          if (typeof p.mam.watchFolder === 'boolean') c.mam.watchFolder = p.mam.watchFolder;
          if (Number.isFinite(Number(p.mam.rescanIntervalMin))) c.mam.rescanIntervalMin = Math.max(0, Number(p.mam.rescanIntervalMin));
          if (p.mam.thumbnails) {
            const t = p.mam.thumbnails;
            if (typeof t.enabled === 'boolean') c.mam.thumbnails.enabled = t.enabled;
            if (Number.isFinite(Number(t.atSec))) c.mam.thumbnails.atSec = Math.max(0, Number(t.atSec));
            if (Number.isFinite(Number(t.width))) c.mam.thumbnails.width = Math.min(1920, Math.max(64, Number(t.width)));
          }
        }
        if (p.server && typeof p.server.name === 'string') c.server.name = p.server.name.slice(0, 60);
        if (p.auth && Number.isFinite(Number(p.auth.sessionHours))) c.auth.sessionHours = Math.min(720, Math.max(1, Number(p.auth.sessionHours)));
        if (p.logging) {
          if (Object.prototype.hasOwnProperty.call(logger.LEVELS, p.logging.level)) c.logging.level = p.logging.level;
          if (Number.isFinite(Number(p.logging.keepDays))) c.logging.keepDays = Math.min(3650, Math.max(1, Math.floor(Number(p.logging.keepDays))));
          logger.configure(c.logging);   // yeniden başlatmadan geçerli
        }
        configModule.save(c);
        if (settingsSavedHook) settingsSavedHook();
        mamService.restart(broadcast);   // yeni yollarla katalog yeniden kurulur
        notice(ws, 'info', 'Ayarlar kaydedildi; MAM servisi yeni ayarlarla yeniden başlatıldı.');
        break;
      }

      case 'CREATE_USER':
      case 'UPDATE_USER': {
        const r = auth.upsertUser(msg.user || {});
        if (!r.ok || !r.user) notice(ws, 'error', r.message || 'Kullanıcı kaydedilemedi.');
        else notice(ws, 'info', `Kullanıcı kaydedildi: ${r.user.username}`);
        break;
      }
      case 'DELETE_USER': {
        const r = auth.deleteUser(msg.id);
        if (!r.ok) notice(ws, 'error', r.message);
        break;
      }

      // API anahtarı: tam değer YALNIZCA bir kez, oluşturan istemciye gönderilir.
      case 'CREATE_API_KEY': {
        const key = crypto.randomBytes(24).toString('hex');
        const rec = { id: id(), name: String(msg.name || 'Entegrasyon').slice(0, 60), key, createdAt: new Date().toISOString() };
        state.config.api.keys.push(rec);
        configModule.save(state.config);
        try { ws.send(JSON.stringify({ type: 'API_KEY_CREATED', name: rec.name, key })); } catch (e) {
          logger.warn(`API anahtarı oluşturuldu ama istemciye gönderilemedi (bağlantı koptu): ${rec.name}`, 'auth');
        }
        break;
      }
      case 'DELETE_API_KEY':
        state.config.api.keys = state.config.api.keys.filter((k) => k.id !== msg.id);
        configModule.save(state.config);
        break;

      default: break;
    }
  }

  function normExt(e) {
    const s = String(e || '').trim().toLowerCase();
    if (!s) return '';
    return s.startsWith('.') ? s : '.' + s;
  }

  return { broadcast, clientCount: () => clients.size };
}

// Ayarlar kaydedilince çağrılacak fonksiyon (server.js bağlar: klasörler, kontroller, zamanlayıcı).
/** @type {(() => void) | null} */
let settingsSavedHook = null;
/** @param {() => void} fn */
function onSettingsSaved(fn) { settingsSavedHook = fn; }

module.exports = { attach, setRuntimeInfo, parseCookies, hasPerm, maskKey, sanitizedConfig, onSettingsSaved };
