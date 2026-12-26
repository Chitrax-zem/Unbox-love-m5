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
  return { ...UL.discovery, products, events, UL };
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

it('respects the budget ceiling, including exact paise, in suggestions', () => {
  const { suggest, products } = fixture();
  products[0].pricePaise = 30000;
  products[1].pricePaise = 30001;
  assert.deepEqual(ids(suggest('pink', { budget: '300' })), []);
  assert.deepEqual(ids(suggest('gift', { budget: '300' })), ['a', 'e']);
});

it('personalises empty states with available favourites and skips gifts in the box', () => {
  const { starterPicks, record, related, products, UL } = fixture();
  UL.wish = { has: id => ['b', 'f', 'g'].includes(id) };
  UL.cart = { qtyOf: id => id === 'd' ? 1 : 0 };
  record('d');
  record('c');
  assert.deepEqual(ids(starterPicks(true).items), ['b']);
  assert.deepEqual(ids(starterPicks(false).items), ['c']);
  assert.deepEqual(ids(related(products[0])), ['c', 'e', 'b']);
  UL.catalogue = { refreshError: 'Offline' };
  assert.deepEqual(ids(starterPicks(true).items), []);
  assert.deepEqual(ids(related(products[0])), []);
});

it('mixes categories and uses saved categories to rank equally relevant alternatives', () => {
  const { starterPicks, related, products, UL } = fixture();
  products[3].categorySlug = 'cards';
  products[1].pricePaise = 200000;
  UL.wish = { has: id => id === 'b' };
  assert.deepEqual(ids(starterPicks(false).items), ['a', 'd', 'b']);
  assert.deepEqual(ids(related(products[0])), ['c', 'e', 'b', 'd']);
});

it('offers a close spelling only inside the selected range, with exact matches first', () => {
  const { suggest, products, UL } = fixture();
  assert.deepEqual(ids(suggest('tuilp', { min: '110', budget: '120' })), ['b', 'd']);
  assert.deepEqual(ids(suggest('pink tulpp')), ['b']);
  assert.deepEqual(ids(suggest('tulipp', { cat: 'flowers' })), ['b']);
  assert.deepEqual(ids(suggest('tulp', { occ: 'birthday', min: '200' })), ['c']);
  assert.deepEqual(ids(suggest('pank tulp')), []);
  products[1] = { ...products[1], name: 'Pink roses' };
  assert.deepEqual(ids(suggest('pink tulpp')), []);
  assert.deepEqual(ids(suggest('pink rses')), ['b']);
  UL.catalogue = { refreshError: 'Offline' };
  assert.deepEqual(ids(suggest('pink')), []);
});
