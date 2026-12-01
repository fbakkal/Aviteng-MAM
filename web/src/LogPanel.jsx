import React, { useEffect, useState } from 'react';
import { RefreshCw, Pause, Play } from 'lucide-react';

// Canlı log ekranı: kim, ne zaman, ne yaptı. 3 sn'de bir yenilenir.
export default function LogPanel({ token }) {
  const [logs, setLogs] = useState([]);
  const [level, setLevel] = useState('');
  const [source, setSource] = useState('');
  const [q, setQ] = useState('');
  const [live, setLive] = useState(true);
  const [err, setErr] = useState(null);

  const load = () => {
    const params = new URLSearchParams({ limit: '500' });
    if (level) params.set('level', level);
    if (source) params.set('source', source);
    fetch('/api/logs?' + params.toString(), { credentials: 'same-origin', headers: token ? { Authorization: 'Bearer ' + token } : {} })
      .then((r) => (r.ok ? r.json() : Promise.reject(r.status)))
      .then((d) => { setLogs(d.logs || []); setErr(null); })
      .catch((e) => setErr(`Loglar alınamadı (${e}).`));
  };

  useEffect(() => {
    load();
    if (!live) return undefined;
    const t = setInterval(load, 3000);
    return () => clearInterval(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [level, source, live]);

  const ql = q.toLocaleLowerCase('tr-TR');
  const rows = logs.slice().reverse().filter((l) => !ql || `${l.message} ${l.actor || ''}`.toLocaleLowerCase('tr-TR').includes(ql));

  return (
    <div className="log-page">
      <div className="log-toolbar">
        <select value={level} onChange={(e) => setLevel(e.target.value)}>
          <option value="">Tüm seviyeler</option>
          <option value="info">info ve üstü</option>
          <option value="warn">warn ve üstü</option>
          <option value="error">yalnız error</option>
        </select>
        <select value={source} onChange={(e) => setSource(e.target.value)}>
          <option value="">Tüm kaynaklar</option>
          {['mam', 'auth', 'api', 'system', 'content'].map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <input placeholder="Ara (mesaj / kullanıcı)" value={q} onChange={(e) => setQ(e.target.value)} />
        <div className="spacer" />
        <button className="btn" onClick={() => setLive(!live)}>{live ? <><Pause size={12} /> Canlı</> : <><Play size={12} /> Durduruldu</>}</button>
        <button className="btn" onClick={load}><RefreshCw size={12} /> Yenile</button>
      </div>
      {err && <div className="banner banner-error">{err}</div>}
      <div className="log-table">
        {rows.length === 0 && <div className="field-hint" style={{ padding: 16 }}>Kayıt yok.</div>}
        {rows.map((l, i) => (
          <div key={i} className={`log-row lv-${l.level}`}>
            <span className="lg-ts">{new Date(l.ts).toLocaleString('tr-TR')}</span>
            <span className="lg-lv">{String(l.level).toUpperCase()}</span>
            <span className="lg-src">{l.source}</span>
            <span className="lg-who">{l.actor || '—'}</span>
            <span className="lg-msg">{l.message}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
