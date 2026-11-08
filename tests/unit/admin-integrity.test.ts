/**
 * Integrity and safety rules beyond plain CRUD:
 *   - Cloudinary cleanup never deletes shared assets and never over-reports success
 *   - category deletion is safe against concurrent product assignment
 *   - the Milestone-5 deletion seam is honoured
 *   - archiving keeps history and removes the product from the PUBLIC catalogue API
 *   - admin responses are never cacheable and never leak secrets
 */
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, it } from 'node:test';
import { CATEGORY_LOCK_TTL_MS } from '../../src/lib/admin/constants';
import * as h from '../../src/lib/admin/handlers';
import * as pub from '../../src/lib/catalogue/handlers';
import { endpoints } from './helpers/admin-endpoints';
import { adminWorld, CAT_A, CAT_B, CLOUD, ownedImage, productBody, publicCatalogueOf } from './helpers/admin-fixtures';
import { quietly } from './helpers/auth-fixtures';

type W = Awaited<ReturnType<typeof adminWorld>>;
type Json = { error?: { code: string; problems?: { field: string }[] }; product?: Record<string, unknown>; imageCleanup?: { requested: number; removed: number; retainedShared: number; pending: number }; deleted?: boolean };
const j = (r: h.ApiResult) => r.body as Json;
const destroys = (w: W) => w.cloud.requests.filter((x) => x.url.endsWith('/image/destroy'));

async function create(w: W, over: Record<string, unknown> = {}) {
  const r = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody(over) }));
  assert.equal(r.status, 201, JSON.stringify(r.body));
  return (r.body as { product: { id: string; slug: string } }).product;
}
const patch = (w: W, id: string, data: unknown) => h.handleUpdateProduct(w.provider, w.request('/api/admin/products/' + id, { method: 'PATCH', body: data }), id);
const del = (w: W, id: string) => h.handleDeleteProduct(w.provider, w.request('/api/admin/products/' + id, { method: 'DELETE' }), id);
const delCat = (w: W, id: string) => h.handleDeleteCategory(w.provider, w.request('/api/admin/categories/' + id, { method: 'DELETE' }), id);
const mkCat = async (w: W, slug: string) => ((await h.handleCreateCategory(w.provider, w.request('/api/admin/categories', { body: { name: 'Fixture ' + slug, slug } }))).body as { category: { id: string } }).category.id;

