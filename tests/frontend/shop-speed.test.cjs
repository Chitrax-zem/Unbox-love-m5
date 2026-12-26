const { it } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

function storefront() {
  const calls = [];
  const UL = { taxonomy: { occasions: [], artFor: () => ({}) }, config: { maxQtyPerLine: 5 } };
  const item = id => ({ id, slug: id, category: { slug: 'gift' }, availability: 'in_stock' });
  UL.net = { async get(url) {
    calls.push(url);
    if (url.startsWith('/api/categories')) return { ok: true, data: { items: [] } };
    if (url === '/api/products/a') return { ok: false, status: 404 };
    const page = new URL(url, 'https://example.org').searchParams.get('page');
    return { ok: true, data: { items: [item(page === '2' ? 'b' : page ? 'a' : 'c')], pagination: { totalPages: 2 } } };
  } };
  vm.runInNewContext(readFileSync(join(__dirname, '../../preview/js/store.js'), 'utf8'), { window: { UL }, URLSearchParams });
  return { UL, calls };
}

it('reuses only the fresh first page and still sends filters and sorts to the server', async () => {
  const { UL, calls } = storefront();
  assert.equal(await UL.catalogue.load(), true);
  assert.equal(UL.db.products.length, 2);
  const list = await UL.api.listProducts();
  assert.equal(list.length, 1);
  assert.equal(list[0]._id, 'a');
  assert.equal(calls.length, 3);
  for (const query of [{q:'gift'}, {cat:'gift'}, {occ:'birthday'}, {sort:'newest'}]) {
    await UL.api.listProducts(query);
  }
  assert.equal(calls.length, 7);
});

it('rechecks expired, failed or invalidated results', async () => {
  for (const reason of ['expired', 'failed', 'removed']) {
    const { UL, calls } = storefront();
    await UL.catalogue.load();
    if (reason === 'expired') UL.catalogue.loadedAt = Date.now() - 6000;
    if (reason === 'failed') UL.catalogue.refreshError = 'Unavailable';
    if (reason === 'removed') await UL.api.getProduct('a');
    const before = calls.length;
    await UL.api.listProducts();
    assert.equal(calls.length, before + 1, reason);
  }
});

it('sends stock and budget through to each results page without reusing the default cache', async () => {
  const { UL, calls } = storefront();
  await UL.catalogue.load();
  assert.equal((await UL.api.shopPage()).pages, 2);
  for (const page of [1, 2]) {
    await UL.api.shopPage({ budget: '500', q: 'gift', cat: 'cards', inStock: 'true' }, page);
    const qs = new URL(calls.at(-1), 'https://example.org').searchParams;
    assert.equal(qs.get('maxPrice'), '50000');
    assert.equal(qs.get('inStock'), 'true');
    assert.equal(qs.get('category'), 'cards');
    assert.equal(qs.get('q'), 'gift');
    assert.equal(qs.get('page') || '1', String(page));
  }
  assert.equal(UL.shopFilters({ budget: '-3', inStock: 'false' }).budget, '');
  const before = calls.length;
  await assert.rejects(UL.api.shopPage({ q: 'one two three four five six' }), /five words/);
  await assert.rejects(UL.api.shopPage({ q: 'a'.repeat(81) }), /80 characters/);
  assert.equal(calls.length, before);
});

it('applies custom rupee bounds to each page and rejects reversed ranges', async () => {
  const { UL, calls } = storefront();
  await UL.catalogue.load();
  for (const page of [1, 2]) {
    await UL.api.shopPage({ min: '375', budget: '850', sort: 'price-asc' }, page);
    const qs = new URL(calls.at(-1), 'https://example.org').searchParams;
    assert.equal(qs.get('minPrice'), '37500');
    assert.equal(qs.get('maxPrice'), '85000');
    assert.equal(qs.get('sort'), 'price-asc');
    assert.equal(qs.get('page') || '1', String(page));
  }
  assert.equal(UL.shopFilters({ min: '1e6' }).min, '');
  assert.equal(UL.shopFilters({ budget: '1000001' }).budget, '');
  await assert.rejects(UL.api.shopPage({ min: '801', budget: '80' }), /exceeds/);
});

it('shares simultaneous searches and reuses fresh filtered pages until cart or catalogue change', async () => {
  const { UL, calls } = storefront();
  await UL.catalogue.load();
  const start = calls.length;
  const read = () => UL.api.shopPage({ q: 'flowers', min: '25' });
  const [one, two] = await Promise.all([read(), read()]);
  assert.deepEqual(one, two);
  one.items.pop();
  assert.equal((await read()).items.length, 1);
  assert.equal(calls.length - start, 1);
  UL.emit('cart');
  await read();
  assert.equal(calls.length - start, 2);
  UL.emit('catalogue');
  await read();
  assert.equal(calls.length - start, 3);
  UL.catalogue.refreshError = 'Offline';
  await read();
  assert.equal(calls.length - start, 4);
});
