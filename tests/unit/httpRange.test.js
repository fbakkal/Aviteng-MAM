const test = require('node:test');
const assert = require('node:assert/strict');
const { parseRange } = require('../../server/src/httpRange');

test('Range yoksa tüm dosya', () => {
  assert.deepEqual(parseRange(undefined, 1000), { full: true });
  assert.deepEqual(parseRange('', 1000), { full: true });
});

test('baştan aralık', () => {
  assert.deepEqual(parseRange('bytes=0-99', 1000), { start: 0, end: 99 });
});

test('açık uçlu aralık sona kadar', () => {
  assert.deepEqual(parseRange('bytes=900-', 1000), { start: 900, end: 999 });
});

test('bitiş dosya boyutunu aşarsa kırpılır', () => {
  assert.deepEqual(parseRange('bytes=500-5000', 1000), { start: 500, end: 999 });
});

test('sonek aralık: son N bayt (1.0.0 hatası)', () => {
  assert.deepEqual(parseRange('bytes=-500', 1000), { start: 500, end: 999 });
  assert.deepEqual(parseRange('bytes=-5000', 1000), { start: 0, end: 999 });
});

test('karşılanamaz aralıklar 416', () => {
  assert.deepEqual(parseRange('bytes=1000-', 1000), { unsatisfiable: true });
  assert.deepEqual(parseRange('bytes=50-10', 1000), { unsatisfiable: true });
  assert.deepEqual(parseRange('bytes=-0', 1000), { unsatisfiable: true });
});

test('tanınmayan ya da çoklu aralık: tüm dosya', () => {
  assert.deepEqual(parseRange('bytes=0-1,5-9', 1000), { full: true });
  assert.deepEqual(parseRange('items=0-5', 1000), { full: true });
  assert.deepEqual(parseRange('bytes=-', 1000), { full: true });
});
