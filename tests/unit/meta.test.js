const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanMetaPatch } = require('../../server/src/mam');

test('yalnızca izinli alanlar geçer', () => {
  const { patch, error } = cleanMetaPatch({ title: 'Başlık', zararli: 1, __proto__x: 2, genre: 'haber' });
  assert.equal(error, undefined);
  assert.deepEqual(Object.keys(patch).sort(), ['genre', 'title']);
});

test('tags dizi olmalı', () => {
  assert.equal(cleanMetaPatch({ tags: 'a,b' }).error, 'tags dizi olmalı.');
  assert.deepEqual(cleanMetaPatch({ tags: [' a ', '', 'b'] }).patch.tags, ['a', 'b']);
});

test('rating 0-5 tamsayı', () => {
  assert.equal(cleanMetaPatch({ rating: 9 }).patch.rating, 5);
  assert.equal(cleanMetaPatch({ rating: -1 }).patch.rating, 0);
  assert.equal(cleanMetaPatch({ rating: '3.6' }).patch.rating, 4);
});

test('rights nesne olmalı; sayılar negatif olamaz; bilinmeyen alt alan atılır', () => {
  assert.equal(cleanMetaPatch({ rights: 'x' }).error, 'rights nesne olmalı.');
  assert.equal(cleanMetaPatch({ rights: [] }).error, 'rights nesne olmalı.');
  const r = cleanMetaPatch({ rights: { maxPlays: -3, owner: 'Kanal A', baska: 1 } }).patch.rights;
  assert.deepEqual(r, { maxPlays: 0, owner: 'Kanal A' });
});

test('metin alanları metne çevrilir, null boş olur', () => {
  const { patch } = cleanMetaPatch({ title: 123, description: null });
  assert.equal(patch.title, '123');
  assert.equal(patch.description, '');
});

test('boş/geçersiz girdi boş yama verir', () => {
  assert.deepEqual(cleanMetaPatch(null).patch, {});
  assert.deepEqual(cleanMetaPatch('x').patch, {});
});