describe('Cloudinary cleanup is safe and honest', () => {
  it('never deletes an asset another product still references; deletes it once the last reference is gone', async () => {
    const w = await adminWorld();
    const a = await create(w, { images: [ownedImage(1)] });
    const b = await create(w, { images: [ownedImage(1)] }); // same asset, second product
    const first = await del(w, a.id);
    assert.equal(first.status, 200);
    assert.deepEqual(j(first).imageCleanup, { requested: 1, removed: 0, retainedShared: 1, pending: 0 });
    assert.equal(destroys(w).length, 0, 'the shared asset must not be destroyed');
    assert.equal(w.mem.products.get(b.id)!.images[0].publicId, 'unbox-love/products/img1');
    const second = await del(w, b.id);
    assert.deepEqual(j(second).imageCleanup, { requested: 1, removed: 1, retainedShared: 0, pending: 0 });
    assert.equal(destroys(w).length, 1);
  });

  it('removing images in an edit: shared ones are kept, unshared ones are removed', async () => {
    const w = await adminWorld();
    const a = await create(w, { images: [ownedImage(1), ownedImage(2)] });
    await create(w, { images: [ownedImage(1)] });
    const r = await patch(w, a.id, { images: [] });
    assert.equal(r.status, 200);
    assert.deepEqual(j(r).imageCleanup, { requested: 2, removed: 1, retainedShared: 1, pending: 0 });
    assert.deepEqual(destroys(w).map((d) => d.form.get('public_id')), ['unbox-love/products/img2']);
  });

  it('a failed Cloudinary delete is reported as PENDING (never as removed), is logged safely, and the write still succeeds', async () => {
    for (const fail of ['destroy_error', 'throw', 'reject'] as const) {
      const w = await adminWorld({ cloudFail: { fail } });
      const p = await create(w, { images: [ownedImage(7)] });
      const { result, logged } = await quietly(() => del(w, p.id));
      assert.equal(result.status, 200, fail);
      assert.equal(j(result).deleted, true);
      assert.deepEqual(j(result).imageCleanup, { requested: 1, removed: 0, retainedShared: 0, pending: 1 }, fail);
      assert.match(logged, /cleanup pending/);
      assert.match(logged, /unbox-love\/products\/img7/);
      assert.equal(/secret-host|secret-detail|Invalid Signature/.test(logged + JSON.stringify(result.body)), false, fail);
      assert.equal(logged.includes(CLOUD.apiSecret), false);
    }
  });

  it('keeps the asset (pending) when Cloudinary is not configured or the reference check fails', async () => {
    const w = await adminWorld({ cloudinary: null });
    const stored = await create(w);
    w.mem.products.set(stored.id, { ...w.mem.products.get(stored.id)!, images: [{ url: ownedImage(3).url, alt: 'x', publicId: ownedImage(3).publicId }] });
    const r = await quietly(() => del(w, stored.id));
    assert.deepEqual(j(r.result).imageCleanup, { requested: 1, removed: 0, retainedShared: 0, pending: 1 });
    assert.equal(w.cloud.requests.length, 0);

    const w2 = await adminWorld();
    const p = await create(w2, { images: [ownedImage(4)] });
    w2.mem.hooks.countThrows = true;
    const r2 = await quietly(() => del(w2, p.id));
    assert.deepEqual(j(r2.result).imageCleanup, { requested: 1, removed: 0, retainedShared: 0, pending: 1 });
    assert.equal(destroys(w2).length, 0, 'safety could not be proven, so nothing was deleted');
  });

  it('only ever touches our own folder; foreign or odd ids are ignored entirely', async () => {
    const w = await adminWorld();
    const p = await create(w);
    w.mem.products.set(p.id, { ...w.mem.products.get(p.id)!, images: [
      { url: 'https://legacy.example/a.jpg', alt: 'x', publicId: 'someone-else/asset' },
      { url: 'https://legacy.example/b.jpg', alt: 'x', publicId: 'unbox-love/products/../../etc' },
    ] });
    const r = await del(w, p.id);
    assert.deepEqual(j(r).imageCleanup, { requested: 0, removed: 0, retainedShared: 0, pending: 0 });
    assert.equal(w.cloud.requests.length, 0);
  });

  it('"already gone" counts as removed; a refused or failed write triggers no cleanup at all', async () => {
    const w = await adminWorld({ cloudFail: { fail: 'destroy_not_found' } });
    const p = await create(w, { images: [ownedImage(1)] });
    assert.equal(j(await del(w, p.id)).imageCleanup!.removed, 1);

    const w2 = await adminWorld();
    const pub1 = await create(w2, { status: 'published', images: [ownedImage(1)] });
    assert.equal((await del(w2, pub1.id)).status, 409);          // published: refused
    w2.deps.repo.updateProduct = async () => { throw new Error('write failed'); };
    assert.equal((await quietly(() => patch(w2, pub1.id, { name: 'Renamed Fixture Product' }))).result.status, 500);
    assert.equal(w2.cloud.requests.length, 0);
  });
});

