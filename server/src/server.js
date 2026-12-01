// PLAYOUT MAM — tek başına çalışan medya varlık yönetimi (MAM) servisi.
//
// Playout otomasyonundan ayrılmış bağımsız sürüm: ana depo tarama, local depoya
// güvenli aktarım, thumbnail/süre çözümleme (ayrı worker sürecinde), zengin
// metadata, subclip, watch folder, kullanıcı/yetki, log ve REST API.
// Video çıkışı / SDI / playlist içermez.

const path = require('path');
const fs = require('fs');
const http = require('http');
const os = require('os');
const zlib = require('zlib');
const { spawn } = require('child_process');
const express = require('express');

const configModule = require('./config');
const { state, pushLog } = require('./state');
const mam = require('./mam');
const mamService = require('./mamService');
const { ensureLocalAsset } = require('./assetResolver');
const auth = require('./auth');
const logger = require('./logger');
const wsHub = require('./wsHub');

const VERSION = require('../package.json').version;

// ------------------------------------------------------------------ config
state.config = configModule.load();
for (const k of ['mainPath', 'localPath', 'cachePath']) {
  state.config.storage[k] = path.resolve(state.config.storage[k]);
}
for (const d of [state.config.storage.cachePath, state.config.storage.localPath]) {
  try { fs.mkdirSync(d, { recursive: true }); } catch (e) { console.error(`Klasör oluşturulamadı: ${d} -> ${e.message}`); }
}
logger.configure(state.config.logging);
auth.ensureDefaults();

console.log(`Playout MAM v${VERSION} başlatılıyor...`);
const _t0 = Date.now();
mamService.loadCatalog();   // hızlı: yalnızca dosya listesi + kalıcı durum (ffprobe yok)
console.log(`Katalog yüklendi: ${state.mainAssets.length} ana, ${state.localAssets.length} local (${Date.now() - _t0} ms)`);

// ------------------------------------------------------------------ app
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 'loopback');
app.use(express.json({ limit: '1mb' }));

// İşlem kimliği + erişim logu. express.json'dan SONRA: gövde okunurken bağlam
// kaybolmasın diye kimlik, gövde ayrıştırıldıktan sonra açılır.
const REQ_ID_RE = /^[A-Za-z0-9_-]{4,32}$/;
const httpLog = logger.child('http');
app.use((req, res, next) => {
  const incoming = String(req.headers['x-request-id'] || '');
  const reqId = REQ_ID_RE.test(incoming) ? incoming : logger.newId();
  res.setHeader('X-Request-Id', reqId);
  const t0 = process.hrtime.bigint();
  res.on('finish', () => {
    const durMs = Number((process.hrtime.bigint() - t0) / 1000000n);
    const fields = { method: req.method, path: req.path, status: res.statusCode, durMs, ip: req.ip };
    logger.runWith({ reqId }, () => {
      if (res.statusCode >= 500) httpLog.error(`${req.method} ${req.path} -> ${res.statusCode}`, fields);
      else httpLog.debug(`${req.method} ${req.path} -> ${res.statusCode}`, fields);
    });
  });
  logger.runWith({ reqId, user: null }, () => next());
});

// Sunucu hatası yanıtı: kullanıcı/entegratör hata kodunu görür, logda aranır.
function serverError(res, err, what) {
  const reqId = logger.context().reqId || logger.newId();
  logger.error(`${what}: ${err && err.message ? err.message : err}`, 'http', null, { err });
  if (res.headersSent) { res.destroy(); return; }
  res.status(500).json({ ok: false, message: `${what} (hata kodu: ${reqId})`, errorId: reqId });
}

const WEB_DIST = path.resolve(__dirname, '../../web/dist');
if (fs.existsSync(WEB_DIST)) app.use(express.static(WEB_DIST, { index: 'index.html' }));

const server = http.createServer(app);
const hub = wsHub.attach(server);

// ------------------------------------------------------------------ kimlik
const COOKIE = 'mam_session';

