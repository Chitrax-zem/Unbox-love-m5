import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { MAX_STOCK } from '../../src/lib/catalogue/constants';
import * as h from '../../src/lib/admin/handlers';
import { adminWorld, productBody } from './helpers/admin-fixtures';

type Body = { error?: { problems?: { field: string; reason: string }[] }; product?: Record<string, unknown> };
const body = (r: h.ApiResult) => r.body as Body;
type W = Awaited<ReturnType<typeof adminWorld>>;
async function made(w: W, over: Record<string, unknown> = {}) {
  const r = await h.handleCreateProduct(w.provider, w.request('/api/admin/products', { body: productBody(over) }));
  return (r.body as { product: { id: string } }).product.id;
}
const setStock = (w: W, id: string, data: unknown, o: { who?: 'owner' | 'customer' | 'anon' } = {}) =>
  h.handleSetStock(w.provider, w.request('/api/admin/inventory/' + id, { method: 'PATCH', body: data, ...o }), id);

describe('inventory stock updates', () => {
  it('sets an absolute stock and reports the stock status', async () => {
    const w = await adminWorld();
    const id = await made(w, { stock: 10 });
    assert.equal(body(await setStock(w, id, { expectedStock: 10, stock: 2 })).product!.stockStatus, 'low_stock');
    assert.equal(body(await setStock(w, id, { expectedStock: 2, stock: 0 })).product!.stockStatus, 'out_of_stock');
    const r = await setStock(w, id, { expectedStock: 0, stock: 25 });
    assert.equal(r.status, 200);
    assert.equal(body(r).product!.stock, 25);
    assert.equal(body(r).product!.stockStatus, 'in_stock');
    assert.equal(w.mem.products.get(id)!.stock, 25);
  });

  it('accepts the boundaries 0 and the maximum', async () => {
    const w = await adminWorld();
    const id = await made(w, { stock: MAX_STOCK });
    assert.equal((await setStock(w, id, { expectedStock: MAX_STOCK, stock: 0 })).status, 200);
    assert.equal(w.mem.products.get(id)!.stock, 0);
    assert.equal((await setStock(w, id, { expectedStock: 0, stock: MAX_STOCK })).status, 200);
    assert.equal(w.mem.products.get(id)!.stock, MAX_STOCK);
  });

  it('refuses a stale inventory edit and preserves the newer stock count', async () => {
    const w = await adminWorld();
    const id = await made(w, { stock: 6 });
    assert.equal((await setStock(w, id, { expectedStock: 6, stock: 4 })).status, 200);
    const stale = await setStock(w, id, { expectedStock: 6, stock: 7 });
    assert.equal(stale.status, 409);
    assert.equal((stale.body as { error: { code: string } }).error.code, 'stock_changed');
    assert.equal(w.mem.products.get(id)!.stock, 4);
  });

  it('rejects negative, decimal, non-numeric, non-finite and above-maximum stock without changing anything', async () => {
    const w = await adminWorld();
    const id = await made(w, { stock: 6 });
    for (const bad of [-1, 1.5, '5', null, true, [], {}, MAX_STOCK + 1, 1e9]) {
      const r = await setStock(w, id, { expectedStock: 6, stock: bad });
      assert.equal(r.status, 400, JSON.stringify(bad));
      assert.equal(body(r).error?.problems?.[0]?.field, 'stock');
    }
    const inf = await h.handleSetStock(w.provider, w.request('/api/admin/inventory/' + id, { method: 'PATCH', rawBody: '{"expectedStock":6,"stock":1e999}' }), id);
    assert.equal(inf.status, 400);
    assert.equal(w.mem.products.get(id)!.stock, 6);
  });

  it('rejects missing stock and any other field (stock updates cannot change price, status, ...)', async () => {
    const w = await adminWorld();
    const id = await made(w);
    const expectedStock = w.mem.products.get(id)!.stock;
    for (const bad of [{}, { stock: 3 }, { expectedStock }, { expectedStock, stock: 3, pricePaise: 1 },
      { expectedStock, stock: 3, status: 'published' }, { expectedStock, stock: 3, _id: 'x' }, { price: 3 }, [], 5]) {
      assert.equal((await setStock(w, id, bad)).status, 400, JSON.stringify(bad));
    }
  });

  it('changes only the stock and leaves the other fields alone', async () => {
    const w = await adminWorld();
    const id = await made(w, { stock: 4, comparePricePaise: 59900 });
    const before = { ...w.mem.products.get(id)! };
    assert.equal((await setStock(w, id, { expectedStock: 4, stock: 9 })).status, 200);
    const after = w.mem.products.get(id)!;
    assert.equal(after.stock, 9);
    assert.deepEqual({ ...after, stock: 0, updatedAt: before.updatedAt }, { ...before, stock: 0 });
  });

  it('404 for a missing product, 400 for a malformed id', async () => {
    const w = await adminWorld();
    assert.equal((await setStock(w, 'c'.repeat(24), { expectedStock: 0, stock: 1 })).status, 404);
    assert.equal((await setStock(w, 'nope', { expectedStock: 0, stock: 1 })).status, 400);
  });

  it('unauthorised updates are rejected and change nothing', async () => {
    const w = await adminWorld();
    const id = await made(w, { stock: 6 });
    assert.equal((await setStock(w, id, { expectedStock: 6, stock: 99 }, { who: 'anon' })).status, 401);
    assert.equal((await setStock(w, id, { expectedStock: 6, stock: 99 }, { who: 'customer' })).status, 403);
    assert.equal(w.mem.products.get(id)!.stock, 6);
  });
});

it('allows just one simultaneous change from a reviewed count and keeps stock out of product edits', async () => {
  const w = await adminWorld();
  const id = await made(w, { stock: 4 });
  const changes = await Promise.all([0, 3].map(stock => setStock(w, id, { expectedStock: 4, stock })));
  assert.deepEqual(changes.map(result => result.status).sort(), [200, 409]);
  const saved = w.mem.products.get(id)!.stock;
  assert.equal(saved, body(changes.find(result => result.status === 200)!).product!.stock);
  const edit = (data: unknown) => h.handleUpdateProduct(w.provider,
    w.request('/api/admin/products/' + id, { method: 'PATCH', body: data }), id);
  assert.equal((await edit({ name: 'New gift name', stock: 4 })).status, 400);
  assert.equal((await edit({ name: 'New gift name' })).status, 200);
  assert.equal(w.mem.products.get(id)!.stock, saved);
});
