// MAM WORKER — AYRI OS SÜRECİ
//
// Neden ayrı süreç? Node tek iş parçacıklıdır. ffmpeg/ffprobe çağrıları ve
// klasör izleme ana süreçte yürürse HTTP/WebSocket yanıtları gecikir.
//
// Bu süreç yalnızca "ağır ve yavaş" işleri yapar (süre çözümleme, thumbnail,
// teknik analiz, watch folder), sonucu IPC ile ana sürece bildirir. Çökerse
// ana süreç etkilenmez ve onu yeniden başlatır.
// Ana süreç bu dosyayı child_process.fork ile çalıştırır.

const { spawn } = require('child_process');
const fs = require('fs');
const path = require('path');

/**
 * Ana süreçten gelen iş/komut mesajı (mamService.job gönderir).
 * @typedef {object} WorkerRequest
 * @property {'configure'|'thumb'|'probeInfo'|'probeDurations'|'thumbs'|'shutdown'} type
 * @property {number} [jobId]
 * @property {{reqId?: string, user?: string|null}} [ctx]  işi başlatan işlemin bağlamı
 * @property {any} [cfg]                 configure: worker ayarları
 * @property {ThumbItem} [item]          thumb
 * @property {string} [filePath]         probeInfo
 * @property {Array<any>} [items]        probeDurations: {key, filePath}[]; thumbs: ThumbItem[]
 * @property {number} [concurrency]
 */
/**
 * @typedef {object} ThumbItem
 * @property {string} key
 * @property {string} srcPath
 * @property {string} outPath
 * @property {number} seekSec
 * @property {boolean} isImage
 */

let cfg = null;           // { ffmpeg, ffprobe, mainPath, localPath, cachePath, thumb:{width,quality,atSec}, watch }
const watchers = new Map();
let watchDebounce = null;

function send(msg) {
  try { if (process.send) process.send(msg); } catch (e) {
    // IPC kanalı kapandıysa ana süreç yok demektir; 'disconnect' bu süreci kapatır.
  }
}

// Ana sürece log gönderir. ctx: işi başlatan işlemin bağlamı { reqId, user }
// (ana süreç logu bu kimlik ve kullanıcıyla yazar).
function log(level, message, fields, ctx) {
  send({ type: 'log', level, message, fields: fields || undefined, ctx: ctx || undefined });
}

// ffmpeg/ffprobe stderr'inin son kısmı (hata sebebini loga yazmak için).
function stderrTail(buf) {
  const t = String(buf || '').trim();
  return t.length > 1500 ? '…' + t.slice(-1500) : t;
}

// ---------- süre çözümleme (ffprobe, ASENKRON) ----------
function probeDuration(filePath) {
  return new Promise((resolve) => {
    const bin = (cfg && cfg.ffprobe) || 'ffprobe';
    const p = spawn(bin, [
      '-v', 'error', '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1', filePath
    ]);
    let out = '';
    let errOut = '';
    let done = false;
    const finish = (duration, error) => { if (!done) { done = true; resolve({ duration, error }); } };
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) { /* süreç zaten bitmiş */ } finish(0, 'zaman aşımı (8 sn)'); }, 8000);
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.stderr.on('data', (d) => { if (errOut.length < 8192) errOut += d.toString(); });
    p.on('error', (e) => { clearTimeout(timer); finish(0, `ffprobe çalıştırılamadı: ${e.message}`); });
    p.on('close', (code) => {
      clearTimeout(timer);
      const v = parseFloat(out.trim());
      if (Number.isFinite(v)) finish(Math.round(v), null);
      else finish(0, stderrTail(errOut) || `ffprobe çıkış kodu ${code}, süre bilgisi yok`);
    });
  });
}