function setSessionCookie(res, token) {
  const maxAge = (state.config.auth.sessionHours || 12) * 3600;
  res.setHeader('Set-Cookie', `${COOKIE}=${encodeURIComponent(token)}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${maxAge}`);
}
function clearSessionCookie(res) {
  res.setHeader('Set-Cookie', `${COOKIE}=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0`);
}

// İstekteki kimlik: Bearer token, oturum çerezi ya da X-API-Key.
// Dönen: { kind:'user', session, token } | { kind:'api', name } | null
function identify(req) {
  const bearer = (req.headers.authorization || '').replace(/^Bearer\s+/i, '');
  const cookie = wsHub.parseCookies(req.headers.cookie)[COOKIE] || '';
  for (const t of [bearer, cookie]) {
    const s = t && auth.verify(t);
    if (s) return { kind: 'user', session: s, token: t };
  }
  const apiKey = req.headers['x-api-key'];
  if (apiKey) {
    const rec = (state.config.api.keys || []).find((k) => safeEq(k.key, apiKey));
    if (rec) return { kind: 'api', name: rec.name };
  }
  return null;
}

function safeEq(a, b) {
  const x = Buffer.from(String(a || '')); const y = Buffer.from(String(b || ''));
  return x.length === y.length && x.length > 0 && require('crypto').timingSafeEqual(x, y);
}

// API anahtarı 'mam' yetkisine sahiptir (okuma, metadata, aktarım);
// silme ve ayarlar yalnızca kullanıcı oturumuyla yapılır.
function requirePerm(perm) {
  return (req, res, next) => {
    const who = identify(req);
    if (!who) return res.status(401).json({ ok: false, message: 'Giriş gerekli.' });
    if (who.kind === 'api') {
      if (perm !== 'mam') return res.status(403).json({ ok: false, message: 'API anahtarı bu işlem için yetkili değil.' });
      req.who = who; req.actor = `api:${who.name}`;
      logger.context().user = req.actor;
      return next();
    }
    logger.context().user = who.session.username;
    if (!wsHub.hasPerm(who.session, perm)) {
      logger.warn(`Yetkisiz istek: ${req.method} ${req.path}`, 'auth', who.session.username);
      return res.status(403).json({ ok: false, message: 'Yetki yok.' });
    }
    req.who = who; req.actor = who.session.username; next();
  };
}

app.post('/api/login', (req, res) => {
  const { username, password } = req.body || {};
  const r = auth.login(username, password, req.ip || 'unknown');
  if (!r.ok) {
    logger.warn(`Başarısız giriş: ${String(username || '').slice(0, 40)} (${req.ip})${r.locked ? ' [kilitli]' : ''}`, 'auth');
    return res.status(r.locked ? 429 : 401).json({ ok: false, message: r.message });
  }
  logger.info(`Giriş: ${r.user.username} (${req.ip})`, 'auth', r.user.username);
  setSessionCookie(res, r.token);
  res.json(r);
});

app.post('/api/logout', (req, res) => {
  const who = identify(req);
  if (who && who.kind === 'user') { auth.logout(who.token); logger.info('Çıkış', 'auth', who.session.username); }
  clearSessionCookie(res);
  res.json({ ok: true });
});

app.get('/api/me', (req, res) => {
  const who = identify(req);
  if (!who || who.kind !== 'user') return res.status(401).json({ ok: false });
  const s = who.session;
  setSessionCookie(res, who.token);   // çerezi tazele (sekme yeniden açıldığında)
  res.json({ ok: true, user: { id: s.userId, username: s.username, role: s.role, permissions: s.permissions } });
});

// ------------------------------------------------------------------ sağlık (izleme)
// Kimlik gerektirmez; hassas bilgi içermez (izleme sistemleri için).
app.get('/api/health', (req, res) => {
  const st = mamService.status();
  const s = runtime.storage || {};
  const t = runtime.tools || {};
  res.json({
    ok: true, name: state.config.server.name, version: VERSION, uptimeSec: Math.round(process.uptime()),
    worker: !!st.running,
    mainReachable: !!(s.main && s.main.exists), localWritable: !!(s.local && s.local.writable),
    ffmpeg: !!(t.ffmpeg && t.ffmpeg.ok), ffprobe: !!(t.ffprobe && t.ffprobe.ok)
  });
});

