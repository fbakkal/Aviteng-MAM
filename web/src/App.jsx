import React, { useState, useCallback } from 'react';
import {
  Database, HardDrive, FileText, Settings as SettingsIcon, BookOpen, LogOut, User as UserIcon,
  AlertTriangle, X
} from 'lucide-react';
import { useAuth } from './useAuth.js';
import { useSocket } from './useSocket.js';
import Login from './Login.jsx';
import MamPanel from './MamPanel.jsx';
import SettingsPanel from './SettingsPanel.jsx';
import LogPanel from './LogPanel.jsx';
import HelpPanel from './HelpPanel.jsx';

export default function App() {
  const auth = useAuth();
  const { user, checking, can } = auth;
  const [view, setView] = useState('mam');
  const [helpOpen, setHelpOpen] = useState(false);
  const [toasts, setToasts] = useState([]);
  const [newApiKey, setNewApiKey] = useState(null);

  const pushToast = useCallback((level, message) => {
    const tid = Math.random().toString(36).slice(2);
    setToasts((t) => [...t.slice(-3), { id: tid, level, message }]);
    setTimeout(() => setToasts((t) => t.filter((x) => x.id !== tid)), level === 'error' ? 7000 : 4000);
  }, []);

  const { state, connected, send } = useSocket({
    enabled: !!user,
    onExpired: auth.expire,
    onNotice: (m) => pushToast(m.level, m.message),
    onApiKey: (m) => setNewApiKey({ name: m.name, key: m.key })
  });

  if (checking) return <div className="app-shell"><div className="disconnected-banner">Oturum kontrol ediliyor...</div></div>;
  if (!user) return <Login onLogin={auth.login} error={auth.error} />;
  if (!state) return <div className="app-shell"><div className="disconnected-banner">MAM sunucusuna bağlanılıyor...</div></div>;

  const rt = state.runtime || {};
  const st = rt.storage || {};
  const tools = rt.tools || {};
  const ms = state.mamStatus || {};
  const tr = ms.transfer || {};
  const warnings = [];
  if (auth.defaultPassword) warnings.push({ key: 'pw', text: 'Varsayılan parolayla giriş yaptınız. Güvenlik için hemen değiştirin (Ayarlar > Kullanıcılar).', dismiss: auth.clearDefaultWarning });
  if (tools.ffmpeg && !tools.ffmpeg.ok) warnings.push({ key: 'ff', text: `ffmpeg çalıştırılamıyor (${tools.ffmpeg.error}). Thumbnail üretilemez — Ayarlar > ffmpeg.` });
  if (tools.ffprobe && !tools.ffprobe.ok) warnings.push({ key: 'fp', text: `ffprobe çalıştırılamıyor (${tools.ffprobe.error}). Süreler okunamaz — Ayarlar > ffmpeg.` });
  if (st.main && !st.main.exists) warnings.push({ key: 'main', text: `Ana depoya erişilemiyor: ${st.main.path} — ağ paylaşımı bağlı mı?` });
  if (st.local && !st.local.writable) warnings.push({ key: 'local', text: `Local depoya yazılamıyor: ${st.local.path}` });

  const localCount = state.localAssets.filter((a) => !a.isSubclip).length;

  return (
    <div className="app-shell">
      <header className="header">
        <div className="brand">
          <Database size={18} />
          PLAYOUT MAM
          <span className={`conn-dot ${connected ? 'online' : 'offline'}`} title={connected ? 'Bağlı' : 'Bağlantı yok'} />
          <span className="server-name">{state.config.server.name}</span>
        </div>

        <div className="view-switch">
          <button className={view === 'mam' ? 'active' : ''} onClick={() => setView('mam')}><HardDrive size={12} /> Medya</button>
          <button className={view === 'logs' ? 'active' : ''} onClick={() => setView('logs')}><FileText size={12} /> Loglar</button>
          {can('settings') && (
            <button className={view === 'settings' ? 'active' : ''} onClick={() => setView('settings')}><SettingsIcon size={12} /> Ayarlar</button>
          )}
        </div>

        <div className="hdr-stats">
          <span title="Ana depodaki klip sayısı">Ana <b>{state.mainAssets.length}</b></span>
          <span title="Local depodaki klip sayısı">Local <b>{localCount}</b></span>
          <span title="Arka plan işçisi (süre/thumbnail/watch folder)" className={ms.running ? 'ok' : 'bad'}>Worker <b>{ms.running ? 'aktif' : 'kapalı'}</b></span>
          {(tr.running > 0 || tr.queued > 0) && <span className="busy" title="Local depoya kopyalanan / sırada bekleyen">Aktarım <b>{tr.running}</b>+{tr.queued}</span>}
          {ms.progress && <span className="busy">{ms.progress.job === 'thumbs' ? 'Thumbnail' : 'Süre'} <b>{ms.progress.done}/{ms.progress.total}</b></span>}
        </div>

        <div className="spacer" />
        <button className="btn" onClick={() => setHelpOpen(true)}><BookOpen size={14} /> Kılavuz</button>
        <div className="user-chip" title={`${user.username} (${user.role})`}>
          <UserIcon size={12} /> {user.username}
          <button onClick={auth.logout} title="Çıkış"><LogOut size={12} /></button>
        </div>
      </header>

      {!connected && <div className="disconnected-banner">Sunucu bağlantısı koptu, yeniden bağlanılıyor...</div>}
      {warnings.map((w) => (
        <div key={w.key} className="banner banner-warn">
          <AlertTriangle size={13} /> {w.text}
          {w.dismiss && <button className="banner-x" onClick={w.dismiss}><X size={12} /></button>}
        </div>
      ))}

      <div className="app-main">
        {view === 'mam' && <MamPanel state={state} send={send} canDelete={can('mam_delete')} />}
        {view === 'logs' && <LogPanel token={auth.token()} />}
        {view === 'settings' && can('settings') && (
          <SettingsPanel state={state} send={send} newApiKey={newApiKey} clearNewApiKey={() => setNewApiKey(null)} />
        )}
      </div>

      {helpOpen && <HelpPanel onClose={() => setHelpOpen(false)} />}

      <div className="toasts">
        {toasts.map((t) => <div key={t.id} className={`toast toast-${t.level}`}>{t.message}</div>)}
      </div>
    </div>
  );
}