describe('category deletion under concurrency', () => {
  it('a product created while the category is being deleted is refused (409) and not stored', async () => {
    const w = await adminWorld();
    const cat = await mkCat(w, 'racy-one');
    let createRes: h.ApiResult | undefined;
    w.mem.hooks.afterCount = async () => {            // runs after the delete flow counted 0 products
      w.mem.hooks.afterCount = undefined;
      createRes = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ categoryId: cat }) }));
    };
    const r = await delCat(w, cat);
    assert.equal(r.status, 200);
    assert.equal(createRes!.status, 409);
    assert.equal(j(createRes!).error?.code, 'category_unavailable');
    assert.equal([...w.mem.products.values()].filter((p) => p.categoryId === cat).length, 0);
    assert.equal(w.mem.calls.inserts, 0, 'refused up front: nothing was even inserted');
  });

  it('a product whose pre-check passed before the lock but whose insert lands after the count is rolled back (no orphan)', async () => {
    const w = await adminWorld();
    const cat = await mkCat(w, 'racy-two');
    let delRes: h.ApiResult | undefined;
    w.mem.hooks.beforeInsert = async () => {          // the whole deletion happens between the service's check and the insert
      w.mem.hooks.beforeInsert = undefined;
      delRes = await delCat(w, cat);
    };
    const r = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ categoryId: cat }) }));
    assert.equal(delRes!.status, 200, 'the empty category was deleted');
    assert.equal(r.status, 409);
    assert.equal(j(r).error?.code, 'category_unavailable');
    assert.equal(w.mem.products.size, 0, 'the just-inserted product was undone');
    assert.equal(w.mem.categories.has(cat), false);
  });

  it('a product inserted while a deletion is only locked (not yet counted) is rolled back and the category survives the abort', async () => {
    const w = await adminWorld();
    const cat = await mkCat(w, 'racy-three');
    w.mem.hooks.beforeInsert = async () => { w.mem.hooks.beforeInsert = undefined; await w.deps.repo.beginCategoryDeletion(cat, new Date()); };
    const r = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ categoryId: cat }) }));
    assert.equal(r.status, 409);
    assert.equal(w.mem.products.size, 0);
    await w.deps.repo.releaseCategoryDeletion(cat);
    assert.equal((await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ categoryId: cat }) }))).status, 201);
  });

  it('moving a product into a category that starts deleting is undone and the product stays where it was', async () => {
    const w = await adminWorld();
    const p = await create(w, { categoryId: CAT_B });
    const cat = await mkCat(w, 'racy-four');
    const original = w.deps.repo.updateProduct;
    w.deps.repo.updateProduct = async (id, input) => { const r = await original(id, input); await w.deps.repo.beginCategoryDeletion(cat, new Date()); return r; };
    const r = await patch(w, p.id, { categoryId: cat });
    assert.equal(r.status, 409);
    assert.equal(w.mem.products.get(p.id)!.categoryId, CAT_B);
  });

  it('refuses with 409 while products exist, releases the lock, and a later attempt after clearing succeeds', async () => {
    const w = await adminWorld();
    const cat = await mkCat(w, 'in-use');
    const p = await create(w, { categoryId: cat });
    const r = await delCat(w, cat);
    assert.equal(r.status, 409);
    assert.equal(j(r).error?.code, 'category_in_use');
    assert.equal(w.mem.locks.size, 0, 'the lock must be released after an aborted deletion');
    assert.equal((await create(w, { categoryId: cat })).id.length, 24, 'the category accepts products again');
    for (const id of [...w.mem.products.keys()]) await del(w, id);
    assert.equal((await delCat(w, cat)).status, 200);
    void p;
  });

  it('never leaves the category locked after a failure, and reports a generic error', async () => {
    const w = await adminWorld();
    const cat = await mkCat(w, 'boom');
    w.mem.hooks.afterCount = async () => { w.mem.hooks.afterCount = undefined; throw new Error('db blip secret-host'); };
    const { result, logged } = await quietly(() => delCat(w, cat));
    assert.equal(result.status, 500);
    assert.equal(/secret-host/.test(JSON.stringify(result.body) + logged), false);
    assert.equal(w.mem.locks.size, 0);
    assert.equal((await delCat(w, cat)).status, 200);
  });

  it('a live lock blocks a second deletion (409 busy); an abandoned lock expires after the TTL', async () => {
    let now = Date.UTC(2026, 0, 1, 12, 0, 0);
    const w = await adminWorld({ now: () => new Date(now) });
    const cat = await mkCat(w, 'stale');
    await w.deps.repo.beginCategoryDeletion(cat, new Date(now)); // a crashed request left this behind
    const busy = await delCat(w, cat);
    assert.equal(busy.status, 409);
    assert.equal(j(busy).error?.code, 'category_busy');
    assert.equal((await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ categoryId: cat }) }))).status, 409, 'locked categories refuse products');
    now += CATEGORY_LOCK_TTL_MS + 1;
    assert.equal((await delCat(w, cat)).status, 200, 'the stale lock no longer blocks');
  });

  it('stress: random interleavings of "create product" vs "delete category" never leave a product pointing at a deleted category', async () => {
    const w = await adminWorld({ jitter: true });
    const seen = new Set<string>();
    for (let i = 0; i < 120; i++) {
      const cat = await mkCat(w, 'stress-' + i);
      const [c, d] = await Promise.all([
        h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ categoryId: cat }) })),
        delCat(w, cat),
      ]);
      seen.add(`${c.status}/${d.status}`);
      const exists = w.mem.categories.has(cat);
      const refs = [...w.mem.products.values()].filter((p) => p.categoryId === cat).length;
      assert.ok(exists || refs === 0, `iteration ${i}: orphaned product (create ${c.status}, delete ${d.status})`);
      assert.ok(!(c.status === 201 && d.status === 200), `iteration ${i}: both succeeded`);
      assert.equal(w.mem.locks.has(cat), false, `iteration ${i}: lock leaked`);
    }
    assert.ok([...seen].every((s) => ['201/409', '409/200', '409/409'].includes(s)), [...seen].join(','));
  });
});