// ------------------------------------------------------------------ loglar
// ?day=YYYY-MM-DD verilirse o günün dosyası okunur; yoksa bellekteki son kayıtlar.
// Süzgeçler: level (en az), source, reqId, q (mesaj/kullanıcı/kimlik/hata).
app.get('/api/logs', requirePerm('mam'), async (req, res) => {
  const opts = {
    level: str(req.query.level), source: str(req.query.source), reqId: str(req.query.reqId), q: str(req.query.q),
    limit: Math.min(5000, Number(req.query.limit) || 300)
  };
  try {
    const day = str(req.query.day);
    const logs = day ? await logger.readDay(day, opts) : logger.tail(opts);
    res.json({ ok: true, logs, days: logger.listDays(), level: logger.getConfig().level });
  } catch (e) { serverError(res, e, 'Loglar okunamadı'); }
});

function str(v) { return typeof v === 'string' ? v : ''; }

// Tanı paketi: destek için tek dosya (gzip JSON). Sürüm, işletim sistemi,
// parolaları/anahtarları maskelenmiş ayarlar, çalışma durumu ve son 3 günün logu.
app.get('/api/diagnostics', requirePerm('settings'), async (req, res) => {
  try {
    const days = logger.listDays().slice(0, 3);
    const logs = {};
    for (const d of days) logs[d] = await logger.readDay(d, { limit: 5000 });
    const bundle = {
      generatedAt: new Date().toISOString(), generatedBy: req.actor,
      version: VERSION, node: process.version, pid: process.pid, uptimeSec: Math.round(process.uptime()),
      os: { platform: process.platform, release: os.release(), hostname: os.hostname(), cpus: os.cpus().length,
        totalMemMB: Math.round(os.totalmem() / 1048576), freeMemMB: Math.round(os.freemem() / 1048576), loadavg: os.loadavg() },
      memoryMB: Math.round(process.memoryUsage().rss / 1048576),
      config: wsHub.sanitizedConfig(true),
      runtime, worker: mamService.status(),
      counts: { main: state.mainAssets.length, local: state.localAssets.filter((a) => !a.isSubclip).length,
        subclips: state.localAssets.filter((a) => a.isSubclip).length },
      logs
    };
    const gz = zlib.gzipSync(Buffer.from(JSON.stringify(bundle, null, 1)));
    const name = `tani-${os.hostname()}-${new Date().toISOString().slice(0, 16).replace(/[:T]/g, '-')}.json.gz`;
    logger.info(`Tanı paketi indirildi (${Math.round(gz.length / 1024)} KB)`, 'system', req.actor);
    res.setHeader('Content-Type', 'application/gzip');
    res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
    res.end(gz);
  } catch (e) { serverError(res, e, 'Tanı paketi oluşturulamadı'); }
});

// ------------------------------------------------------------------ medya
function findAsset(id) {
  const m = state.mainAssets.find((a) => a.id === id);
  if (m) return { asset: m, source: 'main' };
  const l = state.localAssets.find((a) => a.id === id);
  if (l) return { asset: l, source: 'local' };
  return null;
}

// Thumbnail: önbellekte yoksa worker sürecinde üretilir (ana süreç ffmpeg çalıştırmaz).
async function sendThumb(req, res) {
  const f = findAsset(req.params.assetId || req.params.id);
  if (!f) return res.status(404).end();
  try {
    const file = await mamService.thumbFor(f.asset, f.source);
    if (!file) return res.status(404).json({ ok: false, message: 'Thumbnail üretilemedi.' });
    res.setHeader('Cache-Control', 'private, max-age=86400');
    res.sendFile(file);
  } catch (e) { serverError(res, e, 'Thumbnail hatası'); }
}

