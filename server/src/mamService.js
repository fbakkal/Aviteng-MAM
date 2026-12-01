// MAM SERVİSİ — ana süreç tarafı.
//
// Ağır işleri (ffprobe süre çözümleme ve teknik analiz, thumbnail üretimi,
// watch folder) AYRI BİR OS SÜRECİNDE (mamWorker.js) çalıştırır, sonuçları IPC
// ile alır. Ana süreç hiçbir zaman ffmpeg/ffprobe çalıştırmaz ve beklemez.
// Worker çökerse ana süreç çalışmaya devam eder, servis onu geri getirir.

const { fork } = require('child_process');
const path = require('path');
const fs = require('fs');
const { state, pushLog } = require('./state');
const { scanMain, setCachedDuration, saveDurationCache } = require('./mediaScanner');
const mam = require('./mam');
const persistence = require('./persistence');
const logger = require('./logger');
const log = logger.child('mam');

let worker = null;
let jobSeq = 0;
const pending = new Map();
let _broadcast = null;
let restartCount = 0;
let lastRestartAt = 0;
let shuttingDown = false;   // kapanis sirasinda 'coktu' alarmi verme
let workerReady = false;    // worker 'configure' aldi ve 'ready' dedi mi

/**
 * Arayüze ve /api/v1/health'e giden worker durumu.
 * @type {{running: boolean, workerPid: number|null|undefined, lastRun: number|null, lastAction: string|null,
 *   busy: boolean, progress: {job: string, done: number, total: number}|null, watch: boolean}}
 */
const _status = {
  running: false, workerPid: null, lastRun: null, lastAction: null,
  busy: false, progress: null, watch: false
};

function status() { return { ..._status }; }

function workerConfig() {
  const s = state.config.storage;
  const t = state.config.mam.thumbnails;
  return {
    ffmpeg: state.config.paths.ffmpeg, ffprobe: state.config.paths.ffprobe,
    mainPath: s.mainPath, localPath: s.localPath, cachePath: s.cachePath,
    videoExtensions: s.videoExtensions, imageExtensions: s.imageExtensions,
    thumb: { width: t.width || 320, quality: t.quality || 4, atSec: t.atSec || 0 },
    watch: state.config.mam.watchFolder !== false
  };
}

function startWorker() {
  if (worker) return;
  shuttingDown = false;
  const file = path.join(__dirname, 'mamWorker.js');
  try {
    worker = fork(file, [], { stdio: ['ignore', 'ignore', 'pipe', 'ipc'] });
  } catch (e) {
    pushLog('error', 'MAM worker baslatilamadi: ' + e.message, 'mam');
    return;
  }
  workerReady = false;
  _status.workerPid = worker.pid;
  _status.running = true;
  const self = worker;

  /**
   * Worker'dan gelen mesaj: boot | ready | log | progress | fsChange | <iş sonucu (jobId ile)>
   */
  worker.on('message', (/** @type {any} */ msg) => {
    if (!msg || !msg.type) return;
    if (worker !== self) return;   // kapanmakta olan eski worker'dan gelen mesaj
    if (msg.type === 'boot') { self.send({ type: 'configure', cfg: workerConfig() }); return; }
    if (msg.type === 'ready') {
      workerReady = true;
      _status.watch = workerConfig().watch;
      pushLog('ok', 'MAM worker hazir (pid ' + self.pid + ')' + (_status.watch ? ', watch folder aktif' : '') + '.', 'mam');
      return;
    }
    if (msg.type === 'log') {
      // Worker logları, işi başlatan işlemin kimliğiyle yazılır.
      const lv = ['debug', 'info', 'warn', 'error'].includes(msg.level) ? msg.level : 'info';
      logger.runWith(msg.ctx || {}, () => logger.write(lv, msg.message, 'worker', null, msg.fields));
      return;
    }
    if (msg.type === 'progress') {
      _status.progress = { job: msg.job, done: msg.done, total: msg.total };
      if (_broadcast) _broadcast();
      return;
    }
    if (msg.type === 'fsChange') {
      pushLog('info', 'Watch folder degisiklik algiladi (' + msg.label + ') - depo tazeleniyor.', 'mam');
      if (msg.label === 'main') rescanMain(_broadcast); else rescanLocal(_broadcast);
      return;
    }
    const r = pending.get(msg.jobId);
    if (r) { pending.delete(msg.jobId); r(msg); }
  });

  if (worker.stderr) worker.stderr.on('data', (d) => {
    const t = d.toString().trim();
    if (t) pushLog('warn', 'MAM worker: ' + t.slice(0, 200), 'mam');
  });

  worker.on('exit', (code) => {
    const wasPid = self.pid;
    // Eski worker, yenisi başladıktan sonra kapanırsa yeni worker'ın kaydını silme.
    if (worker !== self) return;
    worker = null;
    workerReady = false;
    _status.running = false;
    _status.workerPid = null;
    for (const [, r] of pending) r({ aborted: true });
    pending.clear();
    if (code === 0 || shuttingDown) return;   // duzgun kapanis / sistem kapaniyor
    const now = Date.now();
    if (now - lastRestartAt > 60000) restartCount = 0;
    lastRestartAt = now;
    restartCount++;
    if (restartCount > 5) {
      pushLog('error', 'MAM worker (pid ' + wasPid + ') tekrar tekrar cokuyor - otomatik yeniden baslatma durduruldu. Ana servis calismaya devam ediyor.', 'mam');
      return;
    }
    pushLog('warn', 'MAM worker (pid ' + wasPid + ') coktu (kod ' + code + ') - yeniden baslatiliyor (' + restartCount + '/5). Ana servis etkilenmedi.', 'mam');
    setTimeout(() => startWorker(), 500);
  });
}

