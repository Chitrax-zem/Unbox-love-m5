import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { getPublishedProduct, listPublishedProducts } from '../../src/lib/catalogue/service';
import { CAT_A, CAT_B, CAT_HIDDEN, memoryRepo, product } from '../helpers/catalogue-fixtures';

const list = (repo: ReturnType<typeof memoryRepo>, qs = '') => listPublishedProducts(repo, new URLSearchParams(qs));
async function items(repo: ReturnType<typeof memoryRepo>, qs = '') {
  const r = await list(repo, qs);
  assert.equal(r.ok, true);
  return r.ok ? r.data : (undefined as never);
}

describe('listing — unpublished products are never exposed', () => {
  const published = product({ name: 'Fixture Published' });
  const draft = product({ name: 'Fixture Draft', status: 'draft' });
  const archived = product({ name: 'Fixture Archived', status: 'archived' });
  const hiddenCat = product({ name: 'Fixture In Hidden Category', categoryId: CAT_HIDDEN });
  const all = [published, draft, archived, hiddenCat];

  it('returns only published products in visible categories', async () => {
    const d = await items(memoryRepo(all));
    assert.deepEqual(d.items.map((p) => p.name), ['Fixture Published']);
    assert.equal(d.pagination.total, 1);
  });

  it('cannot be tricked with query parameters', async () => {
    const repo = memoryRepo(all);
    for (const qs of ['status=draft', 'status=archived&category=fixture-cat-a', 'category=fixture-hidden', 'q=Draft', 'q=Archived', 'includeDrafts=true', 'visible=false']) {
      const r = await list(repo, qs);
      const names = r.ok ? r.data.items.map((p) => p.name) : [];
      assert.equal(names.some((n) => /Draft|Archived|Hidden/.test(n)), false, qs);
    }
  });

  it('still never emits a draft if the repository misbehaves (defence in depth)', async () => {
    const d = await items(memoryRepo(all, { leaky: true }), 'limit=48');
    assert.deepEqual(d.items.map((p) => p.name), ['Fixture Published']);
  });
});

describe('listing — pagination', () => {
  const many = Array.from({ length: 25 }, () => product());
  const repo = memoryRepo(many);

  it('pages through results with correct totals', async () => {
    const p1 = await items(repo, 'limit=10&sort=name');
    const p3 = await items(repo, 'limit=10&page=3&sort=name');
    assert.deepEqual(p1.pagination, { page: 1, limit: 10, total: 25, totalPages: 3 });
    assert.equal(p1.items.length, 10);
    assert.equal(p3.items.length, 5);
  });
  it('page beyond the end is an empty 200, not an error', async () => {
    const d = await items(repo, 'limit=10&page=4');
    assert.deepEqual([d.items.length, d.pagination.total, d.pagination.totalPages], [0, 25, 3]);
  });
  it('pages do not overlap', async () => {
    const ids = new Set<string>();
    for (const page of [1, 2, 3]) for (const p of (await items(repo, `limit=10&page=${page}&sort=name`)).items) ids.add(p.id);
    assert.equal(ids.size, 25);
  });
  it('defaults to 12 per page; rejects out-of-range paging', async () => {
    assert.equal((await items(repo)).items.length, 12);
    for (const qs of ['page=0', 'limit=49', 'limit=0', 'page=x']) {
      const r = await list(repo, qs);
      assert.equal(r.ok, false, qs);
      if (!r.ok) assert.equal(r.code, 'invalid_query');
    }
  });
  it('empty catalogue returns an empty list', async () => {
    const d = await items(memoryRepo([]));
    assert.deepEqual([d.items.length, d.pagination.total, d.pagination.totalPages], [0, 0, 0]);
  });
});