async function sendProbe(req, res) {
  const f = findAsset(req.params.assetId || req.params.id);
  if (!f) return res.status(404).json({ ok: false, message: 'Asset bulunamadı.' });
  const full = f.source === 'main' ? mam.mainFullPath(f.asset) : mam.localFullPath(f.asset);
  if (!full) return res.status(404).json({ ok: false, message: 'Dosya yolu çözümlenemedi.' });
  let info;
  try { info = await mamService.probeFile(full); } catch (e) { return serverError(res, e, 'Analiz hatası'); }
  if (!info) return res.json({ ok: false, message: 'Analiz edilemedi (dosya boş olabilir, ffprobe kurulu değil ya da MAM worker çalışmıyor).' });
  res.json({ ok: true, info });
}

// Önizleme akışı (HTTP Range destekli). Local ve ana depo dosyaları.
function sendMedia(req, res) {
  const f = findAsset(req.params.assetId || req.params.id);
  if (!f || f.asset.isSubclip) return res.status(404).end();
  const full = f.source === 'main' ? mam.mainFullPath(f.asset) : mam.localFullPath(f.asset);
  if (!full || !fs.existsSync(full)) return res.status(404).end();
  const stat = fs.statSync(full);
  if (stat.size === 0) return res.status(409).json({ ok: false, message: 'Dosya boş.' });

  const ext = path.extname(full).toLowerCase();
  const mime = { '.mp4': 'video/mp4', '.mov': 'video/quicktime', '.mkv': 'video/x-matroska', '.ts': 'video/mp2t',
    '.mxf': 'application/mxf', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg' }[ext] || 'application/octet-stream';

  // Okuma hatasında (ağ paylaşımı koptu vb.) yanıtı kapat; süreç çökmesin.
  const stream = (opts) => {
    const rs = fs.createReadStream(full, opts);
    rs.on('error', (e) => { logger.warn(`Önizleme akışı kesildi: ${f.asset.name} (${e.message})`, 'mam'); res.destroy(); });
    res.on('close', () => rs.destroy());
    rs.pipe(res);
  };

  const range = req.headers.range;
  const m = range ? /^bytes=(\d*)-(\d*)$/.exec(range.trim()) : null;
  if (!m || (!m[1] && !m[2])) {
    // Aralık yok ya da tanınmayan biçim (ör. çoklu aralık): tüm dosya.
    res.writeHead(200, { 'Content-Length': stat.size, 'Content-Type': mime, 'Accept-Ranges': 'bytes' });
    return stream();
  }
  let start, end;
  if (!m[1]) {
    // Sonek aralık: "bytes=-500" -> son 500 bayt
    start = Math.max(0, stat.size - parseInt(m[2], 10));
    end = stat.size - 1;
  } else {
    start = parseInt(m[1], 10);
    end = m[2] ? Math.min(parseInt(m[2], 10), stat.size - 1) : stat.size - 1;
  }
  if (start >= stat.size || start > end) { res.writeHead(416, { 'Content-Range': `bytes */${stat.size}` }); return res.end(); }
  res.writeHead(206, {
    'Content-Range': `bytes ${start}-${end}/${stat.size}`, 'Accept-Ranges': 'bytes',
    'Content-Length': end - start + 1, 'Content-Type': mime
  });
  stream({ start, end });
}

// Arayüzün kullandığı uçlar (çerezle yetkilendirilir)
app.get('/api/thumb/:assetId', requirePerm('mam'), sendThumb);
app.get('/api/probe/:assetId', requirePerm('mam'), sendProbe);
app.get('/api/media/:assetId', requirePerm('mam'), sendMedia);

// ------------------------------------------------------------------ REST API v1
// Entegrasyon için (playout, otomasyon, betikler). Kimlik: X-API-Key ya da Bearer.
// Ayrıntı: API.md
function assetView(a, source) {
  const meta = a.relPath ? mam.getMeta(a.relPath) : null;
  return {
    id: a.id, source, name: a.name, category: a.category, relPath: a.relPath,
    duration: a.duration || 0, size: a.size, isSubclip: !!a.isSubclip,
    parentId: a.parentId, inSec: a.inSec, outSec: a.outSec,
    sourceId: a.sourceId, transferStatus: a.transferStatus, hasThumb: !!a.hasThumb,
    meta
  };
}

app.get('/api/v1/health', requirePerm('mam'), (req, res) => {
  res.json({
    ok: true, name: state.config.server.name, version: VERSION,
    counts: { main: state.mainAssets.length, local: state.localAssets.filter((a) => !a.isSubclip).length,
      subclips: state.localAssets.filter((a) => a.isSubclip).length },
    worker: mamService.status(), storage: runtime.storage, tools: runtime.tools
  });
});

app.get('/api/v1/assets', requirePerm('mam'), (req, res) => {
  const source = String(req.query.source || 'all');
  const q = String(req.query.q || '').toLocaleLowerCase('tr-TR').trim();
  const genre = String(req.query.genre || '').toLocaleLowerCase('tr-TR').trim();
  const category = String(req.query.category || '').trim();
  const limit = Math.min(1000, Math.max(1, Number(req.query.limit) || 200));
  const offset = Math.max(0, Number(req.query.offset) || 0);

  let list = [];
  if (source === 'main' || source === 'all') list = list.concat(state.mainAssets.map((a) => assetView(a, 'main')));
  if (source === 'local' || source === 'all') list = list.concat(state.localAssets.map((a) => assetView(a, 'local')));
  if (category) list = list.filter((x) => x.category === category);
  if (genre) list = list.filter((x) => String((x.meta && x.meta.genre) || '').toLocaleLowerCase('tr-TR').includes(genre));
  if (q) {
    list = list.filter((x) => {
      const m = x.meta || {};
      const hay = `${x.name} ${x.category} ${m.title || ''} ${(m.tags || []).join(' ')} ${m.description || ''} ${m.genre || ''} ${m.series || ''}`.toLocaleLowerCase('tr-TR');
      return hay.includes(q);
    });
  }
  res.json({ ok: true, total: list.length, offset, limit, items: list.slice(offset, offset + limit) });
});

app.get('/api/v1/assets/:id', requirePerm('mam'), (req, res) => {
  const f = findAsset(req.params.id);
  if (!f) return res.status(404).json({ ok: false, message: 'Asset bulunamadı.' });
  res.json({ ok: true, asset: assetView(f.asset, f.source) });
});

app.get('/api/v1/assets/:id/thumb', requirePerm('mam'), sendThumb);
app.get('/api/v1/assets/:id/probe', requirePerm('mam'), sendProbe);
app.get('/api/v1/assets/:id/media', requirePerm('mam'), sendMedia);

// Ana depodaki bir klibi local depoya aktar (zaten varsa mevcut kaydı döndürür).
app.post('/api/v1/assets/:id/transfer', requirePerm('mam'), (req, res) => {
  const a = state.mainAssets.find((x) => x.id === req.params.id);
  if (!a) return res.status(404).json({ ok: false, message: 'Ana depoda böyle bir asset yok.' });
  const local = ensureLocalAsset(a, hub.broadcast);
  logger.info(`API: local depoya aktarım: ${a.name}`, 'api', req.actor);
  hub.broadcast();
  res.json({ ok: true, local: assetView(local, 'local') });
});

// Metadata güncelle (kısmi). Gövde: { genre, tags:[...], rights:{...}, ... }
app.put('/api/v1/assets/:id/meta', requirePerm('mam'), (req, res) => {
  const f = findAsset(req.params.id);
  if (!f || !f.asset.relPath) return res.status(404).json({ ok: false, message: 'Asset bulunamadı.' });
  // Alan beyaz listesi ve tip doğrulaması mam.cleanMetaPatch'te (WebSocket ile ortak).
  const { error } = mam.cleanMetaPatch(req.body);
  if (error) return res.status(400).json({ ok: false, message: error });
  const meta = mam.setMeta(f.asset.relPath, req.body);
  logger.info(`API: metadata güncellendi: ${f.asset.name}`, 'api', req.actor);
  hub.broadcast();
  res.json({ ok: true, meta });
});

app.use('/api', (req, res) => res.status(404).json({ ok: false, message: 'Bilinmeyen API ucu.' }));

// Yakalanmamış rota hataları (Express 4: senkron throw ve next(err)).
// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ ok: false, message: 'Geçersiz JSON gövdesi.' });
  serverError(res, err, 'Sunucu hatası');
});

