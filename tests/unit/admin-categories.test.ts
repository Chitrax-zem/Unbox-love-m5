import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as h from '../../src/lib/admin/handlers';
import { adminWorld, CAT_A, productBody } from './helpers/admin-fixtures';

type Body = { error?: { code: string; message: string; problems?: { field: string; reason: string }[] }; category?: Record<string, unknown>; items?: Record<string, unknown>[]; pagination?: Record<string, number> };
const body = (r: h.ApiResult) => r.body as Body;
type W = Awaited<ReturnType<typeof adminWorld>>;
const create = (w: W, data: unknown) => h.handleCreateCategory(w.provider, w.request('/api/admin/categories', { body: data }));
const patch = (w: W, id: string, data: unknown) => h.handleUpdateCategory(w.provider, w.request('/api/admin/categories/' + id, { method: 'PATCH', body: data }), id);
const del = (w: W, id: string) => h.handleDeleteCategory(w.provider, w.request('/api/admin/categories/' + id, { method: 'DELETE' }), id);

describe('categories', () => {
  it('creates with defaults (visible, order 0) and returns the owner DTO', async () => {
    const w = await adminWorld();
    const r = await create(w, { name: 'Fixture Gifts', slug: 'fixture-gifts' });
    assert.equal(r.status, 201);
    assert.deepEqual({ ...body(r).category, id: undefined, createdAt: undefined, updatedAt: undefined },
      { id: undefined, slug: 'fixture-gifts', name: 'Fixture Gifts', description: '', order: 0, visible: true, productCount: 0, createdAt: undefined, updatedAt: undefined });
  });

  it('rejects invalid data and unknown fields', async () => {
    const w = await adminWorld();
    const bads: unknown[] = [
      { name: 'x', slug: 'ok-slug' }, { name: 'Fixture', slug: 'Bad Slug' }, { name: 'Fixture', slug: 'a'.repeat(101) },
      { name: 'Fixture', slug: 'f'.repeat(24) }, { name: 'Fixture', slug: 'ok-slug', order: -1 }, { name: 'Fixture', slug: 'ok-slug', order: 1.5 },
      { name: 'Fixture', slug: 'ok-slug', order: 10000 }, { name: 'Fixture', slug: 'ok-slug', visible: 'yes' },
      { name: 'Fixture', slug: 'ok-slug', role: 'owner' }, { name: 'Fixture', slug: 'ok-slug', _id: 'a'.repeat(24) }, [], 'x', null,
    ];
    for (const b of bads) assert.equal((await create(w, b)).status, 400, JSON.stringify(b));
    assert.equal(w.mem.categories.size, 2);
  });

  it('rejects a duplicate slug on create and on update', async () => {
    const w = await adminWorld();
    const r = await create(w, { name: 'Another', slug: 'fixture-cat-a' });
    assert.equal(r.status, 409);
    assert.equal(body(r).error?.code, 'slug_taken');
    const made = body(await create(w, { name: 'Third One', slug: 'third-one' })).category as { id: string };
    assert.equal((await patch(w, made.id, { slug: 'fixture-cat-a' })).status, 409);
    assert.equal((await patch(w, made.id, { slug: 'third-one', name: 'Third Renamed' })).status, 200);
  });

  it('updates name, order and visibility; keeps unspecified fields; rejects protected fields', async () => {
    const w = await adminWorld();
    const r = await patch(w, CAT_A, { order: 7, visible: false });
    assert.equal(r.status, 200);
    assert.equal(body(r).category!.order, 7);
    assert.equal(body(r).category!.visible, false);
    assert.equal(body(r).category!.name, 'Fixture Category A');
    for (const bad of [{ order: -1 }, { order: 2.5 }, { visible: 1 }, { _id: 'x' }, { productCount: 5 }, { createdAt: 'x' }, {}]) {
      assert.equal((await patch(w, CAT_A, bad)).status, 400, JSON.stringify(bad));
    }
    assert.equal((await patch(w, 'd'.repeat(24), { order: 1 })).status, 404);
    assert.equal((await patch(w, 'bad-id', { order: 1 })).status, 400);
  });

  it('lists with product counts, search and pagination', async () => {
    const w = await adminWorld();
    await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody() }));
    await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody() }));
    const all = await h.handleListCategories(w.provider, w.request('/api/admin/categories'));
    assert.equal(all.status, 200);
    const counts = Object.fromEntries((body(all).items ?? []).map((c) => [c.slug, c.productCount]));
    assert.deepEqual(counts, { 'fixture-cat-a': 2, 'fixture-cat-b': 0 });
    const found = await h.handleListCategories(w.provider, w.request('/api/admin/categories?q=cat-b'));
    assert.deepEqual((body(found).items ?? []).map((c) => c.slug), ['fixture-cat-b']);
    assert.equal(body(await h.handleListCategories(w.provider, w.request('/api/admin/categories?limit=1'))).pagination!.totalPages, 2);
    assert.equal((await h.handleListCategories(w.provider, w.request('/api/admin/categories?limit=999'))).status, 400);
  });

  it('deletes an empty category', async () => {
    const w = await adminWorld();
    const r = await del(w, CAT_A);
    assert.equal(r.status, 200);
    assert.equal(w.mem.categories.has(CAT_A), false);
    assert.equal((await del(w, CAT_A)).status, 404);
    assert.equal((await del(w, 'nope')).status, 400);
  });

  it('REFUSES to delete a category that still has products (no orphans), whatever their status', async () => {
    const w = await adminWorld();
    const made = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody({ status: 'archived' }) }));
    assert.equal(made.status, 201);
    const r = await del(w, CAT_A);
    assert.equal(r.status, 409);
    assert.equal(body(r).error?.code, 'category_in_use');
    assert.match(body(r).error!.message, /1 product still uses/);
    assert.equal(w.mem.categories.has(CAT_A), true);
    // after the product is removed the category can go
    const id = [...w.mem.products.keys()][0];
    assert.equal((await h.handleDeleteProduct(w.provider, w.request('/api/admin/products/' + id, { method: 'DELETE' }), id)).status, 200);
    assert.equal((await del(w, CAT_A)).status, 200);
  });

  it('does not report success if the delete did not happen', async () => {
    const w = await adminWorld();
    w.deps.repo.deleteLockedCategory = async () => false;
    assert.equal((await del(w, CAT_A)).status, 404);
  });
});
