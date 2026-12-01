// LOGLAMA
//
// Her kayıt tek satırlık JSON'dur (logs/mam-YYYY-MM-DD.log). Satırda zaman, seviye,
// kaynak modül, mesaj, kullanıcı, işlem kimliği (reqId) ve varsa ek alanlar
// (assetId, jobId, durMs, err{message,code,stack} ...) bulunur. Böylece loglar hem
// arayüzdeki Loglar ekranında okunur halde gösterilir hem de araçlarla (jq, grep)
// süzülebilir.
//
// İŞLEM KİMLİĞİ: Her HTTP isteği ve WebSocket komutu 6 haneli bir kimlik alır
// (ör. 7f3a9c). Kimlik AsyncLocalStorage ile o işin içinden yazılan tüm loglara,
// worker işlerine ve (v1.1'de) veritabanı sorgularına kendiliğinden eklenir.
// Kullanıcı hata aldığında ekranda bu kodu görür; logda aranınca olayın tüm
// adımları bulunur.
//
// SAKLAMA: keepDays günden eski log dosyaları açılışta ve 6 saatte bir silinir.
// Bellekte son keepInMemory kayıt tutulur (canlı Loglar ekranı için).

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const readline = require('readline');
const { AsyncLocalStorage } = require('async_hooks');

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };
const FILE_RE = /^mam-(\d{4}-\d{2}-\d{2})\.log$/;

/** @typedef {{ toFile: boolean, dir: string, level: string, keepInMemory: number, keepDays: number }} LogConfig */
/** @typedef {{ reqId?: string, user?: string|null }} LogContext */
/**
 * @typedef {object} LogRecord
 * @property {number} ts
 * @property {string} level
 * @property {string} source
 * @property {string} message
 * @property {string|null} actor
 * @property {string|null} reqId
 * @property {{message: string, code?: string, stack?: string}} [err]
 */

/** @type {LogConfig} */
let cfg = { toFile: true, dir: './logs', level: 'info', keepInMemory: 500, keepDays: 30 };
/** @type {LogRecord[]} */
const memory = [];
/** @type {AsyncLocalStorage<LogContext>} */
const als = new AsyncLocalStorage();
/** @type {NodeJS.Timeout|null} */
let cleanupTimer = null;
let fileErrorReported = false;

/** Kısa, okunabilir işlem kimliği (6 hex). */
function newId() {
  return crypto.randomBytes(3).toString('hex');
}

/**
 * fn'i verilen bağlamla çalıştırır; içinden (asenkron devamlar dahil) yazılan
 * tüm loglar reqId/user alanlarını taşır.
 * @template T
 * @param {LogContext} context
 * @param {() => T} fn
 * @returns {T}
 */
function runWith(context, fn) {
  return als.run({ ...(als.getStore() || {}), ...context }, fn);
}

/** O anki bağlam (yoksa boş nesne). Dönen nesne değiştirilebilir (ör. user eklemek için). */
function context() {
  return als.getStore() || {};
}

/** @param {unknown} e */
function serializeErr(e) {
  if (!e) return undefined;
  if (e instanceof Error) {
    /** @type {{message: string, code?: string, stack?: string}} */
    const out = { message: e.message };
    const code = /** @type {any} */ (e).code;
    if (code) out.code = String(code);
    if (e.stack) out.stack = e.stack.split('\n').slice(0, 15).join('\n');
    return out;
  }
  return { message: String(e) };
}