// ------------------------------------------------------------------ SPA
if (fs.existsSync(WEB_DIST)) {
  app.get(/^(?!\/api|\/ws).*/, (req, res) => res.sendFile(path.join(WEB_DIST, 'index.html')));
} else {
  app.get(/^(?!\/api|\/ws).*/, (req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.send(`<!doctype html><meta charset="utf-8"><title>Playout MAM</title>
<body style="font:15px system-ui;background:#0B0E12;color:#C7CDD6;padding:40px">
<h2 style="color:#7FB4EE">Playout MAM sunucusu çalışıyor ✓</h2>
<p>Arayüz derlenmemiş. Kurulum klasöründe <code>web</code> içinde <code>npm install</code> ve <code>npm run build</code> çalıştırıp bu sayfayı yenileyin.</p>
<p>Kurulum scriptleri (kur.bat / kur.sh) bunu otomatik yapar.</p></body>`);
  });
}

// ------------------------------------------------------------------ çalışma ortamı kontrolleri
// VM'de en sık sorunlar: ffmpeg yok/yanlış yol, ağ paylaşımı bağlı değil, yazma izni yok.
// Bunlar açılışta ve periyodik olarak kontrol edilir, arayüzde uyarı olarak görünür.
const runtime = { tools: {}, storage: {} };

