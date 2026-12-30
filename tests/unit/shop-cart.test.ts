import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as h from '../../src/lib/shop/handlers';
import { addItem, setQuantity, viewCart } from '../../src/lib/shop/cart';
import { memoryShopRepo, shopWorld } from './helpers/shop-fixtures';

type Line = { productId: string; quantity: number; unitPricePaise: number; issue: string | null; lineTotalPaise: number };
const cartOf = (b: unknown) => b as { lines: Line[]; subtotalPaise: number; shippingPaise: number; totalPaise: number; canCheckout: boolean };
const add = (w: Awaited<ReturnType<typeof shopWorld>>, productId: string, quantity: unknown, who: 'a' | 'b' = 'a') =>
  h.handleAddToCart(w.provider, w.request('/api/cart/items', { who, body: { productId, quantity } }));

describe('cart: adding, updating, removing', () => {
  it('adds a product, re-prices from live data and totals in integer paise', async () => {
    const w = await shopWorld({ shippingFeePaise: 4900 });
    const p = w.mem.addProduct({ pricePaise: 49900, stock: 5 });
    const single = cartOf((await add(w, p.id, 1)).body);
    assert.deepEqual([single.subtotalPaise, single.shippingPaise, single.totalPaise], [49900, 4900, 54800]);
    const r = await add(w, p.id, 1);
    assert.equal(r.status, 200);
    const c = cartOf(r.body);
    assert.deepEqual([c.subtotalPaise, c.shippingPaise, c.totalPaise, c.canCheckout], [99800, 0, 99800, true]);
    assert.equal(r.headers['Cache-Control'], 'no-store');
    assert.match(r.headers['Server-Timing'], /^setup;dur=\d+, session;dur=\d+, cart;dur=\d+$/);
    const failed = await add(w, p.id, 5);
    assert.equal(failed.status, 409);
    assert.equal(failed.headers['Server-Timing'], undefined);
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

describe('cart write responses', () => {
  it('prices every line in one batch with no read after a successful write', async t => {
    const world = memoryShopRepo();
    const { repo } = world;
    const ctx = { repo, shippingFeePaise: 5000 };
    const a = world.addProduct(), b = world.addProduct();
    const read = t.mock.method(repo, 'getCart');
    const find = t.mock.method(repo, 'findProducts', async (ids: string[]) =>
      ids.map(id => ({ ...world.products.get(id)! })).reverse());
    const first = await addItem(ctx, 'customer', { productId: a.id, quantity: 1 });
    assert.ok(first.ok);
    assert.equal(first.data.version, 1);
    world.products.get(a.id)!.pricePaise = 9900;
    const second = await addItem(ctx, 'customer', { productId: b.id, quantity: 1 });
    assert.ok(second.ok);
    assert.equal(second.data.version, 2);
    assert.equal(second.data.lines[0].unitPricePaise, 9900);
    const more = await addItem(ctx, 'customer', { productId: b.id, quantity: 1 });
    assert.ok(more.ok);
    const update = await setQuantity(ctx, 'customer', b.id, { quantity: 3 });
    assert.ok(update.ok);
    assert.equal(update.data.version, 4);
    assert.equal(read.mock.callCount(), 4);
    assert.deepEqual(find.mock.calls.map(call => call.arguments[0]), [[a.id], [a.id, b.id], [a.id, b.id], [a.id, b.id]]);
    assert.deepEqual(update.data, await viewCart(ctx, 'customer'));
  });

  it('refreshes both stock and cart on a conflicting write', async t => {
    const world = memoryShopRepo();
    const ctx = { repo: world.repo, shippingFeePaise: 0 };
    const gift = world.addProduct();
    const write = t.mock.method(world.repo, 'compareAndSetCart', async () => {
      world.carts.set('customer', { userId: 'customer', items: [{ productId: gift.id, quantity: 1 }], version: 1 });
      world.products.get(gift.id)!.stock = 1;
      return false;
    });
    const result = await addItem(ctx, 'customer', { productId: gift.id, quantity: 1 });
    assert.ok(!result.ok);
    assert.equal(result.code, 'insufficient_stock');
    assert.equal(write.mock.callCount(), 1);
  });
});