/** @param {Date} d */
function dayOf(d) {
  // Yerel tarih: dosya sınırı gece yarısı (UTC değil).
  const p = (/** @type {number} */ n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function logDir() {
  return path.resolve(cfg.dir);
}

/** @param {string} day */
function fileFor(day) {
  return path.join(logDir(), `mam-${day}.log`);
}

/**
 * @param {Partial<LogConfig>|undefined} loggingConfig
 */
function configure(loggingConfig) {
  cfg = { ...cfg, ...(loggingConfig || {}) };
  if (!LEVELS[/** @type {keyof typeof LEVELS} */ (cfg.level)]) cfg.level = 'info';
  cfg.keepDays = Math.max(1, Math.floor(Number(cfg.keepDays) || 30));
  if (cfg.toFile) {
    try {
      fs.mkdirSync(logDir(), { recursive: true });
    } catch (e) {
      console.error(`Log klasörü oluşturulamadı: ${logDir()} (${/** @type {Error} */ (e).message})`);
    }
    cleanup();
    if (!cleanupTimer) {
      cleanupTimer = setInterval(cleanup, 6 * 3600 * 1000);
      cleanupTimer.unref();
    }
  }
}

/** keepDays günden eski log dosyalarını siler. Silinen dosya sayısını döner. */
function cleanup() {
  if (!cfg.toFile) return 0;
  let files = [];
  try { files = fs.readdirSync(logDir()); } catch (e) { return 0; /* klasör yoksa silinecek de yok */ }
  const limit = dayOf(new Date(Date.now() - cfg.keepDays * 86400 * 1000));
  let removed = 0;
  for (const f of files) {
    const m = FILE_RE.exec(f);
    if (!m || m[1] >= limit) continue;
    try {
      fs.unlinkSync(path.join(logDir(), f));
      removed++;
    } catch (e) {
      console.error(`Eski log silinemedi: ${f} (${/** @type {Error} */ (e).message})`);
    }
  }
  if (removed > 0) write('info', `${removed} eski log dosyası silindi (saklama: ${cfg.keepDays} gün).`, 'system');
  return removed;
}

/**
 * @param {string} level debug | info | warn | error
 * @param {string} message
 * @param {string} [source] modül/kaynak (mam, auth, api, system, content, worker, http ...)
 * @param {string|null} [actor] kullanıcı; verilmezse bağlamdaki kullanıcı
 * @param {Record<string, unknown>} [fields] ek alanlar; 'err' anahtarı Error olarak serileştirilir
 */
function write(level, message, source = 'system', actor = null, fields) {
  const lv = LEVELS[/** @type {keyof typeof LEVELS} */ (level)] ? level : 'info';
  if (LEVELS[/** @type {keyof typeof LEVELS} */ (lv)] < LEVELS[/** @type {keyof typeof LEVELS} */ (cfg.level)]) return;
  const c = context();
  /** @type {LogRecord & Record<string, unknown>} */
  const rec = {
    ts: Date.now(), level: lv, source: source || 'system', message: String(message),
    actor: actor || c.user || null, reqId: c.reqId || null
  };
  if (fields) {
    for (const [k, v] of Object.entries(fields)) {
      if (v === undefined) continue;
      if (k === 'err') { const se = serializeErr(v); if (se) rec.err = se; } else if (!(k in rec)) rec[k] = v;
    }
  }
  memory.push(rec);
  while (memory.length > (cfg.keepInMemory || 500)) memory.shift();

  if (cfg.toFile) {
    const { ts, ...rest } = rec;
    try {
      fs.appendFileSync(fileFor(dayOf(new Date(ts))), JSON.stringify({ time: new Date(ts).toISOString(), ...rest }) + '\n');
      fileErrorReported = false;
    } catch (e) {
      // Disk dolu / izin yok: logu kaybetme, en azından servis günlüğüne (journald) düşür.
      if (!fileErrorReported) {
        fileErrorReported = true;
        console.error(`Log dosyasına yazılamıyor (${/** @type {Error} */ (e).message}); kayıtlar stderr'e yazılıyor.`);
      }
      console.error(JSON.stringify(rec));
    }
  }
  if (lv === 'error' && !cfg.toFile) console.error(JSON.stringify(rec));
}

/**
 * Bellekteki son kayıtlar (canlı Loglar ekranı).
 * @param {{level?: string, source?: string, q?: string, reqId?: string, limit?: number}} [opts]
 */
function tail({ level, source, q, reqId, limit = 200 } = {}) {
  return filterRecords(memory, { level, source, q, reqId }).slice(-limit);
}

/**
 * @param {Array<Record<string, any>>} list
 * @param {{level?: string, source?: string, q?: string, reqId?: string}} f
 */
function filterRecords(list, { level, source, q, reqId }) {
  let out = list;
  const lvMin = level ? LEVELS[/** @type {keyof typeof LEVELS} */ (level)] || 0 : 0;
  if (lvMin) out = out.filter((r) => (LEVELS[/** @type {keyof typeof LEVELS} */ (r.level)] || 0) >= lvMin);
  if (source) out = out.filter((r) => r.source === source);
  if (reqId) out = out.filter((r) => r.reqId === reqId);
  if (q) {
    const ql = String(q).toLocaleLowerCase('tr-TR');
    out = out.filter((r) => `${r.message} ${r.actor || ''} ${r.reqId || ''} ${r.err ? r.err.message : ''}`.toLocaleLowerCase('tr-TR').includes(ql));
  }
  return out;
}

/**
 * Diskteki bir günün loglarını okur ve süzer (eski günler için Loglar ekranı).
 * 1.0.2 öncesi düz metin satırlar da okunur (message olarak).
 * @param {string} day YYYY-MM-DD
 * @param {{level?: string, source?: string, q?: string, reqId?: string, limit?: number}} [opts]
 * @returns {Promise<Array<Record<string, any>>>}
 */
async function readDay(day, opts = {}) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return [];
  const file = fileFor(day);
  if (!fs.existsSync(file)) return [];
  const limit = Math.min(5000, opts.limit || 500);
  /** @type {Array<Record<string, any>>} */
  const keep = [];
  const rl = readline.createInterface({ input: fs.createReadStream(file, 'utf8'), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    /** @type {Record<string, any>} */
    let rec;
    try {
      const o = JSON.parse(line);
      rec = { ...o, ts: Date.parse(o.time) };
    } catch (e) {
      rec = { ts: 0, level: 'info', source: 'eski', message: line, actor: null, reqId: null };
    }
    if (filterRecords([rec], opts).length) {
      keep.push(rec);
      if (keep.length > limit) keep.shift();
    }
  }
  return keep;
}

/** Diskteki log günleri (yeniden eskiye). */
function listDays() {
  try {
    return fs.readdirSync(logDir()).map((f) => FILE_RE.exec(f)).filter(Boolean)
      .map((m) => /** @type {RegExpExecArray} */ (m)[1]).sort().reverse();
  } catch (e) {
    return []; // klasör henüz yok
  }
}

/** Bir modül için kısa yol: const log = logger.child('mam'); log.warn('...', { assetId }) */
/** @param {string} source */
function child(source) {
  return {
    /** @param {string} m @param {Record<string, unknown>} [f] */
    debug: (m, f) => write('debug', m, source, null, f),
    /** @param {string} m @param {Record<string, unknown>} [f] */
    info: (m, f) => write('info', m, source, null, f),
    /** @param {string} m @param {Record<string, unknown>} [f] */
    warn: (m, f) => write('warn', m, source, null, f),
    /** @param {string} m @param {Record<string, unknown>} [f] */
    error: (m, f) => write('error', m, source, null, f)
  };
}

function getConfig() {
  return { ...cfg, dir: logDir() };
}

module.exports = {
  configure, write, tail, readDay, listDays, cleanup, child, getConfig,
  newId, runWith, context, serializeErr, LEVELS,
  /** @param {string} m @param {string} [s] @param {string|null} [a] @param {Record<string, unknown>} [f] */
  debug: (m, s, a, f) => write('debug', m, s, a, f),
  /** @param {string} m @param {string} [s] @param {string|null} [a] @param {Record<string, unknown>} [f] */
  info: (m, s, a, f) => write('info', m, s, a, f),
  /** @param {string} m @param {string} [s] @param {string|null} [a] @param {Record<string, unknown>} [f] */
  warn: (m, s, a, f) => write('warn', m, s, a, f),
  /** @param {string} m @param {string} [s] @param {string|null} [a] @param {Record<string, unknown>} [f] */
  error: (m, s, a, f) => write('error', m, s, a, f)
};