function stopWorker() {
  shuttingDown = true;
  if (!worker) return;
  const w = worker;
  // Referans hemen bırakılır: yeni işler kapanmakta olan sürece gönderilmez,
  // yeni worker'ı bekler. Bekleyen işler 'aborted' ile sonlanır.
  worker = null;
  workerReady = false;
  _status.running = false;
  _status.workerPid = null;
  for (const [, r] of pending) r({ aborted: true });
  pending.clear();
  try { w.send({ type: 'shutdown' }); } catch (e) { /* IPC kapalıysa worker zaten kapanıyor */ }
  setTimeout(() => { try { w.kill(); } catch (e) { /* süreç zaten bitmiş */ } }, 300);
}

// Worker yeniden başlatılıyorsa (ör. "MAM Yeniden Başlat", çökme sonrası) kısa
// süre beklenir; böylece o anda gelen thumbnail isteği boşa düşmez.
function waitWorker(ms) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    const tick = () => {
      if (worker && workerReady && !shuttingDown) return resolve(true);
      if (Date.now() - t0 >= ms) return resolve(false);
      setTimeout(tick, 100);
    };
    tick();
  });
}

async function job(type, payload) {
  // İşlem bağlamı (kimlik + kullanıcı), beklemeden ÖNCE alınır ve işle birlikte worker'a gider.
  const { reqId, user } = logger.context();
  const ctx = { reqId, user };
  if (!worker || !workerReady || shuttingDown) await waitWorker(3000);
  return new Promise((resolve) => {
    if (!worker) {
      log.warn(`Worker hazır değil, iş yapılamadı: ${type}`, { job: type });
      resolve({ aborted: true });
      return;
    }
    const jobId = ++jobSeq;
    pending.set(jobId, resolve);
    try { worker.send(Object.assign({ type: type, jobId: jobId, ctx: ctx }, payload)); }
    catch (e) {
      pending.delete(jobId);
      log.warn(`Worker'a iş gönderilemedi: ${type} (${e.message})`, { job: type, err: e });
      resolve({ aborted: true });
    }
  });
}

// SENKRON ve HIZLI: yalnizca dosya listesi + kalici durum. ffprobe YOK.
function loadCatalog() {
  state.mainAssets = scanMain(state.config.storage.mainPath);
  state.mamMeta = mam.loadMeta();
  persistence.loadLocalStorage();
  mam.restoreSubclips();
}

