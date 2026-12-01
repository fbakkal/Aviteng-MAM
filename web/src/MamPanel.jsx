import React, { useState, useRef, useEffect, useMemo } from 'react';
import {
  Search, Send, Film, Scissors, Trash2, Info, Tag, Star, RefreshCw,
  Play, Pause, SkipBack, SkipForward, ImageOff, HardDrive, FolderOpen, X, Save,
  RotateCw
} from 'lucide-react';
import { formatName, secToClock, clockToSec } from './utils.js';

// Sunucu her asset tipini (main/local/subclip) doğru fiziksel dosyaya çözer;
// subclip'ler kendi inSec karesini alır. Bu yüzden asset'in kendi id'si yeterli.
function ThumbTile({ asset, selected, onToggle, onOpen }) {
  const [failed, setFailed] = useState(false);
  return (
    <div className={`mam-tile ${selected ? 'selected' : ''} ${asset.isSubclip ? 'subclip' : ''}`} onClick={onToggle} onDoubleClick={onOpen}>
      <div className="mam-thumb">
        {failed ? (
          <div className="mam-thumb-fallback"><ImageOff size={20} /><span>önizleme yok</span></div>
        ) : (
          <img src={`/api/thumb/${asset.id}`} alt="" onError={() => setFailed(true)} loading="lazy" />
        )}
        {asset.duration > 0 && <span className="mam-dur">{secToClock(asset.duration)}</span>}
        <span className="mam-cat">{asset.isSubclip ? 'SUBCLIP' : asset.category}</span>
        {asset.isSubclip && <span className="mam-sub-badge"><Scissors size={9} /></span>}
      </div>
      <div className="mam-tile-name" title={asset.name}>{formatName(asset.name)}</div>
    </div>
  );
}

function ProbeInfo({ assetId }) {
  const [info, setInfo] = useState(null);
  const [err, setErr] = useState(null);

  useEffect(() => {
    let alive = true;
    setInfo(null); setErr(null);
    fetch(`/api/probe/${assetId}`)
      .then((r) => r.json())
      .then((d) => { if (!alive) return; d.ok ? setInfo(d.info) : setErr(d.message); })
      .catch((e) => alive && setErr(e.message));
    return () => { alive = false; };
  }, [assetId]);

  if (err) return <p className="note">{err}</p>;
  if (!info) return <p className="note">Analiz ediliyor...</p>;

  const mb = info.sizeBytes ? (info.sizeBytes / 1024 / 1024).toFixed(1) + ' MB' : '--';
  return (
    <div className="probe-grid">
      <span>Süre</span><b>{info.duration ? secToClock(info.duration) : '--'}</b>
      <span>Boyut</span><b>{mb}</b>
      <span>Konteyner</span><b>{info.container || '--'}</b>
      <span>Bitrate</span><b>{info.bitrate ? Math.round(info.bitrate / 1000) + ' kbps' : '--'}</b>
      <span>Video</span>
      <b>{info.video ? `${info.video.codec} ${info.video.width}x${info.video.height} @ ${info.video.fps || '?'}fps` : 'yok'}</b>
      <span>Pixel</span><b>{info.video ? info.video.pixFmt : '--'}</b>
      <span>Ses</span>
      <b>{info.audio ? `${info.audio.codec} ${info.audio.channels}ch ${info.audio.sampleRate}Hz` : 'yok'}</b>
    </div>
  );
}

