const { it } = require('node:test');
const assert = require('node:assert/strict');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');

async function fixture(stock = 3, maxQtyPerLine = 10) {
  const user = { id: 'customer', role: 'customer' };
  const calls = [];
  const cart = quantity => ({ ok: true, data: { lines: [{ productId: 'a', quantity, stock }] } });
  const UL = {
    auth: { user: () => user }, emit() {}, config: { maxQtyPerLine },
    net: {
      get: async () => cart(1),
      patch: async (path, { quantity }) => {
        assert.equal(path, '/api/cart/items/a');
        calls.push(quantity);
        return cart(quantity);
      },
    },
  };
  vm.runInNewContext(readFileSync(join(__dirname, '../../preview/js/cart.js'), 'utf8'), { window: { UL } });
  await UL.cart.load();
  const tap = delta => UL.cart.adjustQty('a', delta);
  return { UL, user, calls, tap };
}

it('queues rapid taps against confirmed quantities and respects both limits', async () => {
  for (const limits of [[3, 10], [10, 3]]) {
    const { UL, calls, tap } = await fixture(...limits);
    await Promise.all([1, 1, 1, -1, -1, -1].map(tap));
    assert.deepEqual(calls, [2, 3, 2, 1]);
    assert.equal(UL.cart.qtyOf('a'), 1);
  }
});

it('does not count a rejected tap toward the next update', async () => {
  const { UL, calls, tap } = await fixture();
  const patch = UL.net.patch;
  UL.net.patch = async () => {
    UL.net.patch = patch;
    return { ok: false, status: 409 };
  };
  const [failed, saved] = await Promise.all([tap(1), tap(1)]);
  assert.equal(failed.ok, false);
  assert.equal(saved.ok, true);
  assert.deepEqual(calls, [2]);
});

it('drops pending and queued updates when the signed-in customer changes', async () => {
  const { UL, user, calls, tap } = await fixture();
  const patch = UL.net.patch;
  UL.net.patch = async (...args) => {
    const response = await patch(...args);
    user.id = 'another-customer';
    return response;
  };
  const results = await Promise.all([tap(1), tap(1)]);
  assert.ok(results.every(r => r.stale));
  assert.deepEqual(calls, [2]);
  assert.equal(UL.cart.qtyOf('a'), 0);
});