describe('Milestone 5 deletion seam', () => {
  it('refuses to delete a product that order items reference (409) and still allows archiving it', async () => {
    const w = await adminWorld();
    const p = await create(w, { images: [ownedImage(1)] });
    w.mem.orderRefs.add(p.id); // what Milestone 5's repository will report once orders exist
    const r = await del(w, p.id);
    assert.equal(r.status, 409);
    assert.equal(j(r).error?.code, 'product_in_orders');
    assert.equal(w.mem.products.size, 1);
    assert.equal(w.cloud.requests.length, 0, 'nothing was cleaned up for a refused delete');
    assert.equal((await patch(w, p.id, { status: 'archived' })).status, 200);
    assert.equal((await del(w, p.id)).status, 409, 'archived-but-ordered products still cannot be deleted');
  });
});

describe('archiving keeps history and hides the product from the PUBLIC catalogue', () => {
  const publicList = async (w: W) => {
    const r = await pub.handleListProducts(async () => publicCatalogueOf(w.mem), new URLSearchParams('limit=48'));
    assert.equal(r.status, 200);
    return (r.body as { items: { name: string }[] }).items.map((i) => i.name);
  };
  const publicGet = async (w: W, key: string) => (await pub.handleGetProduct(async () => publicCatalogueOf(w.mem), key)).status;

  it('published -> visible; archived -> gone from list and detail (by id and slug); restored -> visible again', async () => {
    const w = await adminWorld();
    const p = await create(w, { name: 'Public Fixture', status: 'published', images: [ownedImage(1)] });
    assert.deepEqual(await publicList(w), ['Public Fixture']);
    assert.equal(await publicGet(w, p.id), 200);
    assert.equal(await publicGet(w, p.slug), 200);

    assert.equal((await patch(w, p.id, { status: 'archived' })).status, 200);
    assert.deepEqual(await publicList(w), []);
    assert.equal(await publicGet(w, p.id), 404);
    assert.equal(await publicGet(w, p.slug), 404);

    assert.equal((await patch(w, p.id, { status: 'published' })).status, 200);
    assert.deepEqual(await publicList(w), ['Public Fixture']);
  });

  it('archiving destroys no historical data: every field, image and timestamp is still there, and the SKU/slug stay reserved', async () => {
    const w = await adminWorld();
    const p = await create(w, { status: 'published', images: [ownedImage(1, 'Pink hamper')], comparePricePaise: 59900, stock: 6, occasions: ['birthday'], featured: true });
    const before = w.mem.products.get(p.id)!;
    const r = await patch(w, p.id, { status: 'archived' });
    assert.equal(r.status, 200);
    assert.deepEqual(j(r).imageCleanup, { requested: 0, removed: 0, retainedShared: 0, pending: 0 });
    assert.equal(w.cloud.requests.length, 0, 'archiving must not touch Cloudinary');
    const after = w.mem.products.get(p.id)!;
    assert.deepEqual({ ...after, status: 'x', updatedAt: before.updatedAt }, { ...before, status: 'x' });
    const reuse = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ sku: before.sku }) }));
    assert.equal(reuse.status, 409, 'an archived product keeps its SKU');
    assert.equal((await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ slug: before.slug }) }))).status, 409);
  });

  it('drafts and products in hidden categories are not public either', async () => {
    const w = await adminWorld();
    await create(w, { name: 'Draft One', status: 'draft' });
    const p = await create(w, { name: 'Visible One', status: 'published', images: [ownedImage(1)] });
    assert.deepEqual(await publicList(w), ['Visible One']);
    assert.equal((await h.handleUpdateCategory(w.provider, w.request('/api/admin/categories/' + CAT_A, { method: 'PATCH', body: { visible: false } }), CAT_A)).status, 200);
    assert.deepEqual(await publicList(w), []);
    assert.equal(await publicGet(w, p.id), 404);
    await h.handleUpdateCategory(w.provider, w.request('/api/admin/categories/' + CAT_A, { method: 'PATCH', body: { visible: true } }), CAT_A);
    assert.deepEqual(await publicList(w), ['Visible One']);
  });
});