// ---------- teknik analiz (ffprobe JSON) ----------
function probeInfo(filePath, ctx) {
  return new Promise((resolve) => {
    if (!fs.existsSync(filePath)) return resolve(null);
    const bin = (cfg && cfg.ffprobe) || 'ffprobe';
    const p = spawn(bin, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', filePath]);
    let out = '';
    let errOut = '';
    let done = false;
    const finish = (v, why) => {
      if (done) return;
      done = true;
      if (!v) log('warn', `Teknik analiz başarısız: ${filePath}`, { file: filePath, ffprobe: why }, ctx);
      resolve(v);
    };
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) { /* süreç zaten bitmiş */ } finish(null, 'zaman aşımı (8 sn)'); }, 8000);
    p.stdout.on('data', (d) => {
      out += d.toString();
      if (out.length > 4 * 1024 * 1024) { try { p.kill('SIGKILL'); } catch (e) { /* süreç zaten bitmiş */ } }
    });
    p.stderr.on('data', (d) => { if (errOut.length < 8192) errOut += d.toString(); });
    p.on('error', (e) => { clearTimeout(timer); finish(null, `ffprobe çalıştırılamadı: ${e.message}`); });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return finish(null, stderrTail(errOut) || `çıkış kodu ${code}`);
      try {
        const data = JSON.parse(out);
        const v = (data.streams || []).find((st) => st.codec_type === 'video');
        const a = (data.streams || []).find((st) => st.codec_type === 'audio');
        const fmt = data.format || {};
        const fpsRaw = v && v.r_frame_rate ? v.r_frame_rate.split('/') : null;
        const fps = fpsRaw && Number(fpsRaw[1]) ? Number(fpsRaw[0]) / Number(fpsRaw[1]) : null;
        finish({
          duration: fmt.duration ? Number(fmt.duration) : null,
          sizeBytes: fmt.size ? Number(fmt.size) : null,
          bitrate: fmt.bit_rate ? Number(fmt.bit_rate) : null,
          container: fmt.format_name || null,
          video: v ? {
            codec: v.codec_name, width: v.width, height: v.height,
            fps: fps ? Math.round(fps * 100) / 100 : null,
            pixFmt: v.pix_fmt, profile: v.profile
          } : null,
          audio: a ? {
            codec: a.codec_name, channels: a.channels,
            sampleRate: a.sample_rate ? Number(a.sample_rate) : null
          } : null
        });
      } catch (e) { finish(null, `ffprobe çıktısı okunamadı: ${e.message}`); }
    });
  });
}

// ---------- thumbnail üretimi ----------
// Önce geçici dosyaya yazılır, başarılıysa gerçek ada taşınır: aynı thumbnail'i
// iki iş aynı anda üretse bile yarım/bozuk JPEG hiçbir zaman sunulmaz.
let tmpSeq = 0;
/** @returns {Promise<{ok: boolean, error: string|null}>} */
function runThumbFfmpeg(srcPath, outPath, seekSec, isImage) {
  return new Promise((resolve) => {
    const bin = (cfg && cfg.ffmpeg) || 'ffmpeg';
    const tmp = `${outPath}.${process.pid}-${++tmpSeq}.tmp.jpg`;
    const args = ['-hide_banner', '-loglevel', 'error', '-y'];
    if (!isImage && seekSec > 0) args.push('-ss', String(seekSec));
    args.push('-i', srcPath, '-frames:v', '1',
      '-vf', `scale=${(cfg.thumb && cfg.thumb.width) || 320}:-2`,
      '-q:v', String((cfg.thumb && cfg.thumb.quality) || 4), tmp);
    const p = spawn(bin, args);
    let errOut = '';
    let done = false;
    const finish = (ok, error) => {
      if (done) return;
      done = true;
      if (ok) {
        try { fs.renameSync(tmp, outPath); } catch (e) {
          // Aynı thumbnail'i başka bir iş az önce yerleştirdiyse sorun yok.
          ok = fs.existsSync(outPath);
          if (!ok) error = `geçici dosya taşınamadı: ${e.message}`;
        }
      } else {
        try { fs.unlinkSync(tmp); } catch (e) { /* ffmpeg dosya oluşturmadıysa silinecek bir şey yok */ }
      }
      resolve({ ok, error: ok ? null : error });
    };
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) { /* süreç zaten bitmiş */ } finish(false, 'zaman aşımı (20 sn)'); }, 20000);
    p.stderr.on('data', (d) => { if (errOut.length < 8192) errOut += d.toString(); });
    p.on('error', (e) => { clearTimeout(timer); finish(false, `ffmpeg çalıştırılamadı: ${e.message}`); });
    p.on('close', (code) => {
      clearTimeout(timer);
      let size = 0;
      try { size = fs.statSync(tmp).size; } catch (e) { /* çıktı yok: aşağıda hata olarak raporlanır */ }
      if (code === 0 && size > 0) finish(true, null);
      else finish(false, stderrTail(errOut) || `ffmpeg çıkış kodu ${code}, kare üretilemedi`);
    });
  });
}