function checkTool(bin) {
  return new Promise((resolve) => {
    let out = '';
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    try {
      const p = spawn(bin, ['-version'], { windowsHide: true });
      const t = setTimeout(() => { try { p.kill(); } catch (e) { /* süreç zaten bitmiş */ } finish({ ok: false, error: 'zaman aşımı' }); }, 8000);
      p.stdout.on('data', (d) => { out += d.toString(); });
      p.on('error', (e) => { clearTimeout(t); finish({ ok: false, error: e.code === 'ENOENT' ? 'bulunamadı' : e.message }); });
      p.on('close', (code) => {
        clearTimeout(t);
        const first = out.split('\n')[0] || '';
        finish(code === 0 ? { ok: true, version: first.replace(/ Copyright.*$/, '').trim() } : { ok: false, error: `çıkış kodu ${code}` });
      });
    } catch (e) { finish({ ok: false, error: e.message }); }
  });
}

async function checkTools() {
  const [ff, fp] = await Promise.all([checkTool(state.config.paths.ffmpeg), checkTool(state.config.paths.ffprobe)]);
  runtime.tools = { ffmpeg: ff, ffprobe: fp };
  if (!ff.ok) logger.error(`ffmpeg çalıştırılamadı (${state.config.paths.ffmpeg}): ${ff.error}. Thumbnail üretilemez.`, 'system');
  if (!fp.ok) logger.error(`ffprobe çalıştırılamadı (${state.config.paths.ffprobe}): ${fp.error}. Süre/teknik bilgi okunamaz.`, 'system');
  wsHub.setRuntimeInfo(runtime);
}

function dirStatus(dir, needWrite) {
  const st = { path: dir, exists: false, readable: false, writable: false };
  try { st.exists = fs.statSync(dir).isDirectory(); } catch (e) { return st; }
  // accessSync hata atarsa izin yok demektir; alan false kalır ve uyarı olarak raporlanır.
  try { fs.accessSync(dir, fs.constants.R_OK); st.readable = true; } catch (e) { /* okunamaz */ }
  if (needWrite) { try { fs.accessSync(dir, fs.constants.W_OK); st.writable = true; } catch (e) { /* yazılamaz */ } }
  return st;
}

let lastStorageKey = '';
function checkStorage() {
  const s = state.config.storage;
  runtime.storage = {
    main: dirStatus(s.mainPath, false),
    local: dirStatus(s.localPath, true),
    cache: dirStatus(s.cachePath, true)
  };
  const key = JSON.stringify(runtime.storage);
  if (key !== lastStorageKey) {
    lastStorageKey = key;
    const m = runtime.storage.main;
    if (!m.exists) logger.warn(`Ana depo erişilemiyor: ${s.mainPath} (ağ paylaşımı bağlı mı?)`, 'system');
    if (!runtime.storage.local.writable) logger.warn(`Local depoya yazılamıyor: ${s.localPath}`, 'system');
    if (!runtime.storage.cache.writable) logger.warn(`Cache klasörüne yazılamıyor: ${s.cachePath}`, 'system');
  }
  wsHub.setRuntimeInfo(runtime);
}

