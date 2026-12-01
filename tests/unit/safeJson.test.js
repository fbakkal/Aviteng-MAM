const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { writeJsonAtomic, readJsonSafe } = require('../../server/src/safeJson');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mam-json-'));

test('yazılan okunur, önceki sürüm .bak olur', () => {
  const f = path.join(dir, 'a.json');
  writeJsonAtomic(f, { v: 1 });
  writeJsonAtomic(f, { v: 2 });
  assert.deepEqual(readJsonSafe(f, null), { v: 2 });
  assert.deepEqual(JSON.parse(fs.readFileSync(f + '.bak', 'utf8')), { v: 1 });
  assert.equal(fs.existsSync(f + '.tmp'), false);
});

test('dosya bozuksa sessizce boş dönmez: .bak kurtarılır, bozuk dosya saklanır', () => {
  const f = path.join(dir, 'b.json');
  writeJsonAtomic(f, { v: 1 });
  writeJsonAtomic(f, { v: 2 });
  fs.writeFileSync(f, '{yarım');
  assert.deepEqual(readJsonSafe(f, {}), { v: 1 });
  assert.ok(fs.readdirSync(dir).some((x) => x.startsWith('b.json.bozuk-')));
  assert.deepEqual(JSON.parse(fs.readFileSync(f, 'utf8')), { v: 1 });   // geri yazıldı
});

test('asıl dosya yok ama .bak varsa (yazım arasında kesinti) .bak kullanılır', () => {
  const f = path.join(dir, 'c.json');
  fs.writeFileSync(f + '.bak', JSON.stringify({ v: 7 }));
  assert.deepEqual(readJsonSafe(f, {}), { v: 7 });
});

test('hiç yoksa varsayılan', () => {
  assert.deepEqual(readJsonSafe(path.join(dir, 'yok.json'), { bos: true }), { bos: true });
});