// Thumbnail üretimi — YEDEKLİ.
// Önemli: yapılandırılan kare saniyesi (atSec) klip süresinden büyükse ffmpeg
// hiç kare üretemez. Jenerik/bumper gibi kısa klipler (2-3 sn) bu yüzden
// thumbnail'siz kalıyordu. Başarısız olursa ortadan, sonra baştan yeniden denenir.
/** @returns {Promise<{ok: boolean, error: string|null}>} */
async function makeThumb({ srcPath, outPath, seekSec, isImage }) {
  if (fs.existsSync(outPath)) return { ok: true, error: null };
  try { fs.mkdirSync(path.dirname(outPath), { recursive: true }); } catch (e) {
    return { ok: false, error: `thumbnail klasörü oluşturulamadı: ${e.message}` };
  }
  let r = await runThumbFfmpeg(srcPath, outPath, seekSec, isImage);
  if (r.ok || seekSec <= 0) return r;
  // Kısa klip: ortasını dene, o da olmazsa ilk kare.
  r = await runThumbFfmpeg(srcPath, outPath, seekSec / 2, isImage);
  if (r.ok) return r;
  return runThumbFfmpeg(srcPath, outPath, 0, isImage);
}

// Sınırlı eşzamanlılıkla iş kuyruğu (diski ve CPU'yu boğmamak için).
async function runQueue(items, worker, concurrency, onProgress, ctx) {
  const queue = items.slice();
  let done = 0;
  const total = items.length;
  async function runner() {
    while (queue.length) {
      const item = queue.shift();
      try { await worker(item); } catch (e) {
        log('error', `Worker iş hatası: ${e.message}`, { item: item && (item.srcPath || item.filePath), stack: e.stack }, ctx);
      }
      done++;
      if (onProgress && (done === total || done % 5 === 0)) onProgress(done, total);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, total)) }, runner));
  return done;
}

// Toplu işte başarısız olan dosyaları tek tek uyarı olarak değil, özetle loglar
// (20.000 klipte yüzlerce bozuk dosya logu boğmasın). İlk 20 örnek sebebiyle yazılır;
// tamamı debug seviyesinde.
function reportFailures(what, failures, ctx) {
  if (!failures.length) return;
  for (const f of failures) log('debug', `${what} başarısız: ${f.file}`, { file: f.file, ffmpeg: f.error }, ctx);
  log('warn', `${what}: ${failures.length} dosya başarısız (ilk örnekler alanda; tamamı debug seviyesinde).`,
    { failed: failures.length, examples: failures.slice(0, 20) }, ctx);
}

// Talep üzerine (arayüzden tek tek gelen) işler için eşzamanlılık sınırı.
// Izgara açılınca yüzlerce thumbnail isteği aynı anda gelebilir; hepsi için
// aynı anda ffmpeg başlatılmaz.
function limiter(max) {
  let active = 0;
  const waiting = [];
  const next = () => {
    if (active >= max || !waiting.length) return;
    active++;
    const { fn, resolve } = waiting.shift();
    Promise.resolve().then(fn).then(resolve, () => resolve(null)).finally(() => { active--; next(); });
  };
  return (fn) => new Promise((resolve) => { waiting.push({ fn, resolve }); next(); });
}
const onDemand = limiter(2);

// ---------- WATCH FOLDER ----------
// Periyodik tam tarama yerine klasör olaylarını dinler. Yeni dosya düştüğünde
// ana sürece haber verilir; ana süreç yalnızca gerekli olduğunda tarar.
function startWatch(label, dir) {
  stopWatch(label);
  if (!dir || !fs.existsSync(dir)) return;
  try {
    const w = fs.watch(dir, { recursive: true }, () => {
      // Toplu kopyalamada olay yağmuru olur; 2 saniye topaklayıp tek haber ver.
      clearTimeout(watchDebounce);
      watchDebounce = setTimeout(() => send({ type: 'fsChange', label }), 2000);
    });
    w.on('error', (e) => log('warn', `Watch folder hatası (${label}): ${e.message}`, { dir }));
    watchers.set(label, w);
    log('info', `Watch folder izleniyor: ${label} (${dir})`);
  } catch (e) {
    log('warn', `Watch folder başlatılamadı (${label}): ${e.message}`);
  }
}