// Periyodik ana depo taraması (watch folder olay vermeyen ağ paylaşımları için)
let rescanTimer = null;
function scheduleRescan() {
  if (rescanTimer) { clearInterval(rescanTimer); rescanTimer = null; }
  const min = Number(state.config.mam.rescanIntervalMin) || 0;
  if (min > 0) {
    rescanTimer = setInterval(() => mamService.rescanMain(hub.broadcast), min * 60 * 1000);
    logger.info(`Periyodik ana depo taraması: ${min} dakikada bir.`, 'system');
  }
}

// Ayarlar kaydedilince: klasörleri oluştur, kontrolleri yenile, zamanlayıcıyı kur.
wsHub._onSettingsSaved = () => {
  for (const d of [state.config.storage.cachePath, state.config.storage.localPath]) {
    try { fs.mkdirSync(d, { recursive: true }); } catch (e) { logger.error(`Klasör oluşturulamadı: ${d} (${e.message})`, 'system', null, { err: e }); }
  }
  checkStorage();
  checkTools().then(() => hub.broadcast());
  scheduleRescan();
};

// ------------------------------------------------------------------ başlat
checkStorage();
setInterval(() => { checkStorage(); hub.broadcast(); }, 60 * 1000);

const PORT = Number(process.env.PORT) || state.config.server.port;
const HOST = process.env.HOST || state.config.server.host || '0.0.0.0';

server.on('error', (e) => {
  if (e.code === 'EADDRINUSE') console.error(`\n[HATA] Port ${PORT} kullanımda. config.json > server.port değerini değiştirin.\n`);
  else console.error(`\n[HATA] Sunucu başlatılamadı: ${e.message}\n`);
  process.exit(1);
});

server.listen(PORT, HOST, async () => {
  logger.info(`MAM sunucusu başlatıldı (v${VERSION}). Config: ${configModule.CONFIG_PATH}`, 'system');
  console.log(`\n=== PLAYOUT MAM v${VERSION} ===`);
  console.log(`Arayüz     : http://${HOST === '0.0.0.0' ? 'localhost' : HOST}:${PORT}   (ağdan: http://<VM-IP>:${PORT})`);
  console.log(`Config     : ${configModule.CONFIG_PATH}`);
  console.log(`Ana depo   : ${state.config.storage.mainPath}${runtime.storage.main.exists ? '' : '   [ERİŞİLEMİYOR]'}`);
  console.log(`Local depo : ${state.config.storage.localPath}`);
  console.log(`Cache      : ${state.config.storage.cachePath}`);
  await checkTools();
  console.log(`ffmpeg     : ${runtime.tools.ffmpeg.ok ? runtime.tools.ffmpeg.version : 'YOK -> ' + runtime.tools.ffmpeg.error}`);
  console.log(`ffprobe    : ${runtime.tools.ffprobe.ok ? runtime.tools.ffprobe.version : 'YOK -> ' + runtime.tools.ffprobe.error}`);
  console.log(`\nSunucu hazır. MAM worker arka planda başlatılıyor...\n`);
  // Ağır işler (süre çözümleme, thumbnail, watch folder) AYRI worker sürecinde.
  mamService.startWorkerAndEnrich(hub.broadcast);
  scheduleRescan();
  hub.broadcast();
});

function shutdown() {
  console.log('\nMAM kapatılıyor...');
  try { mamService.stopWorker(); } catch (e) { logger.warn(`Worker kapatılırken hata: ${e.message}`, 'system', null, { err: e }); }
  setTimeout(() => process.exit(0), 500);
}
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
process.on('uncaughtException', (e) => { logger.error(`Beklenmeyen hata: ${e.message}`, 'system', null, { err: e }); });
process.on('unhandledRejection', (e) => { logger.error(`Yakalanmamış promise hatası: ${e && e.message ? e.message : e}`, 'system', null, { err: e }); });