describe('admin responses are never cacheable and never leak secrets', () => {
  it('every endpoint sends Cache-Control: no-store on success AND on every error path', async () => {
    const w = await adminWorld();
    const results: { name: string; r: h.ApiResult }[] = [];
    for (const e of endpoints) {
      for (const o of [{ who: 'anon' as const }, { who: 'forged' as const }, { who: 'customer' as const }, { who: 'owner' as const }, { who: 'owner' as const, csrf: false }]) {
        results.push({ name: `${e.name} (${o.who}${o.csrf === false ? ', no csrf' : ''})`, r: await e.call(w, o) });
      }
    }
    assert.ok(new Set(results.map((x) => x.r.status)).size >= 4, 'expected a spread of 2xx/4xx statuses');
    for (const { name, r } of results) assert.equal(r.headers['Cache-Control'], 'no-store', `${name} -> ${r.status}`);
  });

  it('no response body or header carries the API secret, a password hash, a token hash or a session cookie', async () => {
    const w = await adminWorld();
    await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ images: [ownedImage(1)] }) }));
    const sessionToken = w.owner.cookie.split('=')[1];
    const forbidden = [CLOUD.apiSecret, CLOUD.apiKey, 'passwordHash', 'tokenHash', sessionToken, 'scrypt'];
    for (const e of endpoints) {
      const r = await e.call(w, { who: 'owner' });
      const text = JSON.stringify(r.body) + JSON.stringify(r.headers);
      for (const f of forbidden) assert.equal(text.includes(f), false, `${e.name} leaked ${f.slice(0, 6)}…`);
      assert.equal('Set-Cookie' in r.headers, false, e.name);
    }
  });

  it('next.config.ts marks /admin pages and /api/admin as private + no-store + noindex', async () => {
    const mod = (await import(pathToFileURL(join(process.cwd(), 'next.config.ts')).href)) as { default: { headers?: () => Promise<{ source: string; headers: { key: string; value: string }[] }[]> } };
    const rules = await mod.default.headers!();
    for (const source of ['/admin', '/admin/:path*', '/api/admin/:path*']) {
      const rule = rules.find((x) => x.source === source);
      assert.ok(rule, 'missing header rule for ' + source);
      const cc = rule!.headers.find((x) => x.key === 'Cache-Control')?.value ?? '';
      assert.match(cc, /no-store/);
      assert.match(cc, /private/);
      assert.match(rule!.headers.find((x) => x.key === 'X-Robots-Tag')?.value ?? '', /noindex/);
    }
  });
});