// Local klip üzerinde mark in/out ile subclip üretimi
function SubclipEditor({ asset, subclips, send }) {
  const videoRef = useRef(null);
  const [dur, setDur] = useState(asset.duration || 0);
  const [cur, setCur] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [inSec, setInSec] = useState(0);
  const [outSec, setOutSec] = useState(asset.duration || 0);
  const [name, setName] = useState('');
  const [videoErr, setVideoErr] = useState(false);

  useEffect(() => {
    setInSec(0);
    setOutSec(asset.duration || 0);
    setCur(0);
    setName('');
    setVideoErr(false);
  }, [asset.id]);

  const seek = (t) => {
    const v = videoRef.current;
    const clamped = Math.max(0, Math.min(t, dur || asset.duration || 0));
    if (v) v.currentTime = clamped;
    setCur(clamped);
  };

  const togglePlay = () => {
    const v = videoRef.current;
    if (!v) return;
    if (v.paused) { v.play(); setPlaying(true); } else { v.pause(); setPlaying(false); }
  };

  const create = () => {
    send({ type: 'MAM_CREATE_SUBCLIP', parentId: asset.id, inSec, outSec, name });
    setName('');
  };

  const valid = outSec > inSec;

  return (
    <div className="subclip-editor">
      <div className="video-wrap">
        {videoErr ? (
          <div className="video-fallback">
            <ImageOff size={22} />
            <span>Bu dosya tarayıcıda oynatılamıyor (MXF, ProRes, XDCAM gibi biçimler<br />tarayıcı desteklemez; dosya boş da olabilir). Proxy önizleme sonraki sürümde.</span>
          </div>
        ) : (
          <video
            ref={videoRef}
            src={`/api/media/${asset.id}`}
            onLoadedMetadata={(e) => setDur(e.target.duration || asset.duration || 0)}
            onTimeUpdate={(e) => setCur(e.target.currentTime)}
            onPlay={() => setPlaying(true)}
            onPause={() => setPlaying(false)}
            onError={() => setVideoErr(true)}
            controls={false}
          />
        )}
      </div>

      <div className="scrub-wrap">
        <input
          className="scrub"
          type="range"
          min={0}
          max={dur || asset.duration || 1}
          step={0.04}
          value={cur}
          onChange={(e) => seek(Number(e.target.value))}
        />
        <div className="scrub-marks">
          <span className="mark-in" style={{ left: `${dur ? (inSec / dur) * 100 : 0}%` }} />
          <span className="mark-out" style={{ left: `${dur ? (outSec / dur) * 100 : 100}%` }} />
        </div>
      </div>

      <div className="transport">
        <button className="btn" onClick={() => seek(cur - 1)} title="1 sn geri"><SkipBack size={12} /></button>
        <button className="btn" onClick={togglePlay} disabled={videoErr}>
          {playing ? <Pause size={12} /> : <Play size={12} />}
        </button>
        <button className="btn" onClick={() => seek(cur + 1)} title="1 sn ileri"><SkipForward size={12} /></button>
        <span className="tc">{secToClock(cur)} / {secToClock(dur || asset.duration || 0)}</span>
        <div className="spacer" />
        <button className="btn mark-btn in" onClick={() => setInSec(cur)}>MARK IN</button>
        <button className="btn mark-btn out" onClick={() => setOutSec(cur)}>MARK OUT</button>
      </div>

      <div className="inout-row">
        <label>IN
          <input type="text" value={secToClock(inSec)} onChange={(e) => setInSec(clockToSec(e.target.value))} />
        </label>
        <button className="mini" onClick={() => seek(inSec)}>git</button>
        <label>OUT
          <input type="text" value={secToClock(outSec)} onChange={(e) => setOutSec(clockToSec(e.target.value))} />
        </label>
        <button className="mini" onClick={() => seek(outSec)}>git</button>
        <span className={`sub-dur ${valid ? '' : 'bad'}`}>Süre: {valid ? secToClock(outSec - inSec) : 'geçersiz'}</span>
      </div>

      <div className="inout-row">
        <input
          className="sub-name"
          type="text"
          placeholder="Subclip adı (boş bırakılırsa otomatik)"
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        <button className="btn btn-primary" disabled={!valid} onClick={create}>
          <Scissors size={12} /> Subclip Oluştur
        </button>
      </div>

      {subclips.length > 0 && (
        <div className="subclip-list">
          <div className="section-title">Bu klipten üretilen subclipler ({subclips.length})</div>
          {subclips.map((s) => (
            <div key={s.id} className="subclip-row">
              <Film size={11} color="#7FB4EE" />
              <span className="sc-name">{formatName(s.name)}</span>
              <span className="sc-meta">{secToClock(s.inSec)} → {secToClock(s.outSec)} ({secToClock(s.duration)})</span>
              <button onClick={() => seek(s.inSec)} className="mini">git</button>
              <button onClick={() => send({ type: 'MAM_DELETE_SUBCLIP', id: s.id })} className="mini del"><Trash2 size={11} /></button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// EBU Core esinli öneri listeleri (serbest metin de girilebilir)
const GENRES = ['haber', 'dizi', 'belgesel', 'müzik', 'spor', 'reklam', 'film', 'program', 'çocuk', 'eğlence'];
const EDITORIAL_FORMATS = ['program', 'promo', 'jenerik', 'bumper', 'filler', 'trailer', 'reklam', 'altyazı'];
const ATMOSPHERES = ['sakin', 'enerjik', 'dramatik', 'neşeli', 'gergin', 'duygusal', 'nötr'];
const TEMPOS = ['yavaş', 'orta', 'hızlı'];

function MetaEditor({ relPath, meta, send }) {
  const r = meta.rights || {};
  const [m, setM] = useState({});
  useEffect(() => {
    const rr = meta.rights || {};
    setM({
      title: meta.title || '', description: meta.description || '',
      tags: (meta.tags || []).join(', '), rating: meta.rating || 0,
      genre: meta.genre || '', editorialFormat: meta.editorialFormat || '',
      atmosphere: meta.atmosphere || '', tempo: meta.tempo || '',
      series: meta.series || '', episode: meta.episode || '',
      owner: rr.owner || '', validFrom: rr.validFrom || '', validUntil: rr.validUntil || '',
      maxPlays: rr.maxPlays || 0
    });
  }, [relPath]);

  const set = (k, v) => setM((p) => ({ ...p, [k]: v }));

  const save = () => {
    send({
      type: 'MAM_SET_META', relPath,
      patch: {
        title: m.title, description: m.description, rating: m.rating,
        tags: String(m.tags).split(',').map((s) => s.trim()).filter(Boolean),
        genre: m.genre, editorialFormat: m.editorialFormat,
        atmosphere: m.atmosphere, tempo: m.tempo, series: m.series, episode: m.episode,
        rights: { owner: m.owner, validFrom: m.validFrom, validUntil: m.validUntil, maxPlays: Number(m.maxPlays) || 0 }
      }
    });
  };

  const dl = (id, opts) => (<datalist id={id}>{opts.map((o) => <option key={o} value={o} />)}</datalist>);

  return (
    <div className="meta-editor">
      <div className="field">
        <label>Başlık</label>
        <input value={m.title || ''} onChange={(e) => set('title', e.target.value)} placeholder="İnsan-okur başlık (opsiyonel)" />
      </div>

      <div className="meta-grid">
        <div className="field">
          <label>Tür (genre)</label>
          <input list="dl-genre" value={m.genre || ''} onChange={(e) => set('genre', e.target.value)} placeholder="haber, dizi..." />
          {dl('dl-genre', GENRES)}
        </div>
        <div className="field">
          <label>Editöryel Format</label>
          <input list="dl-ef" value={m.editorialFormat || ''} onChange={(e) => set('editorialFormat', e.target.value)} placeholder="program, promo..." />
          {dl('dl-ef', EDITORIAL_FORMATS)}
        </div>
        <div className="field">
          <label>Atmosfer</label>
          <input list="dl-atm" value={m.atmosphere || ''} onChange={(e) => set('atmosphere', e.target.value)} placeholder="sakin, enerjik..." />
          {dl('dl-atm', ATMOSPHERES)}
        </div>
        <div className="field">
          <label>Tempo</label>
          <input list="dl-tempo" value={m.tempo || ''} onChange={(e) => set('tempo', e.target.value)} placeholder="yavaş, orta, hızlı" />
          {dl('dl-tempo', TEMPOS)}
        </div>
        <div className="field">
          <label>Dizi/Program</label>
          <input value={m.series || ''} onChange={(e) => set('series', e.target.value)} placeholder="program adı" />
        </div>
        <div className="field">
          <label>Bölüm</label>
          <input value={m.episode || ''} onChange={(e) => set('episode', e.target.value)} placeholder="S01B05 / bölüm adı" />
        </div>
      </div>

      <div className="field">
        <label><Tag size={10} style={{ verticalAlign: -1 }} /> Etiketler (virgülle)</label>
        <input value={m.tags || ''} onChange={(e) => set('tags', e.target.value)} placeholder="haber, 2026, arşiv" />
      </div>
      <div className="field">
        <label>Açıklama</label>
        <textarea value={m.description || ''} onChange={(e) => set('description', e.target.value)} rows={2} />
      </div>

      <div className="field">
        <label><Star size={10} style={{ verticalAlign: -1 }} /> Puan</label>
        <div className="stars">
          {[1, 2, 3, 4, 5].map((n) => (
            <button key={n} className={`star ${(m.rating || 0) >= n ? 'on' : ''}`} onClick={() => set('rating', n === m.rating ? 0 : n)}>
              <Star size={14} fill={(m.rating || 0) >= n ? 'currentColor' : 'none'} />
            </button>
          ))}
        </div>
      </div>

      <div className="meta-rights">
        <div className="meta-section-label">Yayın Hakları (Rights)</div>
        <div className="meta-grid">
          <div className="field">
            <label>Hak Sahibi</label>
            <input value={m.owner || ''} onChange={(e) => set('owner', e.target.value)} placeholder="stüdyo / dağıtımcı" />
          </div>
          <div className="field">
            <label>Oynatma Limiti</label>
            <input type="number" min="0" value={m.maxPlays || 0} onChange={(e) => set('maxPlays', e.target.value)} placeholder="0 = sınırsız" />
          </div>
          <div className="field">
            <label>Geçerli (başlangıç)</label>
            <input type="date" value={m.validFrom || ''} onChange={(e) => set('validFrom', e.target.value)} />
          </div>
          <div className="field">
            <label>Geçerli (bitiş)</label>
            <input type="date" value={m.validUntil || ''} onChange={(e) => set('validUntil', e.target.value)} />
          </div>
        </div>
        {r.playCount > 0 && <span className="pm-hint">Şimdiye dek yayın: {r.playCount} kez</span>}
      </div>

      <button className="btn btn-primary" onClick={save} style={{ alignSelf: 'flex-start' }}>
        <Save size={12} /> Metadata Kaydet
      </button>
    </div>
  );
}

export default function MamPanel({ state, send, canDelete = false }) {
  const mamStatus = state.mamStatus;
  const [source, setSource] = useState('main'); // main | local
  const [query, setQuery] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [selected, setSelected] = useState(new Set());
  const [openAsset, setOpenAsset] = useState(null);
  const [tab, setTab] = useState('info'); // info | subclip | meta

  // Local'de hem normal klipler hem subclipler görünür (subclip'ler SUBCLIP kategorisinde)
  const list = source === 'main' ? state.mainAssets : state.localAssets;
  const categories = ['ALL', ...Array.from(new Set(list.map((a) => a.category)))];

  const filtered = useMemo(() => {
    const q = query.trim().toLocaleLowerCase('tr-TR');
    return list.filter((a) => {
      if (categoryFilter !== 'ALL' && a.category !== categoryFilter) return false;
      if (!q) return true;
      const meta = state.mamMeta[a.relPath] || {};
      const hay = `${a.name} ${a.category} ${meta.title || ''} ${(meta.tags || []).join(' ')} ${meta.description || ''} ${meta.genre || ''} ${meta.editorialFormat || ''} ${meta.atmosphere || ''} ${meta.series || ''} ${meta.episode || ''}`.toLocaleLowerCase('tr-TR');
      return hay.includes(q);
    });
  }, [list, query, categoryFilter, state.mamMeta]);

  // Büyük arşivde (on binlerce klip) tüm kutucukları tek seferde çizmek tarayıcıyı
  // yavaşlatır: 300'erli parçalar halinde gösterilir. Filtre değişince başa döner.
  const PAGE = 300;
  const [shown, setShown] = useState(PAGE);
  useEffect(() => { setShown(PAGE); }, [source, query, categoryFilter]);

  const toggle = (id) => {
    setSelected((prev) => {
      const n = new Set(prev);
      n.has(id) ? n.delete(id) : n.add(id);
      return n;
    });
  };

  const sendToLocal = () => {
    if (selected.size === 0) return;
    send({ type: 'SEND_TO_LOCAL', ids: Array.from(selected) });
    setSelected(new Set());
  };

  // Açık asset güncel state'ten tazelensin
  const current = openAsset
    ? (source === 'main' ? state.mainAssets : state.localAssets).find((a) => a.id === openAsset.id) || null
    : null;

  const localTwin = current && source === 'main'
    ? state.localAssets.find((a) => a.sourceId === current.id)
    : current;

  const subclipsOf = (parentId) => state.localAssets.filter((a) => a.isSubclip && a.parentId === parentId);

  return (
    <div className="mam-shell">
      {/* üst araç çubuğu */}
      <div className="mam-toolbar">
        <div className="mam-source-tabs">
          <button className={`tab ${source === 'main' ? 'active' : ''}`} onClick={() => { setSource('main'); setSelected(new Set()); setOpenAsset(null); setCategoryFilter('ALL'); }}>
            <HardDrive size={13} /> Ana Depo ({state.mainAssets.length})
          </button>
          <button className={`tab ${source === 'local' ? 'active' : ''}`} onClick={() => { setSource('local'); setSelected(new Set()); setOpenAsset(null); setCategoryFilter('ALL'); }}>
            <FolderOpen size={13} /> Local Depo ({state.localAssets.filter((a) => !a.isSubclip).length})
          </button>
        </div>

        <div className="mam-search">
          <Search size={12} color="#5A6472" />
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="İsim, kategori, etiket veya açıklamada ara..." />
          {query && <button onClick={() => setQuery('')}><X size={11} /></button>}
        </div>

        <div className="spacer" />

        {source === 'main' && (
          <>
            <button className="btn" onClick={() => send({ type: 'MAM_GENERATE_THUMBS' })} title="Eksik thumbnailleri üret">
              <RefreshCw size={12} /> Thumbnail Üret
            </button>
            <button className="btn btn-primary" disabled={selected.size === 0} onClick={sendToLocal}>
              <Send size={12} /> Local Depoya Aktar ({selected.size})
            </button>
          </>
        )}
        {source === 'main' ? (
          <button className="btn" onClick={() => send({ type: 'RESCAN_MAIN' })} title="Ana depo klasörünü diskten yeniden tarar (yeni/silinen dosyaları yakalar)">
            <RefreshCw size={12} /> Ana Depoyu Tara
          </button>
        ) : (
          <button className="btn" onClick={() => send({ type: 'RESCAN_LOCAL' })} title="Local depo diskini yeniden tarar; süre ve thumbnailleri tamamlar, ana depo bağını tazeler">
            <RefreshCw size={12} /> Local Depoyu Tara
          </button>
        )}
        <button className="btn btn-warn" onClick={() => { if (window.confirm('MAM servisi yeniden başlatılsın mı?\n\nKatalog (ana+local+subclip+thumbnail) yeniden kurulur ve arka plan işçisi (worker) yeniden başlatılır.')) send({ type: 'RESTART_MAM' }); }} title="Arka plan işçisini ve katalogu yeniden başlatır (sunucu kapanmaz)">
          <RotateCw size={12} /> MAM Yeniden Başlat
        </button>
      </div>

      {mamStatus && (
        <div className="mam-service-bar">
          <span className={`svc-dot ${mamStatus.running ? 'on' : 'off'}`} />
          <span className="svc-label">MAM Servisi</span>
          <span className="svc-val">
            {mamStatus.running
              ? `ayrı süreçte çalışıyor (pid ${mamStatus.workerPid})`
              : 'çalışmıyor'}
          </span>
          {mamStatus.watch && <span className="svc-tag" title="Klasör değişiklikleri otomatik izleniyor; yeni dosya düşünce depo kendini tazeler">watch folder</span>}
          {mamStatus.progress && (
            <span className="svc-prog" title="Ağır işler ayrı süreçte yürüyor; arayüz ve sunucu etkilenmez">
              {mamStatus.progress.job === 'thumbs' ? 'thumbnail' : 'süre'} üretiliyor:{' '}
              {mamStatus.progress.done}/{mamStatus.progress.total}
            </span>
          )}
          <span className="svc-note">Ağır işler (süre, thumbnail, watch folder) ayrı süreçte çalışır — arayüz donmaz.</span>
        </div>
      )}

      <div className="mam-cats">
        {categories.map((c) => (
          <button key={c} className={`cat-chip ${categoryFilter === c ? 'active' : ''}`} onClick={() => setCategoryFilter(c)}>{c}</button>
        ))}
        <span className="mam-count">{filtered.length > shown ? `${shown} / ${filtered.length}` : filtered.length} öğe</span>
      </div>

      <div className="mam-body">
        <div className="mam-grid">
          {filtered.length === 0 && <p className="asset-empty">Eşleşen öğe yok.</p>}
          {filtered.slice(0, shown).map((a) => (
            <ThumbTile
              key={a.id}
              asset={a}
              selected={selected.has(a.id)}
              onToggle={() => (source === 'main' ? toggle(a.id) : setOpenAsset(a))}
              onOpen={() => setOpenAsset(a)}
            />
          ))}
          {filtered.length > shown && (
            <div className="mam-more">
              <button className="btn" onClick={() => setShown((n) => n + PAGE)}>
                Daha fazla göster ({Math.min(PAGE, filtered.length - shown)} / kalan {filtered.length - shown})
              </button>
              <span className="field-hint">İpucu: arama veya kategori filtresiyle daraltın.</span>
            </div>
          )}
        </div>

        {current && (
          <div className="mam-detail">
            <div className="mam-detail-head">
              <span className="title">{formatName(current.name)}</span>
              <button onClick={() => setOpenAsset(null)}><X size={14} /></button>
            </div>

            <div className="mam-detail-tabs">
              <button className={`modal-tab ${tab === 'info' ? 'active' : ''}`} onClick={() => setTab('info')}><Info size={11} /> Bilgi</button>
              <button className={`modal-tab ${tab === 'meta' ? 'active' : ''}`} onClick={() => setTab('meta')}><Tag size={11} /> Metadata</button>
              <button className={`modal-tab ${tab === 'subclip' ? 'active' : ''}`} onClick={() => setTab('subclip')}><Scissors size={11} /> Subclip</button>
            </div>

            <div className="mam-detail-body">
              {tab === 'info' && (
                <>
                  <div className="detail-thumb">
                    <img src={`/api/thumb/${current.id}`} alt="" onError={(e) => { e.target.style.display = 'none'; }} />
                  </div>
                  <div className="probe-grid">
                    <span>Dosya</span><b>{current.name}</b>
                    <span>Kategori</span><b>{current.category}</b>
                    <span>Yol</span><b className="mono">{current.relPath}</b>
                    <span>Local durumu</span>
                    <b>
                      {source === 'main'
                        ? (localTwin ? (localTwin.transferStatus === 'done' ? 'Local depoda hazır' : localTwin.transferStatus === 'copying' ? 'Yükleniyor...' : 'Hata') : 'Aktarılmadı')
                        : (current.transferStatus === 'done' ? 'Hazır' : current.transferStatus)}
                    </b>
                  </div>
                  <div className="section-title" style={{ marginTop: 10 }}>Teknik Analiz (ffprobe)</div>
                  <ProbeInfo assetId={current.id} />

                  {source === 'local' && !current.isSubclip && state.config.storage.allowDelete && canDelete && (
                    <div className="danger-zone">
                      <button
                        className="btn btn-danger"
                        onClick={() => {
                          if (window.confirm(`"${current.name}" local depodan silinsin mi? Bu işlem geri alınamaz. Ana depo etkilenmez.`)) {
                            send({ type: 'DELETE_LOCAL_ASSET', id: current.id });
                            setOpenAsset(null);
                          }
                        }}
                      >
                        <Trash2 size={12} /> Local Depodan Sil
                      </button>
                      <span className="danger-hint">Fiziksel dosya silinir; ana depodaki orijinal korunur.</span>
                    </div>
                  )}
                </>
              )}

              {tab === 'meta' && (
                <MetaEditor relPath={current.relPath} meta={state.mamMeta[current.relPath] || {}} send={send} />
              )}

              {tab === 'subclip' && (
                current.isSubclip ? (
                  <p className="note">
                    Bu bir subclip ({secToClock(current.inSec)} → {secToClock(current.outSec)}).
                    Yeni subclip, ana klibin kendisinden üretilir.
                  </p>
                ) : localTwin && localTwin.transferStatus === 'done' ? (
                  <SubclipEditor asset={localTwin} subclips={subclipsOf(localTwin.id)} send={send} />
                ) : (
                  <p className="note">
                    Subclip üretmek için klibin önce local depoya aktarılmış olması gerekir.
                    {source === 'main' && ' Yukarıdan seçip "Local Depoya Aktar" deyin.'}
                  </p>
                )
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