function stopWatch(label) {
  const w = watchers.get(label);
  if (w) {
    try { w.close(); } catch (e) { /* zaten kapanmış izleyici */ }
    watchers.delete(label);
  }
}

// ---------- IPC ----------
process.on('message', async (/** @type {WorkerRequest} */ msg) => {
  if (!msg || !msg.type) return;

  if (msg.type === 'configure') {
    cfg = msg.cfg;
    if (cfg.watch) {
      startWatch('main', cfg.mainPath);
      startWatch('local', cfg.localPath);
    }
    send({ type: 'ready' });
    return;
  }

  // Tek klip, talep üzerine (arayüz/API thumbnail isteği). İlerleme yayınlamaz.
  if (msg.type === 'thumb') {
    const item = /** @type {ThumbItem} */ (msg.item);
    const r = await onDemand(() => makeThumb(item));
    if (r && !r.ok) log('warn', `Thumbnail üretilemedi: ${item.srcPath}`, { file: item.srcPath, ffmpeg: r.error }, msg.ctx);
    send({ type: 'thumbResult', jobId: msg.jobId, ok: !!(r && r.ok) });
    return;
  }

  // Tek dosya teknik analizi (ffprobe JSON). Başarısızlığı probeInfo loglar.
  if (msg.type === 'probeInfo') {
    const info = await onDemand(() => probeInfo(msg.filePath, msg.ctx));
    send({ type: 'probeInfoResult', jobId: msg.jobId, info });
    return;
  }

  if (msg.type === 'probeDurations') {
    // [{ key, filePath }]
    const t0 = Date.now();
    const results = [];
    const failures = [];
    await runQueue(msg.items || [], async (it) => {
      const r = await probeDuration(it.filePath);
      if (!r.duration) failures.push({ file: it.filePath, error: r.error });
      results.push({ key: it.key, duration: r.duration });
    }, msg.concurrency || 2, (done, total) => {
      send({ type: 'progress', job: 'probe', done, total });
    }, msg.ctx);
    reportFailures('Süre ölçümü', failures, msg.ctx);
    log('debug', `Süre ölçümü bitti: ${results.length} dosya`, { durMs: Date.now() - t0 }, msg.ctx);
    send({ type: 'probeResult', jobId: msg.jobId, results });
    return;
  }

  if (msg.type === 'thumbs') {
    // [{ key, srcPath, outPath, seekSec, isImage }]
    const t0 = Date.now();
    const okKeys = [];
    const failures = [];
    await runQueue(msg.items || [], async (it) => {
      const r = await makeThumb(it);
      if (r.ok) okKeys.push(it.key);
      else failures.push({ file: it.srcPath, error: r.error });
    }, msg.concurrency || 2, (done, total) => {
      send({ type: 'progress', job: 'thumbs', done, total });
    }, msg.ctx);
    reportFailures('Thumbnail', failures, msg.ctx);
    log('debug', `Thumbnail işi bitti: ${okKeys.length}/${(msg.items || []).length}`, { durMs: Date.now() - t0 }, msg.ctx);
    send({ type: 'thumbsResult', jobId: msg.jobId, okKeys });
    return;
  }

  if (msg.type === 'shutdown') {
    for (const label of Array.from(watchers.keys())) stopWatch(label);
    process.exit(0);
  }
});

// Ana süreç ölürse (çökme, kill -9, Windows'ta taskkill /F) IPC kanalı kapanır.
// Windows alt süreçleri otomatik öldürmediği için işçi kendini kapatır; aksi halde
// yetim kalıp dosya kilitler ve bir sonraki açılışta ikinci işçi başlardı.
process.on('disconnect', () => {
  for (const label of Array.from(watchers.keys())) stopWatch(label);
  process.exit(0);
});

process.on('uncaughtException', (/** @type {Error} */ e) => {
  log('error', `MAM worker hatası: ${e.message}`, { stack: e.stack });
});
process.on('unhandledRejection', (/** @type {any} */ e) => {
  log('error', `MAM worker promise hatası: ${e && e.message ? e.message : e}`, { stack: e && e.stack });
});

send({ type: 'boot' });
