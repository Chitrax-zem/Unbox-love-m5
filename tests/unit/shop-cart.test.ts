import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as h from '../../src/lib/shop/handlers';
import { shopWorld } from './helpers/shop-fixtures';

type Line = { productId: string; quantity: number; unitPricePaise: number; issue: string | null; lineTotalPaise: number };
const cartOf = (b: unknown) => b as { lines: Line[]; subtotalPaise: number; shippingPaise: number; totalPaise: number; canCheckout: boolean };
const add = (w: Awaited<ReturnType<typeof shopWorld>>, productId: string, quantity: unknown, who: 'a' | 'b' = 'a') =>
  h.handleAddToCart(w.provider, w.request('/api/cart/items', { who, body: { productId, quantity } }));

describe('cart: adding, updating, removing', () => {
  it('adds a product, re-prices from live data and totals in integer paise', async () => {
    const w = await shopWorld({ shippingFeePaise: 4900 });
    const p = w.mem.addProduct({ pricePaise: 49900, stock: 5 });
    const r = await add(w, p.id, 2);
    assert.equal(r.status, 200);
    const c = cartOf(r.body);
    assert.deepEqual([c.subtotalPaise, c.shippingPaise, c.totalPaise, c.canCheckout], [99800, 4900, 104700, true]);
    assert.equal(r.headers['Cache-Control'], 'no-store');
  });
  it('adding the same product again increases the quantity; the stored cart has ids and quantities only', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    await add(w, p.id, 1); await add(w, p.id, 2);
    const stored = await w.mem.repo.getCart(w.userA.id);
    assert.deepEqual(stored!.items, [{ productId: p.id, quantity: 3 }]);
    assert.deepEqual(Object.keys(stored!.items[0]).sort(), ['productId', 'quantity']);
  });
  it('updates a quantity and removes a line; removing twice is harmless', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    await add(w, p.id, 1);
    const up = await h.handleSetCartQuantity(w.provider, w.request(`/api/cart/items/${p.id}`, { method: 'PATCH', body: { quantity: 4 } }), p.id);
    assert.equal(up.status, 200); assert.equal(cartOf(up.body).lines[0].quantity, 4);
    for (let i = 0; i < 2; i += 1) {
      const rm = await h.handleRemoveFromCart(w.provider, w.request(`/api/cart/items/${p.id}`, { method: 'DELETE' }), p.id);
      assert.equal(rm.status, 200); assert.equal(cartOf(rm.body).lines.length, 0);
    }
  });
  it('PATCH on a product that is not in the cart is a 404', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    const r = await h.handleSetCartQuantity(w.provider, w.request(`/api/cart/items/${p.id}`, { method: 'PATCH', body: { quantity: 1 } }), p.id);
    assert.equal(r.status, 404);
  });
});

describe('cart: stock and availability are enforced on the server', () => {
  it('refuses more than the stock, more than the per-order limit, and out-of-stock products (409)', async () => {
    const w = await shopWorld();
    const low = w.mem.addProduct({ stock: 2 }), none = w.mem.addProduct({ stock: 0 }), big = w.mem.addProduct({ stock: 50 });
    assert.equal((await add(w, low.id, 3)).status, 409);
    assert.equal((await add(w, none.id, 1)).status, 409);
    assert.equal((await add(w, big.id, 10)).status, 200);
    const over = await add(w, big.id, 1);
    assert.equal(over.status, 409); assert.equal((over.body as { error: { code: string } }).error.code, 'quantity_limit');
  });
  it('an unpublished/archived/hidden product (not purchasable) cannot be added', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ purchasable: false });
    const r = await add(w, p.id, 1);
    assert.equal(r.status, 409); assert.equal((r.body as { error: { code: string } }).error.code, 'product_unavailable');
    assert.equal(await w.mem.repo.getCart(w.userA.id), null);
  });
  it('a product archived AFTER it was added shows as unavailable and blocks checkout, but can still be removed', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    await add(w, p.id, 1);
    w.mem.products.get(p.id)!.purchasable = false;
    const v = await h.handleGetCart(w.provider, w.request('/api/cart'));
    assert.equal(cartOf(v.body).lines[0].issue, 'unavailable'); assert.equal(cartOf(v.body).canCheckout, false); assert.equal(cartOf(v.body).totalPaise, 0);
    assert.equal((await h.handleRemoveFromCart(w.provider, w.request(`/api/cart/items/${p.id}`, { method: 'DELETE' }), p.id)).status, 200);
  });
  it('stock lowering after adding is reported as insufficient_stock', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    await add(w, p.id, 4);
    w.mem.products.get(p.id)!.stock = 2;
    const v = cartOf((await h.handleGetCart(w.provider, w.request('/api/cart'))).body);
    assert.equal(v.lines[0].issue, 'insufficient_stock'); assert.equal(v.canCheckout, false);
  });
  it('a cart holds at most 20 different products', async () => {
    const w = await shopWorld();
    for (let i = 0; i < 20; i += 1) assert.equal((await add(w, w.mem.addProduct().id, 1)).status, 200);
    const r = await add(w, w.mem.addProduct().id, 1);
    assert.equal(r.status, 409); assert.equal((r.body as { error: { code: string } }).error.code, 'cart_full');
  });
});

describe('cart: client-supplied money and malformed input are rejected, never trusted', () => {
  it('rejects price / discount / total / unknown fields (strict schema)', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ pricePaise: 100000 });
    for (const extra of [{ pricePaise: 1 }, { price: 1 }, { discount: 90 }, { totalPaise: 1 }, { unitPricePaise: 1 }]) {
      const r = await h.handleAddToCart(w.provider, w.request('/api/cart/items', { body: { productId: p.id, quantity: 1, ...extra } }));
      assert.equal(r.status, 400, JSON.stringify(extra));
    }
    assert.equal(await w.mem.repo.getCart(w.userA.id), null);
  });
  it('rejects bad ids and quantities (0, negative, fractional, string, huge)', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    for (const q of [0, -1, 1.5, '2', 11, 1e9, null]) assert.equal((await add(w, p.id, q)).status, 400, String(q));
    assert.equal((await add(w, 'not-an-id', 1)).status, 400);
    assert.equal((await h.handleRemoveFromCart(w.provider, w.request('/api/cart/items/zzz', { method: 'DELETE' }), 'zzz')).status, 400);
  });
  it('requires JSON and a small body', async () => {
    const w = await shopWorld();
    assert.equal((await h.handleAddToCart(w.provider, w.request('/api/cart/items', { rawBody: 'productId=1', contentType: 'text/plain' }))).status, 415);
    assert.equal((await h.handleAddToCart(w.provider, w.request('/api/cart/items', { rawBody: JSON.stringify({ pad: 'x'.repeat(20000) }) }))).status, 413);
  });
});

describe('cart: every customer has a separate cart', () => {
  it("user B never sees or changes user A's cart", async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    await add(w, p.id, 2, 'a');
    assert.equal(cartOf((await h.handleGetCart(w.provider, w.request('/api/cart', { who: 'b' }))).body).lines.length, 0);
    await add(w, p.id, 1, 'b');
    assert.equal((await w.mem.repo.getCart(w.userA.id))!.items[0].quantity, 2);
  });
});
