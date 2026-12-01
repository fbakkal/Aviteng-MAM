import React, { useState, useEffect } from 'react';
import {
  Save, HardDrive, Wrench, Users, KeyRound, Settings2, CheckCircle2, XCircle,
  Trash2, Plus, Copy, Download, Image as ImageIcon
} from 'lucide-react';

const PERMS = [
  { key: 'mam', label: 'MAM', hint: 'Katalog, metadata, local\'e aktarım, subclip' },
  { key: 'mam_delete', label: 'Silme', hint: 'Local depodan fiziksel dosya silme' },
  { key: 'settings', label: 'Ayarlar', hint: 'Ayarlar, kullanıcılar, API anahtarları' }
];

function Status({ ok, okText, badText }) {
  return ok
    ? <span className="st-ok"><CheckCircle2 size={12} /> {okText}</span>
    : <span className="st-bad"><XCircle size={12} /> {badText}</span>;
}

export default function SettingsPanel({ state, send, newApiKey, clearNewApiKey }) {
  const cfg = state.config;
  const rt = state.runtime || {};
  const [tab, setTab] = useState('storage');
  const [f, setF] = useState(null);

  // Form, sunucudan gelen config ile başlatılır (kaydetmeden önce değişiklikler yerelde kalır).
  useEffect(() => {
    setF({
      name: cfg.server.name || '',
      sessionHours: cfg.auth.sessionHours || 12,
      mainPath: cfg.storage.mainPath, localPath: cfg.storage.localPath, cachePath: cfg.storage.cachePath,
      allowDelete: !!cfg.storage.allowDelete,
      videoExtensions: (cfg.storage.videoExtensions || []).join(', '),
      imageExtensions: (cfg.storage.imageExtensions || []).join(', '),
      watchFolder: !!cfg.mam.watchFolder,
      rescanIntervalMin: cfg.mam.rescanIntervalMin || 0,
      thEnabled: !!cfg.mam.thumbnails.enabled, thAtSec: cfg.mam.thumbnails.atSec, thWidth: cfg.mam.thumbnails.width,
      ffmpeg: cfg.paths.ffmpeg, ffprobe: cfg.paths.ffprobe,
      logLevel: (cfg.logging && cfg.logging.level) || 'info',
      logKeepDays: (cfg.logging && cfg.logging.keepDays) || 30
    });
    // yalnızca ilk açılışta; sonraki STATE'ler formu ezmesin
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!f) return null;
  const set = (k, v) => setF((p) => ({ ...p, [k]: v }));
  const list = (s) => String(s).split(',').map((x) => x.trim()).filter(Boolean);

  const save = () => {
    send({
      type: 'SAVE_SETTINGS',
      patch: {
        server: { name: f.name },
        auth: { sessionHours: Number(f.sessionHours) },
        logging: { level: f.logLevel, keepDays: Number(f.logKeepDays) },
        storage: {
          mainPath: f.mainPath, localPath: f.localPath, cachePath: f.cachePath, allowDelete: f.allowDelete,
          videoExtensions: list(f.videoExtensions), imageExtensions: list(f.imageExtensions)
        },
        mam: {
          watchFolder: f.watchFolder, rescanIntervalMin: Number(f.rescanIntervalMin),
          thumbnails: { enabled: f.thEnabled, atSec: Number(f.thAtSec), width: Number(f.thWidth) }
        },
        paths: { ffmpeg: f.ffmpeg, ffprobe: f.ffprobe }
      }
    });
  };

  const st = rt.storage || {};
  const tools = rt.tools || {};

  return (
    <div className="settings-page">
      <div className="settings-nav">
        {[['storage', 'Depolar', HardDrive], ['mam', 'MAM', ImageIcon], ['tools', 'ffmpeg', Wrench],
          ['general', 'Genel', Settings2], ['users', 'Kullanıcılar', Users], ['api', 'API Anahtarları', KeyRound]]
          .map(([k, label, Icon]) => (
            <button key={k} className={`settings-nav-item ${tab === k ? 'active' : ''}`} onClick={() => setTab(k)}>
              <Icon size={13} /> {label}
            </button>
          ))}
      </div>

      <div className="settings-main">
        {tab === 'storage' && (
          <section>
            <div className="section-title">Depolar</div>
            <p className="note">Yolları <b>VM'nin gördüğü şekilde</b> yazın. Windows: <code>D:\arsiv</code> veya <code>\\nas\arsiv</code> · Linux: <code>/mnt/arsiv</code>. Kaydedince katalog yeni yollarla yeniden kurulur.</p>
            <div className="field">
              <label>Ana Depo (arşiv) — alt klasörler kategori olur</label>
              <input value={f.mainPath} onChange={(e) => set('mainPath', e.target.value)} />
              <div className="st-line">
                <Status ok={st.main && st.main.exists} okText="erişilebilir" badText="erişilemiyor (ağ paylaşımı bağlı mı?)" />
                {st.main && st.main.exists && <Status ok={st.main.readable} okText="okunabilir" badText="okuma izni yok" />}
              </div>
            </div>
            <div className="field">
              <label>Local Depo — yayına hazırlanan kopyalar (hızlı disk önerilir)</label>
              <input value={f.localPath} onChange={(e) => set('localPath', e.target.value)} />
              <div className="st-line"><Status ok={st.local && st.local.writable} okText="yazılabilir" badText="yazılamıyor" /></div>
            </div>
            <div className="field">
              <label>Cache — thumbnail, indeks, metadata</label>
              <input value={f.cachePath} onChange={(e) => set('cachePath', e.target.value)} />
              <div className="st-line"><Status ok={st.cache && st.cache.writable} okText="yazılabilir" badText="yazılamıyor" /></div>
            </div>
            <div className="grid2">
              <div className="field">
                <label>Video uzantıları</label>
                <input value={f.videoExtensions} onChange={(e) => set('videoExtensions', e.target.value)} />
              </div>
              <div className="field">
                <label>Görsel uzantıları</label>
                <input value={f.imageExtensions} onChange={(e) => set('imageExtensions', e.target.value)} />
              </div>
            </div>
            <label className="check-row">
              <input type="checkbox" checked={f.allowDelete} onChange={(e) => set('allowDelete', e.target.checked)} />
              Local depodan silmeye izin ver (yalnızca "Silme" yetkisi olan kullanıcılar; ana depo asla silinmez)
            </label>
          </section>
        )}

        {tab === 'mam' && (
          <section>
            <div className="section-title">MAM Davranışı</div>
            <label className="check-row">
              <input type="checkbox" checked={f.watchFolder} onChange={(e) => set('watchFolder', e.target.checked)} />
              Watch folder — klasöre yeni dosya düşünce depo kendini otomatik tazeler
            </label>
            <div className="field">
              <label>Periyodik ana depo taraması (dakika, 0 = kapalı)</label>
              <input type="number" min="0" value={f.rescanIntervalMin} onChange={(e) => set('rescanIntervalMin', e.target.value)} />
              <span className="field-hint">Ana depo bir ağ paylaşımıysa (SMB/NFS) watch folder olayları gelmeyebilir; bu durumda 10–30 dk önerilir.</span>
            </div>
            <div className="section-title" style={{ marginTop: 18 }}>Thumbnail</div>
            <label className="check-row">
              <input type="checkbox" checked={f.thEnabled} onChange={(e) => set('thEnabled', e.target.checked)} />
              Thumbnail üret (ayrı worker sürecinde)
            </label>
            <div className="grid2">
              <div className="field">
                <label>Kare saniyesi</label>
                <input type="number" min="0" value={f.thAtSec} onChange={(e) => set('thAtSec', e.target.value)} />
                <span className="field-hint">Klip bundan kısaysa otomatik daha erken kare alınır.</span>
              </div>
              <div className="field">
                <label>Genişlik (px)</label>
                <input type="number" min="64" max="1920" value={f.thWidth} onChange={(e) => set('thWidth', e.target.value)} />
              </div>
            </div>
          </section>
        )}

        {tab === 'tools' && (
          <section>
            <div className="section-title">ffmpeg / ffprobe</div>
            <p className="note">PATH'te tanımlıysa sadece <code>ffmpeg</code> yeterli. Değilse tam yol yazın (ör. <code>C:\playout-mam\runtime\ffmpeg\bin\ffmpeg.exe</code>).</p>
            <div className="field">
              <label>ffmpeg (thumbnail üretimi)</label>
              <input value={f.ffmpeg} onChange={(e) => set('ffmpeg', e.target.value)} />
              <div className="st-line">
                <Status ok={tools.ffmpeg && tools.ffmpeg.ok} okText={(tools.ffmpeg && tools.ffmpeg.version) || 'çalışıyor'} badText={`çalıştırılamadı${tools.ffmpeg && tools.ffmpeg.error ? ': ' + tools.ffmpeg.error : ''}`} />
              </div>
            </div>
            <div className="field">
              <label>ffprobe (süre ve teknik bilgi)</label>
              <input value={f.ffprobe} onChange={(e) => set('ffprobe', e.target.value)} />
              <div className="st-line">
                <Status ok={tools.ffprobe && tools.ffprobe.ok} okText={(tools.ffprobe && tools.ffprobe.version) || 'çalışıyor'} badText={`çalıştırılamadı${tools.ffprobe && tools.ffprobe.error ? ': ' + tools.ffprobe.error : ''}`} />
              </div>
            </div>
          </section>
        )}

        {tab === 'general' && (
          <section>
            <div className="section-title">Genel</div>
            <div className="field">
              <label>Sunucu adı (başlıkta görünür)</label>
              <input value={f.name} onChange={(e) => set('name', e.target.value)} />
            </div>
            <div className="field">
              <label>Oturum süresi (saat)</label>
              <input type="number" min="1" max="720" value={f.sessionHours} onChange={(e) => set('sessionHours', e.target.value)} />
            </div>

            <div className="section-title" style={{ marginTop: 18 }}>Loglama</div>
            <div className="field">
              <label>Log seviyesi</label>
              <select value={f.logLevel} onChange={(e) => set('logLevel', e.target.value)}>
                <option value="error">error — yalnız hatalar</option>
                <option value="warn">warn — hatalar ve uyarılar</option>
                <option value="info">info — normal (önerilen)</option>
                <option value="debug">debug — ayrıntılı (sorun ararken, geçici)</option>
              </select>
              <span className="field-hint">Sorun ararken debug'a alın, bulunca info'ya geri dönün; debug günlük log boyutunu birkaç kat artırır.</span>
            </div>
            <div className="field">
              <label>Log saklama süresi (gün)</label>
              <input type="number" min="1" max="3650" value={f.logKeepDays} onChange={(e) => set('logKeepDays', e.target.value)} />
              <span className="field-hint">Bu günden eski log dosyaları otomatik silinir. Log klasörü: <code>{cfg.logging && cfg.logging.dir}</code></span>
            </div>
            <div className="field">
              <label>Tanı paketi</label>
              <div><a className="btn" href="/api/diagnostics" download><Download size={12} /> Tanı paketi indir</a></div>
              <span className="field-hint">Destek için tek dosya: sürüm, sistem bilgisi, son 3 günün logu ve parolaları/anahtarları gizlenmiş ayarlar.</span>
            </div>

            <p className="note">Port ve dinlenen adres güvenlik nedeniyle yalnızca <code>config.json</code> dosyasından değişir (şu an: port <b>{cfg.server.port}</b>, adres <b>{cfg.server.host}</b>). Değiştirdikten sonra servisi yeniden başlatın.</p>
          </section>
        )}

        {tab === 'users' && <UsersTab cfg={cfg} send={send} />}
        {tab === 'api' && <ApiTab cfg={cfg} send={send} newApiKey={newApiKey} clearNewApiKey={clearNewApiKey} />}

        {['storage', 'mam', 'tools', 'general'].includes(tab) && (
          <div className="settings-foot">
            <button className="btn btn-primary" onClick={save}><Save size={13} /> Kaydet ve Uygula</button>
            <span className="field-hint">Kaydedince MAM servisi yeni ayarlarla yeniden başlar (sunucu kapanmaz).</span>
          </div>
        )}
      </div>
    </div>
  );
}

function UsersTab({ cfg, send }) {
  const [form, setForm] = useState({ username: '', password: '', role: 'operator', permissions: ['mam'] });
  const [pw, setPw] = useState({});
  const users = cfg.auth.users || [];

  const togglePerm = (p) => setForm((x) => ({
    ...x, permissions: x.permissions.includes(p) ? x.permissions.filter((y) => y !== p) : [...x.permissions, p]
  }));

  const create = () => {
    if (!form.username.trim() || form.password.length < 6) { window.alert('Kullanıcı adı ve en az 6 karakterlik parola girin.'); return; }
    send({ type: 'CREATE_USER', user: { ...form, username: form.username.trim() } });
    setForm({ username: '', password: '', role: 'operator', permissions: ['mam'] });
  };

  return (
    <section>
      <div className="section-title">Kullanıcılar</div>
      <div className="user-list">
        {users.map((u) => (
          <div key={u.id} className="user-row">
            <div className="user-row-info">
              <b>{u.username}</b> <span className="mode-tag">{u.role}</span>
              <div className="perm-chips">
                {u.role === 'admin'
                  ? <span className="perm-chip on">tüm yetkiler</span>
                  : PERMS.map((p) => (
                    <button key={p.key} className={`perm-chip ${(u.permissions || []).includes(p.key) ? 'on' : ''}`} title={p.hint}
                      onClick={() => {
                        const cur = u.permissions || [];
                        const next = cur.includes(p.key) ? cur.filter((x) => x !== p.key) : [...cur, p.key];
                        send({ type: 'UPDATE_USER', user: { id: u.id, permissions: next } });
                      }}>{p.label}</button>
                  ))}
              </div>
            </div>
            <div className="user-row-actions">
              <input type="password" placeholder="yeni parola" value={pw[u.id] || ''} onChange={(e) => setPw({ ...pw, [u.id]: e.target.value })} />
              <button className="btn" onClick={() => {
                if ((pw[u.id] || '').length < 6) { window.alert('Parola en az 6 karakter olmalı.'); return; }
                send({ type: 'UPDATE_USER', user: { id: u.id, password: pw[u.id] } });
                setPw({ ...pw, [u.id]: '' });
              }}>Parola Değiştir</button>
              <button className="btn btn-danger" onClick={() => { if (window.confirm(`${u.username} silinsin mi?`)) send({ type: 'DELETE_USER', id: u.id }); }}><Trash2 size={12} /></button>
            </div>
          </div>
        ))}
      </div>

      <div className="section-title" style={{ marginTop: 18 }}>Yeni Kullanıcı</div>
      <div className="grid3">
        <div className="field"><label>Kullanıcı adı</label><input value={form.username} onChange={(e) => setForm({ ...form, username: e.target.value })} /></div>
        <div className="field"><label>Parola (min 6)</label><input type="password" value={form.password} onChange={(e) => setForm({ ...form, password: e.target.value })} /></div>
        <div className="field"><label>Rol</label>
          <select value={form.role} onChange={(e) => setForm({ ...form, role: e.target.value })}>
            <option value="operator">operator</option>
            <option value="admin">admin (tüm yetkiler)</option>
          </select>
        </div>
      </div>
      {form.role !== 'admin' && (
        <div className="perm-chips" style={{ marginBottom: 10 }}>
          {PERMS.map((p) => (
            <button key={p.key} className={`perm-chip ${form.permissions.includes(p.key) ? 'on' : ''}`} title={p.hint} onClick={() => togglePerm(p.key)}>{p.label}</button>
          ))}
        </div>
      )}
      <button className="btn btn-primary" onClick={create}><Plus size={12} /> Kullanıcı Ekle</button>
    </section>
  );
}

function ApiTab({ cfg, send, newApiKey, clearNewApiKey }) {
  const [name, setName] = useState('');
  const keys = cfg.api.keys || [];
  const host = window.location.host;

  return (
    <section>
      <div className="section-title">API Anahtarları</div>
      <p className="note">Başka sistemlerin (ör. playout sunucusu) MAM'ı ağdan sorgulaması için. İstekte <code>X-API-Key</code> başlığı gönderilir. Anahtar <b>yalnızca oluşturulduğunda bir kez</b> gösterilir; kaybederseniz silip yenisini üretin.</p>

      {newApiKey && (
        <div className="apikey-reveal">
          <div><b>{newApiKey.name}</b> için yeni anahtar — şimdi kopyalayın:</div>
          <code>{newApiKey.key}</code>
          <div className="hrow">
            <button className="btn btn-primary" onClick={() => { navigator.clipboard && navigator.clipboard.writeText(newApiKey.key); }}><Copy size={12} /> Kopyala</button>
            <button className="btn" onClick={clearNewApiKey}>Kopyaladım, kapat</button>
          </div>
        </div>
      )}

      <div className="user-list">
        {keys.length === 0 && <div className="field-hint">Henüz anahtar yok.</div>}
        {keys.map((k) => (
          <div key={k.id} className="user-row">
            <div className="user-row-info"><b>{k.name}</b> <span className="field-hint">{k.masked} · {new Date(k.createdAt).toLocaleString('tr-TR')}</span></div>
            <button className="btn btn-danger" onClick={() => { if (window.confirm(`"${k.name}" anahtarı iptal edilsin mi? Bu anahtarı kullanan sistemler erişimi kaybeder.`)) send({ type: 'DELETE_API_KEY', id: k.id }); }}><Trash2 size={12} /> İptal Et</button>
          </div>
        ))}
      </div>

      <div className="hrow" style={{ marginTop: 12 }}>
        <input className="apikey-name" placeholder="Anahtar adı (ör. Playout-1)" value={name} onChange={(e) => setName(e.target.value)} />
        <button className="btn btn-primary" onClick={() => { send({ type: 'CREATE_API_KEY', name: name.trim() || 'Entegrasyon' }); setName(''); }}><Plus size={12} /> Anahtar Oluştur</button>
      </div>

      <div className="section-title" style={{ marginTop: 18 }}>Örnek kullanım</div>
      <pre className="api-example">{`curl -H "X-API-Key: <ANAHTAR>" "http://${host}/api/v1/assets?source=local&q=haber"
curl -H "X-API-Key: <ANAHTAR>" -X POST "http://${host}/api/v1/assets/<ID>/transfer"`}</pre>
      <span className="field-hint">Tüm uçlar için kurulum klasöründeki API.md dosyasına bakın.</span>
    </section>
  );
}