describe('listing — filters and ordering', () => {
  const a1 = product({ name: 'Fixture Pearl Charm', categoryId: CAT_A, pricePaise: 20000, occasions: ['diwali'] });
  const a2 = product({ name: 'Fixture Soldout Item', categoryId: CAT_A, pricePaise: 10000, stock: 0 });
  const b1 = product({ name: 'Fixture Bouquet', categoryId: CAT_B, pricePaise: 50000, featured: true, stock: 2 });
  const repo = memoryRepo([a1, a2, b1]);
  const names = async (qs: string) => (await items(repo, qs)).items.map((p) => p.name);

  it('filters by category, occasion, price, stock and search words', async () => {
    assert.deepEqual(await names('category=fixture-cat-b'), ['Fixture Bouquet']);
    assert.deepEqual(await names('occasion=diwali'), ['Fixture Pearl Charm']);
    assert.deepEqual(await names('minPrice=15000&maxPrice=30000'), ['Fixture Pearl Charm']);
    assert.deepEqual((await names('inStock=true')).sort(), ['Fixture Bouquet', 'Fixture Pearl Charm']);
    assert.deepEqual(await names('q=pearl+charm'), ['Fixture Pearl Charm']);
    assert.deepEqual(await names('q=pearl+bouquet'), []);
  });
  it('an unknown or hidden category yields an empty list, not an error', async () => {
    assert.deepEqual(await names('category=does-not-exist'), []);
    assert.deepEqual(await names('category=fixture-hidden'), []);
  });
  it('sorts, with sold-out items always last', async () => {
    assert.deepEqual(await names('sort=price-asc'), ['Fixture Pearl Charm', 'Fixture Bouquet', 'Fixture Soldout Item']);
    assert.deepEqual(await names('sort=price-desc'), ['Fixture Bouquet', 'Fixture Pearl Charm', 'Fixture Soldout Item']);
    assert.deepEqual(await names('sort=name'), ['Fixture Bouquet', 'Fixture Pearl Charm', 'Fixture Soldout Item']);
    assert.equal((await names('sort=featured'))[0], 'Fixture Bouquet');
  });
});

describe('public shape — nothing internal leaks', () => {
  it('uses an explicit allow-list of fields', async () => {
    const p = product({ stock: 50, sku: 'SECRET-SKU-123' });
    const d = await items(memoryRepo([p]));
    const out = d.items[0];
    assert.deepEqual(Object.keys(out).sort(), [
      'availability', 'category', 'comparePricePaise', 'customizable', 'description', 'details', 'featured', 'id', 'images',
      'isNew', 'name', 'occasions', 'pricePaise', 'slug', 'stockLeft', 'variants',
    ]);
    const json = JSON.stringify(d);
    for (const secret of ['SECRET-SKU-123', 'secret/public-id', 'categoryId', '"status"', '"sku"', '"stock"']) {
      assert.equal(json.includes(secret), false, secret);
    }
    assert.deepEqual(out.images, [{ url: 'https://example.com/fixture.jpg', alt: 'fixture' }]);
  });
  it('reports availability and only reveals stock when it is low', async () => {
    const d = await items(memoryRepo([product({ stock: 50 }), product({ stock: 3 }), product({ stock: 0 })]), 'sort=name');
    const by = Object.fromEntries(d.items.map((p) => [p.availability, p.stockLeft]));
    assert.deepEqual(by, { in_stock: null, low_stock: 3, sold_out: null });
  });
  it('keeps money as integer paise', async () => {
    const d = await items(memoryRepo([product({ pricePaise: 29900, comparePricePaise: 39900 })]));
    assert.deepEqual([d.items[0].pricePaise, d.items[0].comparePricePaise], [29900, 39900]);
  });
});

describe('get by id or slug', () => {
  const pub = product({ name: 'Fixture Gettable' });
  const draft = product({ status: 'draft' });
  const archived = product({ status: 'archived' });
  const hidden = product({ categoryId: CAT_HIDDEN });
  const repo = memoryRepo([pub, draft, archived, hidden]);

  it('finds a published product by slug and by id (any case)', async () => {
    for (const key of [pub.slug, pub.id, pub.id.toUpperCase()]) {
      const r = await getPublishedProduct(repo, key);
      assert.equal(r.ok, true, key);
      if (r.ok) assert.equal(r.data.product.name, 'Fixture Gettable');
    }
  });
  it('returns not_found for missing, draft, archived and hidden-category products — identically', async () => {
    const results = await Promise.all([
      getPublishedProduct(repo, 'no-such-product'), getPublishedProduct(repo, 'ffffffffffffffffffffffff'),
      getPublishedProduct(repo, draft.slug), getPublishedProduct(repo, draft.id),
      getPublishedProduct(repo, archived.slug), getPublishedProduct(repo, hidden.slug),
    ]);
    for (const r of results) assert.deepEqual(r, { ok: false, code: 'not_found' });
  });
  it('never returns a draft even if the repository leaks it', async () => {
    const r = await getPublishedProduct(memoryRepo([draft], { leaky: true }), draft.slug);
    assert.deepEqual(r, { ok: false, code: 'not_found' });
  });
  it('rejects malformed identifiers without querying', async () => {
    for (const bad of ['Has Caps', 'a/b', '$ne', '{"$gt":""}', 'x'.repeat(101), '', '  ', 'bad_underscore']) {
      const r = await getPublishedProduct(repo, bad);
      assert.equal(r.ok, false, bad);
      if (!r.ok) assert.equal(r.code, 'invalid_identifier', bad);
    }
  });
});
