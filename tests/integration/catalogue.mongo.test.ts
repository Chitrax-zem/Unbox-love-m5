/**
 * OPT-IN integration test: the real Mongoose models + MongoDB repo + public handlers against a
 * real MongoDB. Skipped unless TEST_MONGODB_URI is set.
 *
 *   TEST_MONGODB_URI="mongodb+srv://..."  npm run test:integration
 *
 * Safety: it uses a THROWAWAY database named unbox_love_test_<random> (never MONGODB_DB_NAME),
 * inserts only obviously fake "Fixture" documents, and afterwards deletes (and best-effort drops) only
 * the collections it created, via ./helpers/test-db.ts. It never calls dropDatabase(), so plain
 * readWrite on the test database is enough; cleanup refuses unless the connected database carries
 * the test prefix. The user must be able to write to a database with that prefix.
 *
 * STATUS (Milestone 2): written but NOT run in the build workspace (no MongoDB reachable).
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { finishSuite, newTestDbName } from './helpers/test-db';
import { handleGetProduct, handleListProducts } from '../../src/lib/catalogue/handlers';
import { parseProductInput } from '../../src/lib/catalogue/schemas';
import { mongoCatalogueRepo } from '../../src/server/catalogue/mongo-repo';
import { Category } from '../../src/server/models/category';
import { Product } from '../../src/server/models/product';

const uri = process.env.TEST_MONGODB_URI;
const dbName = newTestDbName('catalogue');
const repo = async () => mongoCatalogueRepo;

type Body = { items: { name: string; id: string; slug: string }[]; pagination: { total: number; totalPages: number } };
const listNames = async (qs = '') => {
  const r = await handleListProducts(repo, new URLSearchParams(qs));
  assert.equal(r.status, 200, JSON.stringify(r.body));
  return (r.body as Body).items.map((i) => i.name);
};

describe('catalogue against a real MongoDB', { skip: uri ? false : 'set TEST_MONGODB_URI to run' }, () => {
  let catA = '', catB = '', catHidden = '';
  let counter = 0;

  async function addProduct(over: Record<string, unknown> = {}) {
    counter += 1;
    const n = String(counter).padStart(3, '0');
    const parsed = parseProductInput({
      name: `Fixture Product ${n}`, slug: `fixture-product-${n}`, sku: `FIX-${n}`,
      description: 'Fixture description for tests only.', categoryId: catA, pricePaise: 10000 + counter,
      stock: 5, status: 'published', images: [{ url: 'https://example.com/f.jpg', alt: 'fixture' }], ...over,
    });
    assert.equal(parsed.ok, true, JSON.stringify(parsed));
    if (!parsed.ok) throw new Error('unreachable');
    return Product.create(parsed.value);
  }

  before(async () => {
    await mongoose.connect(uri!, { dbName, serverSelectionTimeoutMS: 8000, bufferCommands: false });
    await Promise.all([Category.init(), Product.init()]); // build indexes, incl. unique slug/sku
    catA = String((await Category.create({ name: 'Fixture Cat A', slug: 'fixture-cat-a', order: 1 }))._id);
    catB = String((await Category.create({ name: 'Fixture Cat B', slug: 'fixture-cat-b', order: 2 }))._id);
    catHidden = String((await Category.create({ name: 'Fixture Hidden', slug: 'fixture-hidden', visible: false, order: 3 }))._id);
  });

  after(async () => {
    await finishSuite(dbName, [Category, Product]);
  });

  it('lists only published products in visible categories', async () => {
    await addProduct({ name: 'Fixture Visible' });
    await addProduct({ name: 'Fixture Draft', status: 'draft', images: [] });
    await addProduct({ name: 'Fixture Archived', status: 'archived' });
    await addProduct({ name: 'Fixture In Hidden Cat', categoryId: catHidden });
    const names = await listNames('limit=48');
    assert.ok(names.includes('Fixture Visible'));
    for (const bad of ['Fixture Draft', 'Fixture Archived', 'Fixture In Hidden Cat']) assert.equal(names.includes(bad), false, bad);
  });

  it('returns 404 — same body — for draft and missing products; 200 for published', async () => {
    const pub = await addProduct({ name: 'Fixture Gettable' });
    const draft = await addProduct({ name: 'Fixture Draft Two', status: 'draft', images: [] });
    assert.equal((await handleGetProduct(repo, String(pub._id))).status, 200);
    assert.equal((await handleGetProduct(repo, pub.slug)).status, 200);
    const d = await handleGetProduct(repo, draft.slug);
    const di = await handleGetProduct(repo, String(draft._id));
    const m = await handleGetProduct(repo, 'ffffffffffffffffffffffff');
    assert.deepEqual([d.status, di.status, m.status], [404, 404, 404]);
    assert.deepEqual(d.body, m.body);
  });

  it('paginates deterministically, sold-out items last', async () => {
    for (let i = 0; i < 25; i++) await addProduct({ name: `Fixture Page ${String(i).padStart(2, '0')}`, categoryId: catB, stock: i === 0 ? 0 : 5 });
    const seen = new Set<string>();
    let totalPages = 0;
    for (const page of [1, 2, 3]) {
      const r = await handleListProducts(repo, new URLSearchParams(`category=fixture-cat-b&limit=10&page=${page}&sort=name`));
      const b = r.body as Body;
      totalPages = b.pagination.totalPages;
      b.items.forEach((i) => seen.add(i.id));
      if (page === 3) assert.equal(b.items.at(-1)?.name, 'Fixture Page 00', 'sold-out item must be last');
    }
    assert.equal(seen.size, 25);
    assert.equal(totalPages, 3);
  });

  it('treats search text literally (regex metacharacters do not match everything)', async () => {
    await addProduct({ name: 'Fixture Literal (a+b)' });
    assert.deepEqual(await listNames('q=' + encodeURIComponent('(a+b)')), ['Fixture Literal (a+b)']);
    assert.deepEqual(await listNames('q=' + encodeURIComponent('.*')), []);
  });

  it('filters by price and stock', async () => {
    await addProduct({ name: 'Fixture Cheap', pricePaise: 150 });
    await addProduct({ name: 'Fixture Out', pricePaise: 151, stock: 0 });
    assert.deepEqual((await listNames('minPrice=150&maxPrice=151&sort=price-asc')), ['Fixture Cheap', 'Fixture Out']);
    assert.deepEqual((await listNames('minPrice=150&maxPrice=151&inStock=true')), ['Fixture Cheap']);
  });

  it('the models themselves refuse bad data (second line of defence)', async () => {
    const good = { name: 'Fixture Model', slug: 'fixture-model', sku: 'FIX-M-1', description: 'Fixture description.', categoryId: catA, pricePaise: 100, stock: 1 };
    await assert.rejects(Product.create({ ...good, pricePaise: 99.5 }), /ValidationError/);
    await assert.rejects(Product.create({ ...good, stock: -1 }), /ValidationError/);
    // deliberately invalid status; `as never` is scoped to this one value so the rest stays type-checked
    await assert.rejects(Product.create({ ...good, status: 'live' as never }), /ValidationError/);
    await Product.create(good);
    await assert.rejects(Product.create({ ...good, sku: 'FIX-M-2' }), (e: { code?: number }) => e.code === 11000, 'duplicate slug');
    await assert.rejects(Product.create({ ...good, slug: 'fixture-model-2' }), (e: { code?: number }) => e.code === 11000, 'duplicate sku');
  });
});
