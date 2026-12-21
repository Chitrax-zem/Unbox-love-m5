const { it } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

function fixture(storage = {}) {
  const events = {};
  const product = (id, name, pricePaise, categorySlug = 'hampers', occasions = ['birthday']) =>
    ({ _id: id, name, pricePaise, categorySlug, categoryName: categorySlug, occasions, status: 'published', stock: 2 });
  const products = [
    product('a', 'Tulip gift', 10000),
    product('b', 'Pink tulip', 11000, 'flowers'),
    product('c', 'Tulip', 20000),
    product('d', 'Evil-eye tulip', 12000),
    product('e', 'Mini gift', 10000, 'hampers', ['christmas']),
    { ...product('f', 'Tulip mini', 10000), stock: 0 },
    { ...product('g', 'Tulip special', 10000), status: 'draft' },
  ];
  const UL = { db: { products }, isPurchasable: p => p.status === 'published' && p.stock > 0,
    on: (name, fn) => { events[name] = fn; } };
  vm.runInNewContext(readFileSync(join(__dirname, '../../preview/js/discovery.js'), 'utf8'),
    { window: { UL }, sessionStorage: storage });
  return { ...UL.discovery, products, events };
}
const ids = items => Array.from(items, p => p._id);

it('ranks best name matches first and observes filters and availability', () => {
  const { suggest } = fixture();
  assert.deepEqual(ids(suggest('TULIP', {})), ['c', 'a', 'b', 'd']);
  assert.deepEqual(ids(suggest('eye tulip', { cat: 'hampers' })), ['d']);
  assert.deepEqual(ids(suggest('tulip', { cat: 'flowers' })), ['b']);
  assert.deepEqual(ids(suggest('gift', { occ: 'christmas' })), ['e']);
  assert.deepEqual(ids(suggest(' ', {})), []);
});

it('prioritises category, occasion and similar prices without unavailable or repeated cards', () => {
  const { related, products } = fixture();
  assert.deepEqual(ids(related(products[0])), ['d', 'c', 'e', 'b']);
  assert.deepEqual(ids(related(products[0], [products[3]])), ['c', 'e', 'b']);
});

it('keeps only unique recent IDs, resolves against current products and clears on auth changes', () => {
  let saved = 'bad JSON';
  const storage = { getItem: () => saved, setItem: (_, v) => { saved = v; }, removeItem: () => { saved = null; } };
  const first = fixture(storage);
  for (const id of ['a', 'b', 'g', 'c', 'a']) first.record(id);
  assert.deepEqual(JSON.parse(saved), ['a', 'c', 'g', 'b']);
  const next = fixture(storage);
  assert.deepEqual(ids(next.recent('a')), ['c', 'b']);
  next.products.splice(1, 1);
  assert.deepEqual(ids(next.recent()), ['a', 'c']);
  next.events.auth();
  assert.deepEqual(ids(next.recent()), []);
  assert.equal(saved, null);
});

it('keeps a bounded in-memory history when storage is blocked', () => {
  const { record, recent, clear } = fixture();
  for (const id of ['a', 'b', 'c', 'd', 'e']) record(id);
  assert.deepEqual(ids(recent()), ['e', 'd', 'c', 'b']);
  clear();
  assert.equal(recent().length, 0);
});
