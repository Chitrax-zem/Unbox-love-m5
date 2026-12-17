/**
 * OPT-IN integration test: the owner dashboard (real Mongoose models, real unique indexes, real
 * sessions) against a real MongoDB. Skipped unless TEST_MONGODB_URI is set. Same safety rules as the
 * other integration suites: the dedicated unbox_love_test_admin database, fake "Fixture" data only,
 * cleaned up through ./helpers/test-db.ts (no dropDatabase, never MONGODB_DB_NAME). Cloudinary is
 * a local fake: no network, no real credentials.
 *
 *   TEST_MONGODB_URI="mongodb+srv://..."  npm run test:integration
 *
 * STATUS (Milestone 4): written but NOT run in the build workspace (no MongoDB reachable).
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import * as admin from '../../src/lib/admin/handlers';
import type { AdminDeps } from '../../src/lib/admin/handlers';
import { handleLogin } from '../../src/lib/auth/handlers';
import { csrfTokenFor, generateSessionToken, hashSessionToken } from '../../src/lib/auth/tokens';
import type { AuthDeps } from '../../src/lib/auth/types';
import * as pub from '../../src/lib/catalogue/handlers';
import { findMissingCatalogueIndexes } from '../../src/server/admin/indexes';
import { mongoAdminRepo } from '../../src/server/admin/mongo-repo';
import { mongoAuthRepo } from '../../src/server/auth/mongo-repo';
import { mongoRateLimiter } from '../../src/server/auth/mongo-rate-limiter';
import { mongoCatalogueRepo } from '../../src/server/catalogue/mongo-repo';
import { Category } from '../../src/server/models/category';
import { Product } from '../../src/server/models/product';
import { RateLimitCounter } from '../../src/server/models/rate-limit';
import { Session } from '../../src/server/models/session';
import { User } from '../../src/server/models/user';
import { CLOUD, fakeCloudinary, ownedImage } from '../unit/helpers/admin-fixtures';
import { cookieFrom, fastHasher, ORIGIN, PASSWORD, SECRET, tokenFrom } from '../unit/helpers/auth-fixtures';
import { finishSuite, newTestDbName } from './helpers/test-db';

const uri = process.env.TEST_MONGODB_URI;
const dbName = newTestDbName('admin');

const auth: AuthDeps = {
  repo: mongoAuthRepo, hasher: fastHasher, limiter: mongoRateLimiter,
  config: { authSecret: SECRET, appOrigin: ORIGIN, secureCookies: true, trustProxy: false },
  now: () => new Date(), newToken: generateSessionToken,
};
const cloud = fakeCloudinary();
const deps: AdminDeps = { auth, repo: mongoAdminRepo, cloudinary: CLOUD, fetchImpl: cloud.fetchImpl };
const provider = async () => deps;

type Json = { error?: { code: string }; product?: { id: string; slug: string; stock: number; comparePricePaise: number | null; images: { publicId?: string }[] }; category?: { id: string }; counts?: Record<string, number>; items?: { name: string }[]; imageCleanup?: Record<string, number> };
const j = (r: admin.ApiResult) => r.body as Json;

let owner = { cookie: '', csrf: '' };
let customer = { cookie: '', csrf: '' };
let n = 0;

function request(path: string, o: { who?: 'owner' | 'customer' | 'anon'; method?: string; body?: unknown } = {}): Request {
  const who = o.who ?? 'owner';
  const headers: Record<string, string> = { origin: ORIGIN };
  const me = who === 'owner' ? owner : who === 'customer' ? customer : null;
  if (me) { headers.cookie = me.cookie; headers['x-csrf-token'] = me.csrf; }
  if (o.body !== undefined) headers['content-type'] = 'application/json';
  return new Request(ORIGIN + path, { method: o.method ?? (o.body !== undefined ? 'POST' : 'GET'), headers, body: o.body !== undefined ? JSON.stringify(o.body) : undefined });
}

async function signIn(email: string, role: 'owner' | 'customer') {
  const passwordHash = await fastHasher.hash(PASSWORD);
  const made = role === 'owner' ? await mongoAuthRepo.createOwner({ name: 'Fixture ' + role, email, passwordHash }) : await mongoAuthRepo.createCustomer({ name: 'Fixture ' + role, email, passwordHash });
  assert.equal(made.ok, true);
  // The authorization checks need an already verified customer with a real session.
  if (role === 'customer') {
    const updated = await User.updateOne({ email, role }, { $set: { emailVerified: true, emailVerifiedAt: new Date() } });
    assert.equal(updated.modifiedCount, 1);
  }
  const r = await handleLogin(async () => auth, new Request(ORIGIN + '/api/auth/login', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) }));
  assert.equal(r.status, 200);
  return { cookie: cookieFrom(r.headers), csrf: csrfTokenFor(hashSessionToken(tokenFrom(r.headers)), SECRET) };
}

const body = (categoryId: string, over: Record<string, unknown> = {}) => {
  n += 1;
  const k = String(n).padStart(4, '0');
  return { name: `Fixture Product ${k}`, slug: `fixture-product-${k}`, sku: `FIX-${k}`, description: 'Fixture description for tests only.', categoryId, pricePaise: 49900, stock: 8, status: 'draft', ...over };
};
const mkCategory = async (slug: string, extra: Record<string, unknown> = {}) => {
  const r = await admin.handleCreateCategory(provider, request('/api/admin/categories', { body: { name: 'Fixture ' + slug, slug, ...extra } }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return j(r).category!.id;
};
const mkProduct = async (categoryId: string, over: Record<string, unknown> = {}) => {
  const r = await admin.handleCreateProduct(provider, request('/api/admin/products', { body: body(categoryId, over) }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return j(r).product!;
};
const patch = (id: string, data: unknown) => admin.handleUpdateProduct(provider, request('/api/admin/products/' + id, { method: 'PATCH', body: data }), id);
const delProduct = (id: string) => admin.handleDeleteProduct(provider, request('/api/admin/products/' + id, { method: 'DELETE' }), id);
const delCategory = (id: string) => admin.handleDeleteCategory(provider, request('/api/admin/categories/' + id, { method: 'DELETE' }), id);
const publicNames = async () => {
  const r = await pub.handleListProducts(async () => mongoCatalogueRepo, new URLSearchParams('limit=48'));
  assert.equal(r.status, 200);
  return (r.body as { items: { name: string }[] }).items.map((i) => i.name);
};

describe('owner dashboard against a real MongoDB', { skip: uri ? false : 'set TEST_MONGODB_URI to run' }, () => {
  let catA = '';
  let catB = '';

  before(async () => {
    await mongoose.connect(uri!, { dbName, serverSelectionTimeoutMS: 8000, bufferCommands: false });
    await Promise.all([User.createIndexes(), Session.createIndexes(), RateLimitCounter.createIndexes(), Product.createIndexes(), Category.createIndexes()]);
    owner = await signIn('owner@example.com', 'owner');
    customer = await signIn('customer@example.com', 'customer');
    catA = await mkCategory('fixture-a');
    catB = await mkCategory('fixture-b');
  });
  after(async () => { await finishSuite(dbName, [Product, Category, User, Session, RateLimitCounter]); });

  it('required catalogue indexes exist, including the image-reference index used by cleanup', async () => {
    assert.deepEqual(await findMissingCatalogueIndexes(), []);
    const idx = (await Product.collection.indexes()) as { key?: Record<string, number> }[];
    assert.ok(idx.some((i) => i.key?.['images.publicId'] === 1));
  });

  it('anonymous -> 401, customer -> 403, owner -> allowed (real database-backed sessions)', async () => {
    assert.equal((await admin.handleDashboard(provider, request('/api/admin/dashboard', { who: 'anon' }))).status, 401);
    assert.equal((await admin.handleDashboard(provider, request('/api/admin/dashboard', { who: 'customer' }))).status, 403);
    assert.equal((await admin.handleDashboard(provider, request('/api/admin/dashboard'))).status, 200);
    const noCsrf = new Request(ORIGIN + '/api/admin/products', { method: 'POST', headers: { origin: ORIGIN, cookie: owner.cookie, 'content-type': 'application/json' }, body: JSON.stringify(body(catA)) });
    assert.equal((await admin.handleCreateProduct(provider, noCsrf)).status, 403);
  });

  it('creates products (compare price optional/null works) and stores integer paise', async () => {
    const p = await mkProduct(catA, { comparePricePaise: null });
    assert.equal(p.comparePricePaise, null);
    const q = await mkProduct(catA, { comparePricePaise: 59900 });
    const stored = await Product.findById(q.id).lean();
    assert.equal(stored?.pricePaise, 49900);
    assert.equal(stored?.comparePricePaise, 59900);
  });

  it('the REAL unique indexes decide duplicate SKU/slug, including concurrent creation', async () => {
    const first = body(catA, { sku: 'DUP-REAL', slug: 'dup-real' });
    assert.equal((await admin.handleCreateProduct(provider, request('/api/admin/products', { body: first }))).status, 201);
    const sku = await admin.handleCreateProduct(provider, request('/api/admin/products', { body: body(catA, { sku: 'dup-real' }) }));
    assert.equal(sku.status, 409); assert.equal(j(sku).error?.code, 'sku_taken');
    const slug = await admin.handleCreateProduct(provider, request('/api/admin/products', { body: body(catA, { slug: 'dup-real' }) }));
    assert.equal(slug.status, 409); assert.equal(j(slug).error?.code, 'slug_taken');

    const same = body(catA, { sku: 'RACE-1', slug: 'race-1' });
    const results = await Promise.all(Array.from({ length: 6 }, () => admin.handleCreateProduct(provider, request('/api/admin/products', { body: same }))));
    assert.equal(results.filter((r) => r.status === 201).length, 1);
    assert.equal(results.filter((r) => r.status === 409).length, 5);
    assert.equal(await Product.countDocuments({ sku: 'RACE-1' }), 1);
  });

  it('PATCH re-validates the merged product (compare price, publish needs an image) and rejects protected fields', async () => {
    const p = await mkProduct(catA, { comparePricePaise: 59900 });
    assert.equal((await patch(p.id, { pricePaise: 70000 })).status, 400);
    assert.equal((await patch(p.id, { status: 'published' })).status, 400);
    assert.equal((await patch(p.id, { _id: 'x', role: 'owner' })).status, 400);
    const ok = await patch(p.id, { name: 'Renamed Fixture Product', images: [ownedImage(1)], status: 'published' });
    assert.equal(ok.status, 200, JSON.stringify(ok.body));
    assert.equal((await Product.findById(p.id).lean())?.name, 'Renamed Fixture Product');
  });

  it('archiving hides the product from the PUBLIC API, keeps all its data, and restoring shows it again', async () => {
    const p = await mkProduct(catA, { name: 'Fixture Public Visible', status: 'published', images: [ownedImage(2, 'Pink')], stock: 5 });
    assert.ok((await publicNames()).includes('Fixture Public Visible'));
    assert.equal((await pub.handleGetProduct(async () => mongoCatalogueRepo, p.id)).status, 200);

    assert.equal((await patch(p.id, { status: 'archived' })).status, 200);
    assert.equal((await publicNames()).includes('Fixture Public Visible'), false);
    assert.equal((await pub.handleGetProduct(async () => mongoCatalogueRepo, p.id)).status, 404);
    assert.equal((await pub.handleGetProduct(async () => mongoCatalogueRepo, p.slug)).status, 404);
    const kept = await Product.findById(p.id).lean();
    assert.equal(kept?.stock, 5);
    assert.equal(kept?.images[0]?.publicId, 'unbox-love/products/img2');

    assert.equal((await patch(p.id, { status: 'published' })).status, 200);
    assert.ok((await publicNames()).includes('Fixture Public Visible'));
  });

  it('hiding a category hides its products publicly; showing it restores them', async () => {
    const cat = await mkCategory('fixture-hide');
    await mkProduct(cat, { name: 'Fixture In Hideable', status: 'published', images: [ownedImage(3)] });
    assert.ok((await publicNames()).includes('Fixture In Hideable'));
    assert.equal((await admin.handleUpdateCategory(provider, request('/api/admin/categories/' + cat, { method: 'PATCH', body: { visible: false } }), cat)).status, 200);
    assert.equal((await publicNames()).includes('Fixture In Hideable'), false);
    await admin.handleUpdateCategory(provider, request('/api/admin/categories/' + cat, { method: 'PATCH', body: { visible: true } }), cat);
    assert.ok((await publicNames()).includes('Fixture In Hideable'));
  });

  it('delete rules: published -> 409, draft/archived -> deleted; a product no order references is not blocked by the order guard (the guard itself is tested in shop.mongo.test.ts)', async () => {
    const live = await mkProduct(catA, { status: 'published', images: [ownedImage(4)] });
    const r = await delProduct(live.id);
    assert.equal(r.status, 409); assert.equal(j(r).error?.code, 'archive_first');
    assert.ok(await Product.exists({ _id: live.id }));
    assert.equal(await mongoAdminRepo.productReferencedByOrders(live.id), false, 'no order references this product, so the real order guard reports false');
    await patch(live.id, { status: 'archived' });
    assert.equal((await delProduct(live.id)).status, 200);
    assert.equal(await Product.exists({ _id: live.id }), null);
    assert.equal((await delProduct(live.id)).status, 404);
  });

  it('stock updates are atomic absolute sets; invalid values never reach the database', async () => {
    const p = await mkProduct(catA, { stock: 10 });
    for (const bad of [-1, 1.5, '3', null]) assert.equal((await admin.handleSetStock(provider, request('/api/admin/inventory/' + p.id, { method: 'PATCH', body: { stock: bad } }), p.id)).status, 400);
    const values = [1, 2, 3, 4, 5, 6, 7, 8];
    await Promise.all(values.map((v) => admin.handleSetStock(provider, request('/api/admin/inventory/' + p.id, { method: 'PATCH', body: { stock: v } }), p.id)));
    assert.ok(values.includes((await Product.findById(p.id).lean())!.stock));
    assert.equal((await admin.handleSetStock(provider, request('/api/admin/inventory/' + p.id, { method: 'PATCH', body: { stock: 0 } }), p.id)).status, 200);
  });

  it('Cloudinary cleanup against real reference counts: shared assets are retained, unshared ones are deleted', async () => {
    cloud.requests.length = 0;
    const a = await mkProduct(catA, { images: [ownedImage(9)] });
    const b = await mkProduct(catA, { images: [ownedImage(9)] });
    const first = await delProduct(a.id);
    assert.deepEqual(j(first).imageCleanup, { requested: 1, removed: 0, retainedShared: 1, pending: 0 });
    assert.equal(cloud.requests.filter((x) => x.url.endsWith('/image/destroy')).length, 0);
    const second = await delProduct(b.id);
    assert.deepEqual(j(second).imageCleanup, { requested: 1, removed: 1, retainedShared: 0, pending: 0 });
    assert.equal(cloud.requests.filter((x) => x.url.endsWith('/image/destroy')).length, 1);
  });

  it('category deletion: 409 while products exist; succeeds once empty; the lock never leaks', async () => {
    const cat = await mkCategory('fixture-del');
    const p = await mkProduct(cat);
    const blocked = await delCategory(cat);
    assert.equal(blocked.status, 409); assert.equal(j(blocked).error?.code, 'category_in_use');
    assert.equal((await Category.findById(cat).lean())?.deleteLockedAt ?? null, null);
    await delProduct(p.id);
    assert.equal((await delCategory(cat)).status, 200);
    assert.equal(await Category.exists({ _id: cat }), null);
    assert.equal((await delCategory(cat)).status, 404);
  });

  it('category deletion vs concurrent product creation: no product is ever left pointing at a deleted category', async () => {
    const seen = new Set<string>();
    for (let i = 0; i < 40; i++) {
      const cat = await mkCategory('fixture-race-' + i);
      const [c, d] = await Promise.all([
        admin.handleCreateProduct(provider, request('/api/admin/products', { body: body(cat) })),
        delCategory(cat),
      ]);
      seen.add(`${c.status}/${d.status}`);
      const exists = !!(await Category.exists({ _id: cat }));
      const refs = await Product.countDocuments({ categoryId: cat });
      assert.ok(exists || refs === 0, `iteration ${i}: orphaned product (create ${c.status}, delete ${d.status})`);
      assert.ok(!(c.status === 201 && d.status === 200), `iteration ${i}: both succeeded`);
      // A 400 is only legitimate when the delete already won and the category is gone ("category does not exist"); never while it still exists.
      if (c.status === 400) assert.ok(d.status === 200 && !exists, `iteration ${i}: create answered 400 although the category still exists (delete ${d.status})`);
      if (exists) assert.equal((await Category.findById(cat).lean())?.deleteLockedAt ?? null, null, `iteration ${i}: lock leaked`);
    }
    assert.ok([...seen].every((s) => ['201/409', '409/200', '409/409', '400/200'].includes(s)), [...seen].join(','));
  });

  it('an abandoned (stale) lock expires and no longer blocks products or deletion', async () => {
    const cat = await mkCategory('fixture-stale');
    await Category.updateOne({ _id: cat }, { $set: { deleteLockedAt: new Date(Date.now() - 5 * 60_000) } });
    assert.equal((await admin.handleCreateProduct(provider, request('/api/admin/products', { body: body(cat) }))).status, 201);
    await Category.updateOne({ _id: cat }, { $set: { deleteLockedAt: new Date() } }); // a live lock blocks assignment
    assert.equal((await admin.handleCreateProduct(provider, request('/api/admin/products', { body: body(cat) }))).status, 409);
    assert.equal((await delCategory(cat)).status, 409); // busy (live lock)
    await Category.updateOne({ _id: cat }, { $set: { deleteLockedAt: null } });
  });

  it('dashboard counts, search, filters and pagination read real data', async () => {
    const d = j(await admin.handleDashboard(provider, request('/api/admin/dashboard'))).counts!;
    assert.equal(d.totalProducts, await Product.countDocuments({}));
    assert.equal(d.published, await Product.countDocuments({ status: 'published' }));
    assert.equal(d.archived, await Product.countDocuments({ status: 'archived' }));
    assert.equal(d.totalCategories, await Category.countDocuments({}));
    const found = await admin.handleListProducts(provider, request('/api/admin/products?q=' + encodeURIComponent('.*')));
    assert.equal(found.status, 200);
    assert.deepEqual(j(found).items, [], 'regex characters are matched literally');
    const paged = await admin.handleListProducts(provider, request('/api/admin/products?limit=2&page=1&status=active'));
    assert.equal(paged.status, 200);
    assert.ok((j(paged).items ?? []).length <= 2);
    assert.equal((await admin.handleListProducts(provider, request('/api/admin/products?limit=1000'))).status, 400);
  });
});
