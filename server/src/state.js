const { randomUUID } = require('crypto');

// MAM servisinin çalışma anındaki durumu. `config` diskteki config.json'dan
// yüklenir ve Ayarlar panelinden değiştirildiğinde geri yazılır.
const state = {
  config: null,
  mainAssets: [],   // {id, name, category, duration, relPath, size, mtimeMs}
  localAssets: [],  // {id, name, category, duration, relPath, sourceId, transferStatus, isSubclip?...}
  // MAM metadata: relPath -> { title, genre, editorialFormat, atmosphere, tempo,
  //                            tags[], description, rating, series, episode, rights{} }
  mamMeta: {},
  // O an işlenen WS mesajını gönderen kullanıcı adı (loglara eklenir).
  _actor: null
};

function id() {
  return randomUUID();
}

// pushLog harici logger'a yönlendirir (dosyaya + bellek halkasına yazar).
// Döngüsel bağımlılığı önlemek için logger lazy require edilir.
let _logger = null;
function pushLog(level, message, source, actor) {
  try {
    if (!_logger) _logger = require('./logger');
    _logger.write(level === 'ok' ? 'info' : level, message, source || 'mam', actor || state._actor || null);
  } catch (e) { /* logger henüz hazır değilse sessizce geç */ }
}

module.exports = { state, id, pushLog };
