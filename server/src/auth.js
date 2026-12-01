const crypto = require('crypto');
const { state } = require('./state');
const configModule = require('./config');

// Kimlik doğrulama:
// - Parolalar düz metin saklanmaz: scrypt(parola, salt) tutulur (eski sha256
//   kayıtları ilk başarılı girişte scrypt'e yükseltilir).
// - Oturumlar bellekte token->{userId, expires} olarak tutulur (yeniden
//   başlatmada oturumlar düşer).
// - Yetki: permissions dizisi (mam / mam_delete / settings). admin rolü her
//   zaman tümüne sahiptir.

const sessions = new Map(); // token -> { userId, username, role, permissions, expires }

// Parola özeti: scrypt (yavaş, kaba kuvvete dayanıklı). Eski sha256 kayıtları
// okunabilir; başarılı girişte otomatik scrypt'e yükseltilir.
function hashPassword(salt, password, algo = 'scrypt') {
  if (algo === 'sha256') {
    return crypto.createHash('sha256').update(String(salt) + String(password)).digest('hex');
  }
  return crypto.scryptSync(String(password), String(salt), 32).toString('hex');
}

function safeEqual(a, b) {
  const x = Buffer.from(String(a), 'hex');
  const y = Buffer.from(String(b), 'hex');
  return x.length === y.length && x.length > 0 && crypto.timingSafeEqual(x, y);
}

// Kaba kuvvet koruması: anahtar (IP) başına hatalı deneme sayacı.
const failures = new Map(); // key -> { count, until }
const MAX_FAILS = 5;
const LOCK_MS = 60 * 1000;

function isLocked(key) {
  const f = failures.get(key);
  return !!(f && f.until && Date.now() < f.until);
}
function noteFailure(key) {
  const f = failures.get(key) || { count: 0, until: 0 };
  f.count += 1;
  if (f.count >= MAX_FAILS) { f.until = Date.now() + LOCK_MS; f.count = 0; }
  failures.set(key, f);
}

function randomSalt() {
  return crypto.randomBytes(8).toString('hex');
}

function newToken() {
  return crypto.randomBytes(24).toString('hex');
}

// İlk çalıştırmada varsayılan parolaları kur (admin/admin, operator/operator).
// hash boşsa doldurur ve config'i diske yazar.
function ensureDefaults() {
  let changed = false;
  const defaults = { admin: 'admin', operator: 'operator' };
  for (const u of state.config.auth.users) {
    if (!u.hash || u.salt === 'CHANGE_ME') {
      u.salt = randomSalt();
      u.algo = 'scrypt';
      u.hash = hashPassword(u.salt, defaults[u.username] || u.username, 'scrypt');
      changed = true;
    }
  }
  if (changed) configModule.save(state.config);
}

function findUser(username) {
  return state.config.auth.users.find((u) => u.username.toLowerCase() === String(username).toLowerCase());
}

function login(username, password, clientKey = 'local') {
  if (isLocked(clientKey)) {
    return { ok: false, locked: true, message: 'Çok fazla hatalı deneme. 1 dakika sonra tekrar deneyin.' };
  }
  const user = findUser(username);
  const algo = (user && user.algo) || 'sha256';
  if (!user || !safeEqual(hashPassword(user.salt, password, algo), user.hash)) {
    noteFailure(clientKey);
    // Kullanıcı var/yok ayrımı yapılmaz (kullanıcı adı tahminini zorlaştırır).
    return { ok: false, message: 'Kullanıcı adı veya parola hatalı.' };
  }
  failures.delete(clientKey);
  // Eski sha256 kaydı -> scrypt'e yükselt
  if (algo !== 'scrypt') {
    user.salt = randomSalt(); user.algo = 'scrypt';
    user.hash = hashPassword(user.salt, password, 'scrypt');
    configModule.save(state.config);
  }
  // Varsayılan parola hâlâ kullanılıyorsa arayüz uyarı gösterir.
  const defaultPassword = ['admin', 'operator'].includes(String(password)) && String(password) === user.username;

  const token = newToken();
  const hours = state.config.auth.sessionHours || 12;
  const perms = user.role === 'admin' ? state.config.auth.permissionKeys.slice() : (user.permissions || []);
  sessions.set(token, {
    userId: user.id, username: user.username, role: user.role,
    permissions: perms, expires: Date.now() + hours * 3600 * 1000
  });
  return {
    ok: true, token, defaultPassword,
    user: { id: user.id, username: user.username, role: user.role, permissions: perms }
  };
}

function verify(token) {
  const s = sessions.get(token);
  if (!s) return null;
  if (Date.now() > s.expires) { sessions.delete(token); return null; }
  return s;
}

function logout(token) {
  sessions.delete(token);
}

// --- Admin: kullanıcı yönetimi ---
const ROLES = ['admin', 'operator'];

function upsertUser({ id, username, role, password, permissions }) {
  const users = state.config.auth.users;
  let user = id ? users.find((u) => u.id === id) : null;
  if (username !== undefined) username = String(username).trim();
  if (role !== undefined && role !== '' && !ROLES.includes(role)) return { ok: false, message: 'Geçersiz rol.' };
  if (permissions !== undefined) {
    if (!Array.isArray(permissions)) return { ok: false, message: 'Yetkiler dizi olmalı.' };
    const known = state.config.auth.permissionKeys || [];
    permissions = [...new Set(permissions.filter((p) => known.includes(p)))];
  }
  if (password !== undefined && password !== '' && String(password).length < 6) {
    return { ok: false, message: 'Parola en az 6 karakter olmalı.' };
  }
  if (!user) {
    if (!username || !password) return { ok: false, message: 'Kullanıcı adı ve parola gerekli.' };
    if (findUser(username)) return { ok: false, message: 'Bu kullanıcı adı zaten var.' };
    user = { id: 'u-' + crypto.randomBytes(4).toString('hex'), username, role: role || 'operator', salt: randomSalt(), algo: 'scrypt', hash: '', permissions: permissions || [] };
    user.hash = hashPassword(user.salt, password, 'scrypt');
    users.push(user);
  } else {
    if (username && username.toLowerCase() !== user.username.toLowerCase() && findUser(username)) {
      return { ok: false, message: 'Bu kullanıcı adı zaten var.' };
    }
    // Son admin operatöre düşürülürse kimse ayarlara/kullanıcılara erişemez.
    if (role && role !== 'admin' && user.role === 'admin' && users.filter((u) => u.role === 'admin').length === 1) {
      return { ok: false, message: 'Son admin kullanıcının rolü değiştirilemez.' };
    }
    if (username) user.username = username;
    if (role) user.role = role;
    if (permissions) user.permissions = permissions;
    if (password) { user.salt = randomSalt(); user.algo = 'scrypt'; user.hash = hashPassword(user.salt, password, 'scrypt'); }
  }
  configModule.save(state.config);
  return { ok: true, user: { id: user.id, username: user.username, role: user.role, permissions: user.permissions } };
}

function deleteUser(id) {
  const users = state.config.auth.users;
  const idx = users.findIndex((u) => u.id === id);
  if (idx < 0) return { ok: false, message: 'Kullanıcı yok.' };
  if (users[idx].role === 'admin' && users.filter((u) => u.role === 'admin').length === 1) {
    return { ok: false, message: 'Son admin silinemez.' };
  }
  users.splice(idx, 1);
  configModule.save(state.config);
  return { ok: true };
}

module.exports = { ensureDefaults, login, verify, logout, upsertUser, deleteUser };
