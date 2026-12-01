const test = require('node:test');
const assert = require('node:assert/strict');
const { mainIdFor } = require('../../server/src/mediaScanner');
const { localIdFor } = require('../../server/src/persistence');
const { normRel } = require('../../server/src/mam');

test('kimlikler yoldan türetilir ve kararlıdır', () => {
  assert.equal(mainIdFor('PROGRAM/a.mp4'), mainIdFor('PROGRAM/a.mp4'));
  assert.equal(localIdFor('PROGRAM/a.mp4'), localIdFor('PROGRAM/a.mp4'));
  assert.match(mainIdFor('PROGRAM/a.mp4'), /^main-[0-9a-f]{16}$/);
  assert.match(localIdFor('PROGRAM/a.mp4'), /^local-[0-9a-f]{12}$/);
});

test('aynı kategorideki farklı dosyalar farklı kimlik alır (eski çakışma hatası)', () => {
  const ids = new Set();
  for (let i = 0; i < 1000; i++) ids.add(localIdFor(`PROGRAM/klip_${i}.mp4`));
  assert.equal(ids.size, 1000);
});

test("Windows '\\' ve '/' aynı kimliği verir", () => {
  assert.equal(mainIdFor('PROGRAM\\a.mp4'), mainIdFor('PROGRAM/a.mp4'));
  assert.equal(localIdFor('PROGRAM\\a.mp4'), localIdFor('PROGRAM/a.mp4'));
  assert.equal(normRel('PROGRAM\\alt\\a.mp4'), 'PROGRAM/alt/a.mp4');
  assert.equal(normRel(undefined), '');
});
