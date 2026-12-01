import React, { useState } from 'react';
import { Database, LogIn, AlertCircle } from 'lucide-react';

export default function Login({ onLogin, error }) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);

  const submit = async () => {
    if (!username.trim() || busy) return;
    setBusy(true);
    await onLogin(username.trim(), password);
    setBusy(false);
  };

  return (
    <div className="login-shell">
      <div className="login-box">
        <div className="login-logo">
          <Database size={28} />
          <div>
            <div className="login-title">PLAYOUT MAM</div>
            <div className="login-sub">Medya Varlık Yönetimi</div>
          </div>
        </div>

        <div className="login-field">
          <label>Kullanıcı Adı</label>
          <input
            autoFocus
            value={username}
            onChange={(e) => setUsername(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            placeholder="admin"
          />
        </div>
        <div className="login-field">
          <label>Parola</label>
          <input
            type="password"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && submit()}
            placeholder="••••••"
          />
        </div>

        {error && <div className="login-error"><AlertCircle size={13} /> {error}</div>}

        <button className="login-btn" onClick={submit} disabled={busy}>
          <LogIn size={14} /> {busy ? 'Giriş yapılıyor...' : 'Giriş Yap'}
        </button>

        <div className="login-hint">İlk kurulum: admin / admin — girişten sonra parolayı değiştirin</div>
      </div>
    </div>
  );
}
