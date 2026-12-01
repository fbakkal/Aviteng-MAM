const fs = require('fs');
const path = require('path');

// Loglama: kayıtlar günlük dosyalara yazılır; son N kayıt bellekte tutulur ve
// arayüzdeki Loglar ekranından (/api/logs) izlenir.
//
// - logs/mam-YYYY-MM-DD.log  : insan-okur satır formatı
// - bellekte son N kayıt          : canlı izleme ekranı için
// - seviye filtresi               : debug < info < warn < error

const LEVELS = { debug: 10, info: 20, warn: 30, error: 40 };

let cfg = { toFile: true, dir: './logs', level: 'info', keepInMemory: 200 };
const memory = []; // { ts, level, message, source }

function configure(loggingConfig) {
  cfg = { ...cfg, ...(loggingConfig || {}) };
  if (cfg.toFile) {
    try { fs.mkdirSync(path.resolve(cfg.dir), { recursive: true }); } catch (e) {}
  }
}

function currentFile() {
  const day = new Date().toISOString().slice(0, 10);
  return path.join(path.resolve(cfg.dir), `mam-${day}.log`);
}

function write(level, message, source = 'system', actor = null) {
  const threshold = LEVELS[cfg.level] || 20;
  if ((LEVELS[level] || 20) < threshold) return;

  const rec = { ts: Date.now(), level, message, source, actor: actor || null };
  memory.push(rec);
  while (memory.length > (cfg.keepInMemory || 200)) memory.shift();

  if (cfg.toFile) {
    const who = actor ? ` <${actor}>` : '';
    const line = `${new Date(rec.ts).toISOString()} [${level.toUpperCase().padEnd(5)}] [${source}]${who} ${message}\n`;
    try { fs.appendFileSync(currentFile(), line); } catch (e) {}
  }
}

// Bellekteki son kayıtlar (log ekranı için). Seviye/kaynağa göre filtrelenebilir.
function tail({ level, source, limit = 200 } = {}) {
  let out = memory;
  if (level) out = out.filter((r) => (LEVELS[r.level] || 0) >= (LEVELS[level] || 0));
  if (source) out = out.filter((r) => r.source === source);
  return out.slice(-limit);
}

module.exports = {
  configure, write, tail,
  debug: (m, s, a) => write('debug', m, s, a),
  info: (m, s, a) => write('info', m, s, a),
  warn: (m, s, a) => write('warn', m, s, a),
  error: (m, s, a) => write('error', m, s, a)
};
