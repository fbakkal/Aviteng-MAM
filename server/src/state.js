const { randomUUID } = require('crypto');
const logger = require('./logger');

// MAM servisinin çalışma anındaki durumu. `config` diskteki config.json'dan
// yüklenir ve Ayarlar panelinden değiştirildiğinde geri yazılır.

/**
 * Katalogdaki bir öğe (ana depo, local depo ya da subclip).
 * @typedef {object} Asset
 * @property {string} id            main-<md5> | local-<md5> | subclip için UUID
 * @property {string} name          dosya adı (subclip: verilen ad)
 * @property {string} category      üst klasör adı (subclip: 'SUBCLIP')
 * @property {string} relPath       '<kategori>/<dosya>' — her platformda '/'
 * @property {number} duration      saniye; bilinmiyorsa 0
 * @property {number} [size]        bayt (ana depo)
 * @property {string|null} [sourceId]      local kopyanın ana depo kimliği
 * @property {'copying'|'done'|'error'} [transferStatus]
 * @property {number} [addedAt]
 * @property {boolean} [hasThumb]
 * @property {boolean} [isSubclip]
 * @property {string} [parentId]
 * @property {string} [parentRelPath]
 * @property {number} [inSec]
 * @property {number} [outSec]
 * @property {number} [createdAt]
 */

/**
 * @typedef {object} MamConfig
 * @property {{port: number, host: string, name: string}} server
 * @property {{ffmpeg: string, ffprobe: string}} paths
 * @property {{mainPath: string, localPath: string, cachePath: string, videoExtensions: string[], imageExtensions: string[], allowDelete: boolean}} storage
 * @property {{watchFolder: boolean, rescanIntervalMin: number, thumbnails: {enabled: boolean, atSec: number, width: number, quality: number}, subclipMinSec: number}} mam
 * @property {{keys: Array<{id: string, name: string, key: string, createdAt: string}>}} api
 * @property {{sessionHours: number, permissionKeys: string[], users: Array<{id: string, username: string, role: string, salt: string, hash: string, algo?: string, permissions: string[]}>}} auth
 * @property {{toFile: boolean, dir: string, level: string, keepInMemory: number, keepDays: number}} logging
 */

const state = {
  /** @type {MamConfig} */
  config: /** @type {any} */ (null),
  /** @type {Asset[]} */
  mainAssets: [],
  /** @type {Asset[]} */
  localAssets: [],
  // MAM metadata: relPath -> { title, genre, editorialFormat, atmosphere, tempo,
  //                            tags[], description, rating, series, episode, rights{} }
  /** @type {Record<string, any>} */
  mamMeta: {}
};

function id() {
  return randomUUID();
}

/**
 * Eski arayüz: pushLog('ok'|'info'|'warn'|'error', mesaj, kaynak, kullanıcı, ekAlanlar).
 * Kullanıcı verilmezse işlem bağlamındaki kullanıcı (logger.runWith) yazılır.
 * @param {string} level
 * @param {string} message
 * @param {string} [source]
 * @param {string|null} [actor]
 * @param {Record<string, unknown>} [fields]
 */
function pushLog(level, message, source, actor, fields) {
  logger.write(level === 'ok' ? 'info' : level, message, source || 'mam', actor || null, fields);
}

module.exports = { state, id, pushLog };
