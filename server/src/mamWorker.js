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

let cfg = null;           // { ffmpeg, ffprobe, mainPath, localPath, cachePath, thumb:{width,quality,atSec}, watch }
const watchers = new Map();
let watchDebounce = null;

function send(msg) {
  try { if (process.send) process.send(msg); } catch (e) {}
}

function log(level, message) {
  send({ type: 'log', level, message });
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
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) {} finish(0); }, 8000);
    p.stdout.on('data', (d) => { out += d.toString(); });
    p.on('error', () => { clearTimeout(timer); finish(0); });
    p.on('close', () => {
      clearTimeout(timer);
      const v = parseFloat(out.trim());
      finish(Number.isFinite(v) ? Math.round(v) : 0);
    });
  });
}

// ---------- teknik analiz (ffprobe JSON) ----------
function probeInfo(filePath) {
  return new Promise((resolve) => {
    if (!fs.existsSync(filePath)) return resolve(null);
    const bin = (cfg && cfg.ffprobe) || 'ffprobe';
    const p = spawn(bin, ['-v', 'error', '-show_streams', '-show_format', '-of', 'json', filePath]);
    let out = '';
    let done = false;
    const finish = (v) => { if (!done) { done = true; resolve(v); } };
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) {} finish(null); }, 8000);
    p.stdout.on('data', (d) => { out += d.toString(); if (out.length > 4 * 1024 * 1024) { try { p.kill('SIGKILL'); } catch (e) {} } });
    p.on('error', () => { clearTimeout(timer); finish(null); });
    p.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return finish(null);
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
      } catch (e) { finish(null); }
    });
  });
}

// ---------- thumbnail üretimi ----------
// Önce geçici dosyaya yazılır, başarılıysa gerçek ada taşınır: aynı thumbnail'i
// iki iş aynı anda üretse bile yarım/bozuk JPEG hiçbir zaman sunulmaz.
let tmpSeq = 0;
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
    let done = false;
    const finish = (ok) => {
      if (done) return;
      done = true;
      try {
        if (ok) fs.renameSync(tmp, outPath);
        else fs.unlinkSync(tmp);
      } catch (e) { if (ok) ok = fs.existsSync(outPath); }
      resolve(ok);
    };
    const timer = setTimeout(() => { try { p.kill('SIGKILL'); } catch (e) {} finish(false); }, 20000);
    p.on('error', () => { clearTimeout(timer); finish(false); });
    p.on('close', (code) => {
      clearTimeout(timer);
      let ok = false;
      try { ok = code === 0 && fs.statSync(tmp).size > 0; } catch (e) {}
      finish(ok);
    });
  });
}

// Thumbnail üretimi — YEDEKLİ.
// Önemli: yapılandırılan kare saniyesi (atSec) klip süresinden büyükse ffmpeg
// hiç kare üretemez. Jenerik/bumper gibi kısa klipler (2-3 sn) bu yüzden
// thumbnail'siz kalıyordu. Başarısız olursa baştan (0. saniye) yeniden denenir.
async function makeThumb({ srcPath, outPath, seekSec, isImage }) {
  if (fs.existsSync(outPath)) return true;
  try { fs.mkdirSync(path.dirname(outPath), { recursive: true }); } catch (e) {}

  if (await runThumbFfmpeg(srcPath, outPath, seekSec, isImage)) return true;
  if (seekSec > 0) {
    // Kısa klip: ortasını dene, o da olmazsa ilk kare.
    if (await runThumbFfmpeg(srcPath, outPath, seekSec / 2, isImage)) return true;
    if (await runThumbFfmpeg(srcPath, outPath, 0, isImage)) return true;
  }
  return false;
}

// Sınırlı eşzamanlılıkla iş kuyruğu (diski ve CPU'yu boğmamak için).
async function runQueue(items, worker, concurrency, onProgress) {
  const queue = items.slice();
  let done = 0;
  const total = items.length;
  async function runner() {
    while (queue.length) {
      const item = queue.shift();
      try { await worker(item); } catch (e) {}
      done++;
      if (onProgress && (done === total || done % 5 === 0)) onProgress(done, total);
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, total)) }, runner));
  return done;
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
    w.on('error', () => {});
    watchers.set(label, w);
    log('info', `Watch folder izleniyor: ${label} (${dir})`);
  } catch (e) {
    log('warn', `Watch folder başlatılamadı (${label}): ${e.message}`);
  }
}

function stopWatch(label) {
  const w = watchers.get(label);
  if (w) { try { w.close(); } catch (e) {} watchers.delete(label); }
}

// ---------- IPC ----------
process.on('message', async (msg) => {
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
    const ok = await onDemand(() => makeThumb(msg.item));
    send({ type: 'thumbResult', jobId: msg.jobId, ok: !!ok });
    return;
  }

  // Tek dosya teknik analizi (ffprobe JSON).
  if (msg.type === 'probeInfo') {
    const info = await onDemand(() => probeInfo(msg.filePath));
    send({ type: 'probeInfoResult', jobId: msg.jobId, info });
    return;
  }

  if (msg.type === 'probeDurations') {
    // [{ key, filePath }]
    const results = [];
    await runQueue(msg.items, async (it) => {
      const d = await probeDuration(it.filePath);
      results.push({ key: it.key, duration: d });
    }, msg.concurrency || 2, (done, total) => {
      send({ type: 'progress', job: 'probe', done, total });
    });
    send({ type: 'probeResult', jobId: msg.jobId, results });
    return;
  }

  if (msg.type === 'thumbs') {
    // [{ key, srcPath, outPath, seekSec, isImage }]
    const okKeys = [];
    await runQueue(msg.items, async (it) => {
      const ok = await makeThumb(it);
      if (ok) okKeys.push(it.key);
    }, msg.concurrency || 2, (done, total) => {
      send({ type: 'progress', job: 'thumbs', done, total });
    });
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

process.on('uncaughtException', (e) => {
  log('error', `MAM worker hatası: ${e.message}`);
});

send({ type: 'boot' });