// Boş (0 bayt) dosyalar ölçülmez: süreleri yoktur ve her taramada uyarı üretirdi.
function nonEmpty(f) {
  try { return fs.statSync(f).size > 0; } catch (e) { return false; /* dosya yok */ }
}

async function enrichDurations(broadcast) {
  const localBase = state.config.storage.localPath;
  const mainBase = state.config.storage.mainPath;
  const items = [];
  const isImage = (name) => (state.config.storage.imageExtensions || []).includes(path.extname(name || '').toLowerCase());
  for (const a of state.localAssets) {
    if (a.isSubclip || a.duration > 0 || isImage(a.name)) continue;
    const f = path.join(localBase, a.category, a.name);
    if (nonEmpty(f)) items.push({ key: 'L:' + a.id, filePath: f });
  }
  for (const a of state.mainAssets) {
    if (a.duration > 0 || isImage(a.name)) continue;
    const f = path.join(mainBase, a.relPath);
    if (nonEmpty(f)) items.push({ key: 'M:' + a.id + '|' + a.relPath, filePath: f });
  }
  if (!items.length) return 0;
  const res = await job('probeDurations', { items: items, concurrency: 2 });
  if (!res || !res.results) return 0;
  for (const r of res.results) {
    if (!r.duration) continue;
    if (r.key.indexOf('L:') === 0) {
      const a = state.localAssets.find((x) => x.id === r.key.slice(2));
      if (a) a.duration = r.duration;
    } else {
      const parts = r.key.slice(2).split('|');
      const a = state.mainAssets.find((x) => x.id === parts[0]);
      if (a) a.duration = r.duration;
      try { setCachedDuration(parts[1], fs.statSync(path.join(mainBase, parts[1])), r.duration); } catch (e) {
        /* dosya ölçümden sonra silindi/taşındı: önbelleğe yazılmaz, sonraki taramada düşer */
      }
    }
  }
  saveDurationCache();
  try { persistence.saveLocalIndex(); } catch (e) { log.error(`Local indeks kaydedilemedi: ${e.message}`, { err: e }); }
  _status.progress = null;
  pushLog('ok', 'Sure bilgileri guncellendi: ' + res.results.length + ' dosya (MAM worker).', 'mam');
  if (broadcast) broadcast();
  return res.results.length;
}

async function enrichThumbs(broadcast) {
  if (!state.config.mam.thumbnails || !state.config.mam.thumbnails.enabled) return 0;
  const all = state.mainAssets.concat(state.localAssets);
  const items = [];
  const consider = (a, source) => {
    try {
      const it = mam.thumbJob(a, source);
      if (!it) return;
      if (fs.existsSync(it.outPath)) { a.hasThumb = true; return; }
      items.push(it);
    } catch (e) {
      log.warn(`Thumbnail işi hazırlanamadı: ${a.relPath || a.name} (${e.message})`, { assetId: a.id, err: e });
    }
  };
  for (const a of state.mainAssets) consider(a, 'main');
  for (const a of state.localAssets) consider(a, 'local');
  if (!items.length) return 0;
  const res = await job('thumbs', { items: items, concurrency: 2 });
  if (!res || !res.okKeys) return 0;
  const ok = new Set(res.okKeys);
  for (const a of all) if (ok.has(a.id)) a.hasThumb = true;
  _status.progress = null;
  pushLog('ok', 'Thumbnail uretildi: ' + res.okKeys.length + '/' + items.length + ' (MAM worker).', 'mam');
  if (broadcast) broadcast();
  return res.okKeys.length;
}

// Talep üzerine iş: worker o sırada kapanıyorsa (yeniden başlatma) iş yarıda
// kalır; bir kez, worker geri geldikten sonra yeniden denenir.
async function onDemandJob(type, payload) {
  const r = await job(type, payload);
  if (!r || !r.aborted) return r;
  await new Promise((res) => setTimeout(res, 600));
  return job(type, payload);
}

