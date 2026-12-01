const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const logger = require('../../server/src/logger');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mam-log-'));
const today = () => {
  const d = new Date(); const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
};
logger.configure({ toFile: true, dir, level: 'debug', keepDays: 30, keepInMemory: 1000 });

test('işlem kimliği ve kullanıcı asenkron devamlara taşınır', async () => {
  await logger.runWith({ reqId: 'abc123', user: 'ayse' }, async () => {
    await new Promise((r) => setTimeout(r, 5));
    await Promise.resolve();
    logger.info('zaman uyumsuz iş bitti', 'test');
  });
  const rec = logger.tail({ reqId: 'abc123' }).pop();
  assert.equal(rec.message, 'zaman uyumsuz iş bitti');
  assert.equal(rec.actor, 'ayse');
});

test('bağlam dışında kimlik yok; iç içe bağlam dışı etkilemez', () => {
  logger.runWith({ reqId: 'dis001' }, () => {
    logger.runWith({ reqId: 'ic0002' }, () => logger.info('iç', 'test'));
    logger.info('dış', 'test');
  });
  logger.info('bağlamsız', 'test');
  const recs = logger.tail({ source: 'test', limit: 3 });
  assert.deepEqual(recs.map((r) => [r.message, r.reqId]), [['iç', 'ic0002'], ['dış', 'dis001'], ['bağlamsız', null]]);
});

test('dosyaya JSON satır yazılır; hata yığını serileştirilir', async () => {
  logger.error('patladı', 'test', null, { assetId: 'main-1', err: new Error('disk dolu') });
  const lines = fs.readFileSync(path.join(dir, `mam-${today()}.log`), 'utf8').trim().split('\n');
  const last = JSON.parse(lines[lines.length - 1]);
  assert.equal(last.message, 'patladı');
  assert.equal(last.assetId, 'main-1');
  assert.equal(last.err.message, 'disk dolu');
  assert.match(last.err.stack, /logger\.test\.js/);
  const read = await logger.readDay(today(), { q: 'disk dolu' });
  assert.equal(read.length, 1);
});

test('seviye eşiği uygulanır', () => {
  logger.configure({ level: 'warn' });
  logger.info('görünmemeli', 'esik');
  logger.warn('görünmeli', 'esik');
  logger.configure({ level: 'debug' });
  assert.deepEqual(logger.tail({ source: 'esik' }).map((r) => r.message), ['görünmeli']);
});

test('eski düz metin log satırları da okunur', async () => {
  fs.writeFileSync(path.join(dir, 'mam-2026-11-30.log'), '2026-11-30T10:00:00Z [INFO ] [mam] eski biçim\n');
  const recs = await logger.readDay('2026-11-30');
  assert.equal(recs[0].message.includes('eski biçim'), true);
  assert.deepEqual(logger.listDays().includes('2026-11-30'), true);
});

test('saklama süresinden eski dosyalar silinir, yeniler kalır', () => {
  fs.writeFileSync(path.join(dir, 'mam-2000-01-01.log'), '{}\n');
  fs.writeFileSync(path.join(dir, 'baska-dosya.txt'), 'dokunulmamalı');
  const removed = logger.cleanup();
  assert.ok(removed >= 1);
  assert.equal(fs.existsSync(path.join(dir, 'mam-2000-01-01.log')), false);
  assert.equal(fs.existsSync(path.join(dir, `mam-${today()}.log`)), true);
  assert.equal(fs.existsSync(path.join(dir, 'baska-dosya.txt')), true);
});

test('geçersiz gün adı dosya sistemine gitmez', async () => {
  assert.deepEqual(await logger.readDay('../../etc/passwd'), []);
});
