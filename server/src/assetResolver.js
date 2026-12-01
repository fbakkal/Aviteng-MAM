const { state, pushLog } = require('./state');
const { transferToLocal } = require('./mediaTransfer');

// Ana depodaki bir asseti local depoya çeker (zaten varsa mevcut kaydı döner).
// Transfer arka planda ilerler; local asset kaydının transferStatus alanı
// 'copying' -> 'done' | 'error' olarak güncellenir; arayüz ve REST API bu
// duruma bakarak "Yükleniyor..." gösterir.
function ensureLocalAsset(mainAsset, onProgress) {
  // Zaten local'de var mı? (sourceId ya da relPath eşleşmesi — disk taramasından
  // gelen asset'lerde sourceId olmayabilir)
  const existing = state.localAssets.find(
    (a) => !a.isSubclip && (a.sourceId === mainAsset.id || a.relPath === mainAsset.relPath)
  );
  if (existing) {
    if (existing.transferStatus === 'done' && !existing.sourceId) existing.sourceId = mainAsset.id;
    return existing;
  }

  /** @type {import('./state').Asset} */
  const local = {
    // Kimlik relPath'ten TURETILIR (persistence.localIdFor ile ayni sema).
    // Boylece transferde verilen kimlik ile yeniden baslatmada diskten
    // uretilen kimlik AYNI olur; API istemcilerinin tuttugu kimlik kopmaz.
    id: require('./persistence').localIdFor(mainAsset.relPath),
    sourceId: mainAsset.id,
    name: mainAsset.name,
    category: mainAsset.category,
    duration: mainAsset.duration,
    relPath: mainAsset.relPath,
    transferStatus: 'copying',
    addedAt: Date.now()
  };
  state.localAssets.push(local);

  transferToLocal(mainAsset, state.config.storage.mainPath, state.config.storage.localPath)
    .then((res) => {
      local.transferStatus = res.status;
      pushLog(res.status === 'done' ? 'ok' : 'error', `${mainAsset.name}: ${res.message}`, 'content');
      if (res.status === 'done') {
        try { require('./persistence').saveLocalIndex(); } catch (e) {
          pushLog('error', `Local indeks kaydedilemedi: ${e.message}`, 'content', null, { err: e });
        }
        try { require('./mam').restoreSubclips(); } catch (e) {
          pushLog('error', `Subclip'ler geri yüklenemedi: ${e.message}`, 'content', null, { err: e });
        }
      }
      if (onProgress) onProgress();
    });

  return local;
}

module.exports = { ensureLocalAsset };