// Talep üzerine tek thumbnail (arayüz/API). Önbellekte varsa worker'a gitmez.
// Aynı dosya için eşzamanlı istekler tek işte birleştirilir.
const thumbInFlight = new Map();   // outPath -> Promise<string|null>
function thumbFor(asset, source) {
  if (!state.config.mam.thumbnails || !state.config.mam.thumbnails.enabled) return Promise.resolve(null);
  const it = mam.thumbJob(asset, source);
  if (!it) return Promise.resolve(null);
  if (fs.existsSync(it.outPath)) return Promise.resolve(it.outPath);
  if (thumbInFlight.has(it.outPath)) return thumbInFlight.get(it.outPath);
  const p = onDemandJob('thumb', { item: it }).then((r) => {
    thumbInFlight.delete(it.outPath);
    if (r && r.ok) { asset.hasThumb = true; return it.outPath; }
    return null;
  });
  thumbInFlight.set(it.outPath, p);
  return p;
}

// Talep üzerine teknik analiz (ffprobe JSON), worker'da.
function probeFile(fullPath) {
  return onDemandJob('probeInfo', { filePath: fullPath }).then((r) => (r && r.info) || null);
}

function enrich(broadcast) {
  _broadcast = broadcast || _broadcast;
  if (!worker) startWorker();
  // Açılış, watch folder ya da periyodik taramadan gelen işler de bir kimlik alır;
  // kullanıcı komutundan geldiyse onun kimliği korunur.
  logger.runWith({ reqId: logger.context().reqId || logger.newId() }, () => {
    Promise.resolve()
      .then(() => enrichDurations(broadcast))
      .then(() => enrichThumbs(broadcast))
      .catch((e) => log.error(`MAM zenginleştirme hatası: ${e.message}`, { err: e }));
  });
}

function rescanMain(broadcast) {
  _broadcast = broadcast || _broadcast;
  const before = state.mainAssets.length;
  state.mainAssets = scanMain(state.config.storage.mainPath);
  persistence.loadLocalStorage();
  mam.restoreSubclips();
  pushLog('ok', 'Ana depo tarandi: ' + state.mainAssets.length + ' klip (once ' + before + ').', 'mam');
  if (broadcast) broadcast();
  enrich(broadcast);
  _status.lastRun = Date.now(); _status.lastAction = 'rescanMain';
}

function rescanLocal(broadcast) {
  _broadcast = broadcast || _broadcast;
  const n = persistence.loadLocalStorage();
  mam.restoreSubclips();
  pushLog('ok', 'Local depo yeniden tarandi: ' + n + ' asset.', 'mam');
  if (broadcast) broadcast();
  enrich(broadcast);
  _status.lastRun = Date.now(); _status.lastAction = 'rescanLocal';
}

function restart(broadcast) {
  _broadcast = broadcast || _broadcast;
  if (_status.busy) { pushLog('warn', 'MAM servisi mesgul, yeniden baslatma atlandi.', 'mam'); return; }
  _status.busy = true;
  pushLog('info', 'MAM servisi yeniden baslatiliyor (sunucu kapanmaz)...', 'mam');
  try {
    stopWorker();
    restartCount = 0;
    shuttingDown = false;
    loadCatalog();
    _status.lastRun = Date.now();
    _status.lastAction = 'restart';
    if (broadcast) broadcast();
    setTimeout(() => { startWorker(); enrich(broadcast); }, 500);
    pushLog('ok', 'MAM servisi hazir: ' + state.mainAssets.length + ' ana, ' + state.localAssets.filter((a) => !a.isSubclip).length + ' local klip.', 'mam');
  } catch (e) {
    pushLog('error', 'MAM yeniden baslatma hatasi: ' + e.message, 'mam');
  } finally {
    _status.busy = false;
  }
}

// Sunucu ayaga kalktiktan sonra cagrilir: katalog ZATEN yuklendi, burada
// yalnizca worker sureci baslatilir ve agir isler arka plana alinir.
function startWorkerAndEnrich(broadcast) {
  _broadcast = broadcast || _broadcast;
  _status.lastRun = Date.now();
  _status.lastAction = 'start';
  startWorker();
  enrich(broadcast);
}

module.exports = {
  startWorkerAndEnrich, restart, rescanMain, rescanLocal, loadCatalog, enrich, status,
  thumbFor, probeFile, stopWorker
};
