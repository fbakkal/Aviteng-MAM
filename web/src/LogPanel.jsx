import React, { useEffect, useState } from 'react';
import { RefreshCw, Pause, Play, X } from 'lucide-react';

// Log ekranı.
//  - "Canlı": sunucunun bellekteki son kayıtları, 3 sn'de bir yenilenir.
//  - Gün seçilirse o günün log dosyası okunur (saklama süresi kadar geriye).
//  - İşlem kimliğine (ör. 7f3a9c) tıklanınca o işlemin tüm adımları süzülür;
//    kullanıcıların gördüğü "hata kodu" bu kimliktir.
//  - Satıra tıklanınca ek alanlar (dosya, ffmpeg çıktısı, hata ayrıntısı) açılır.
const BASE_KEYS = new Set(['ts', 'time', 'level', 'source', 'message', 'actor', 'reqId']);

export default function LogPanel({ token }) {
  const [logs, setLogs] = useState([]);
  const [days, setDays] = useState([]);
  const [day, setDay] = useState('');           // '' = canlı (bellek)
  const [level, setLevel] = useState('');
  const [source, setSource] = useState('');
  const [q, setQ] = useState('');
  const [reqId, setReqId] = useState('');
  const [live, setLive] = useState(true);
  const [open, setOpen] = useState(null);
  const [err, setErr] = useState(null);

  const load = () => {
    const params = new URLSearchParams({ limit: day ? '2000' : '500' });
    if (level) params.set('level', level);
    if (source) params.set('source', source);
    if (reqId) params.set('reqId', reqId);
    if (q.trim()) params.set('q', q.trim());
    if (day) params.set('day', day);
    fetch('/api/logs?' + params.toString(), { credentials: 'same-origin', headers: token ? { Authorization: 'Bearer ' + token } : {} })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((d) => { setLogs(d.logs || []); setDays(d.days || []); setErr(null); })
      .catch((e) => setErr(`Loglar alınamadı (${e}).`));
  };

  useEffect(() => {
    load();
    if (!live || day) return undefined;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [level, source, reqId, day, live]);

  // Metin araması yazarken her harfte sunucuya gitmesin
  useEffect(() => {
    const t = setTimeout(load, 400);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const rows = logs.slice().reverse();
  const extra = (l) => Object.entries(l).filter(([k]) => !BASE_KEYS.has(k));

  return (
    <div className="log-page">
      <div className="log-toolbar">
        <select value={day} onChange={(e) => { setDay(e.target.value); setOpen(null); }} title="Canlı ya da geçmiş bir gün">
          <option value="">Canlı (son kayıtlar)</option>
          {days.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <select value={level} onChange={(e) => setLevel(e.target.value)}>
          <option value="">Tüm seviyeler</option>
          <option value="info">info ve üstü</option>
          <option value="warn">warn ve üstü</option>
          <option value="error">yalnız error</option>
        </select>
        <select value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">Tüm kaynaklar</option>
          {['mam', 'worker', 'auth', 'api', 'http', 'ws', 'system', 'content'].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <input placeholder="Ara (mesaj, kullanıcı, hata kodu)" value={q} onChange={(e) => setQ(e.target.value)} />
        {reqId && (
          <span className="lg-filter" title="Bu işlemin tüm adımları gösteriliyor">
            işlem {reqId}
            <button onClick={() => setReqId('')} aria-label="İşlem süzgecini kaldır"><X size={11} /></button>
          </span>
        )}
        <div className="spacer" />
        {!day && (
          <button className="btn" onClick={() => setLive(!live)}>{live ? <><Pause size={12} /> Canlı</> : <><Play size={12} /> Durduruldu</>}</button>
        )}
        <button className="btn" onClick={load}><RefreshCw size={12} /> Yenile</button>
      </div>
      {err && <div className="banner banner-error">{err}</div>}
      <div className="log-table">
        {rows.length === 0 && <div className="field-hint" style={{ padding: 16 }}>Kayıt yok.</div>}
        {rows.map((l, i) => {
          const key = `${l.ts}-${i}`;
          const fields = extra(l);
          return (
            <React.Fragment key={key}>
              <div className={`log-row lv-${l.level} ${fields.length ? 'has-extra' : ''}`} onClick={() => fields.length && setOpen(open === key ? null : key)}>
                <span className="lg-ts">{l.ts ? new Date(l.ts).toLocaleString('tr-TR') : '—'}</span>
                <span className="lg-lv">{String(l.level).toUpperCase()}</span>
                <span className="lg-src">{l.source}</span>
                <span className="lg-who">{l.actor || '—'}</span>
                <span className="lg-id">
                  {l.reqId
                    ? <button onClick={(e) => { e.stopPropagation(); setReqId(l.reqId); setQ(''); }} title="Bu işlemin tüm adımlarını göster">{l.reqId}</button>
                    : '—'}
                </span>
                <span className="lg-msg">{l.message}{fields.length ? <span className="lg-more"> ▸</span> : null}</span>
              </div>
              {open === key && (
                <pre className="log-extra">{fields.map(([k, v]) => `${k}: ${typeof v === 'string' ? v : JSON.stringify(v, null, 2)}`).join('\n')}</pre>
              )}
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}
