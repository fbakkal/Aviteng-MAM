import { useState, useEffect, useCallback } from 'react';

// Oturum: sunucu girişte HttpOnly çerez verir (thumbnail/önizleme/WebSocket bununla
// yetkilendirilir). Token ayrıca localStorage'da tutulur; açılışta /api/me ile doğrulanır.
const KEY = 'mam_token';

export function useAuth() {
  const [user, setUser] = useState(null);
  const [checking, setChecking] = useState(true);
  const [error, setError] = useState(null);
  const [defaultPassword, setDefaultPassword] = useState(false);

  useEffect(() => {
    const token = localStorage.getItem(KEY);
    fetch('/api/me', { headers: token ? { Authorization: 'Bearer ' + token } : {}, credentials: 'same-origin' })
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((d) => setUser(d.user))
      .catch(() => localStorage.removeItem(KEY))
      .finally(() => setChecking(false));
  }, []);

  const login = useCallback(async (username, password) => {
    setError(null);
    try {
      const r = await fetch('/api/login', {
        method: 'POST', credentials: 'same-origin',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password })
      });
      const d = await r.json();
      if (!d.ok) { setError(d.message || 'Giriş başarısız.'); return false; }
      localStorage.setItem(KEY, d.token);
      setDefaultPassword(!!d.defaultPassword);
      setUser(d.user);
      return true;
    } catch (e) {
      setError('Sunucuya ulaşılamadı.');
      return false;
    }
  }, []);

  const logout = useCallback(() => {
    const token = localStorage.getItem(KEY);
    fetch('/api/logout', { method: 'POST', credentials: 'same-origin', headers: token ? { Authorization: 'Bearer ' + token } : {} }).catch(() => {});
    localStorage.removeItem(KEY);
    setUser(null);
    setDefaultPassword(false);
  }, []);

  // Oturum sunucuda düştüyse (süre doldu / sunucu yeniden başladı)
  const expire = useCallback(() => {
    localStorage.removeItem(KEY);
    setUser(null);
    setError('Oturum süresi doldu, tekrar giriş yapın.');
  }, []);

  const can = useCallback((perm) => {
    if (!user) return false;
    if (user.role === 'admin') return true;
    return (user.permissions || []).includes(perm);
  }, [user]);

  const token = () => localStorage.getItem(KEY) || '';

  return { user, checking, error, login, logout, expire, can, token, defaultPassword, clearDefaultWarning: () => setDefaultPassword(false) };
}
