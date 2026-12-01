const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');

// config.js yolu modül yüklenirken okur: önce geçici yol verilir.
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mam-auth-'));
process.env.CONFIG_PATH = path.join(dir, 'config.json');
const configModule = require('../../server/src/config');
const { state } = require('../../server/src/state');
const auth = require('../../server/src/auth');

function fresh() {
  state.config = configModule.load();
  auth.ensureDefaults();
}

test('varsayılan admin/admin girişi ve yanlış parola', () => {
  fresh();
  assert.equal(auth.login('admin', 'admin', 'k1').ok, true);
  assert.equal(auth.login('admin', 'yanlis', 'k1').ok, false);
});

test('5 hatalı denemede kilit', () => {
  fresh();
  for (let i = 0; i < 5; i++) auth.login('admin', 'x', 'kilit-ip');
  const r = auth.login('admin', 'admin', 'kilit-ip');
  assert.equal(r.ok, false);
  assert.equal(r.locked, true);
});

test('son admin operatöre düşürülemez (1.0.0 hatası)', () => {
  fresh();
  const r = auth.upsertUser({ id: 'u-admin', role: 'operator' });
  assert.equal(r.ok, false);
  assert.equal(state.config.auth.users.find((u) => u.id === 'u-admin').role, 'admin');
});

test('son admin silinemez', () => {
  fresh();
  assert.equal(auth.deleteUser('u-admin').ok, false);
});

test('geçersiz rol, kısa parola, çakışan ad reddedilir', () => {
  fresh();
  assert.equal(auth.upsertUser({ username: 'ali', password: 'uzunparola', role: 'tanri' }).ok, false);
  assert.equal(auth.upsertUser({ username: 'ali', password: '123' }).ok, false);
  assert.equal(auth.upsertUser({ username: 'ali', password: 'uzunparola' }).ok, true);
  assert.equal(auth.upsertUser({ username: 'ALI', password: 'uzunparola' }).ok, false);
  const op = state.config.auth.users.find((u) => u.username === 'operator');
  assert.equal(auth.upsertUser({ id: op.id, username: 'ali' }).ok, false);
});

test('bilinmeyen yetkiler süzülür', () => {
  fresh();
  const r = auth.upsertUser({ username: 'veli', password: 'uzunparola', permissions: ['mam', 'root', 'mam'] });
  assert.deepEqual(r.user.permissions, ['mam']);
});

test('parola özeti scrypt ve config.json 0600', () => {
  fresh();
  const u = state.config.auth.users.find((x) => x.username === 'admin');
  assert.equal(u.algo, 'scrypt');
  assert.notEqual(u.hash, 'admin');
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(process.env.CONFIG_PATH).mode & 0o777, 0o600);
  }
});
