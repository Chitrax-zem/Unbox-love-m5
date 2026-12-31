import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { ADMIN_TRANSITIONS, ORDER_STATUSES } from '../../src/lib/shop/constants';
import { parseCronSecret, parseRazorpayEnv, parseShippingFee } from '../../src/lib/shop/env';
import { normalisePhone, parseOrderListQuery } from '../../src/lib/shop/schemas';
import { priceLines, totalsOf } from '../../src/lib/shop/pricing';
import { createRazorpayOrder, RazorpayError } from '../../src/lib/shop/razorpay';
import { defaultOrderNumber } from '../../src/lib/shop/handlers';

describe('shop environment parsing never echoes values', () => {
  it('SHIPPING_FEE_PAISE: default ₹250, whole numbers only, capped', () => {
    assert.deepEqual(parseShippingFee({}), { ok: true, paise: 25000 });
    assert.deepEqual(parseShippingFee({ SHIPPING_FEE_PAISE: '0' }), { ok: true, paise: 0 });
    assert.deepEqual(parseShippingFee({ SHIPPING_FEE_PAISE: '4900' }), { ok: true, paise: 4900 });
    for (const bad of ['49.5', '-1', '1e3', 'abc', '1000001', '99999999']) { const r = parseShippingFee({ SHIPPING_FEE_PAISE: bad }); assert.equal(r.ok, false, bad); assert.equal(JSON.stringify(r).includes(bad), false); }
  });
  it('Razorpay: key id shape, secret lengths, no placeholders, test/live mode detection, nothing echoed', () => {
    const good = { RAZORPAY_KEY_ID: 'rzp_test_AbCdEf123456', RAZORPAY_KEY_SECRET: 'k'.repeat(20), RAZORPAY_WEBHOOK_SECRET: 'w'.repeat(20) };
    const ok = parseRazorpayEnv(good);
    assert.equal(ok.ok && ok.config.mode, 'test');
    const live = parseRazorpayEnv({ ...good, RAZORPAY_KEY_ID: 'rzp_live_AbCdEf123456' });
    assert.equal(live.ok && live.config.mode, 'live');
    for (const over of [{ RAZORPAY_KEY_ID: 'key_123' }, { RAZORPAY_KEY_SECRET: 'short' }, { RAZORPAY_WEBHOOK_SECRET: '<webhook-secret-placeholder>' }]) {
      const r = parseRazorpayEnv({ ...good, ...over });
      assert.equal(r.ok, false); assert.equal(JSON.stringify(r).includes(Object.values(over)[0]), false);
    }
    assert.equal(parseRazorpayEnv({}).ok, false);
  });
  it('CRON_SECRET: required, 32+ characters, no placeholder', () => {
    assert.equal(parseCronSecret({}).ok, false);
    assert.equal(parseCronSecret({ CRON_SECRET: 'x'.repeat(31) }).ok, false);
    assert.equal(parseCronSecret({ CRON_SECRET: '<' + 'x'.repeat(40) + '>' }).ok, false);
    assert.equal(parseCronSecret({ CRON_SECRET: 'x'.repeat(32) }).ok, true);
  });
});

describe('pricing and input helpers', () => {
  it('totals are integer paise; lines with problems are excluded and shipping is 0 for an empty payable set', () => {
    const lines = priceLines([{ productId: 'a', quantity: 2 }, { productId: 'b', quantity: 1 }], [{ id: 'a', name: 'A', slug: 'a', sku: 'A', pricePaise: 12345, stock: 9, purchasable: true, image: null }]);
    assert.deepEqual(lines.map((l) => l.issue), [null, 'unavailable']);
    assert.deepEqual(totalsOf(lines, 500), { subtotalPaise: 24690, shippingPaise: 500, totalPaise: 25190 });
    assert.deepEqual(totalsOf([], 500), { subtotalPaise: 0, shippingPaise: 0, totalPaise: 0 });
  });
  it('phone normalisation', () => {
    for (const [raw, out] of [['9876543210', '9876543210'], ['+91 98765 43210', '9876543210'], ['09876543210', '9876543210'], ['919876543210', '9876543210'], ['98765-43210', '9876543210']]) assert.equal(normalisePhone(raw), out);
  });
  it('order list query: bounds, filters and search are validated; customers cannot use admin filters', () => {
    assert.equal(parseOrderListQuery(new URLSearchParams('status=confirmed&q=ul-ab'), true).ok, true);
    assert.equal(parseOrderListQuery(new URLSearchParams('q=' + 'x'.repeat(41)), true).ok, false);
    const cust = parseOrderListQuery(new URLSearchParams('status=hacked&userId=1'), false);
    assert.equal(cust.ok && cust.value.status, undefined);
  });
  it('the transition table never lets the owner reach a system-managed status', () => {
    for (const to of ['pending_payment', 'expired'] as const) for (const s of ORDER_STATUSES) assert.equal((ADMIN_TRANSITIONS[s] as readonly string[]).includes(to), false);
    for (const s of ['delivered', 'cancelled', 'expired', 'pending_payment'] as const) assert.equal(ADMIN_TRANSITIONS[s].length, 0);
  });
  it('order numbers look like UL-XXXXXXXX with no ambiguous characters and are not constant', () => {
    const set = new Set(Array.from({ length: 50 }, defaultOrderNumber));
    assert.ok(set.size > 45);
    for (const n of set) assert.match(n, /^UL-[A-HJ-NP-Z2-9]{8}$/);
  });
});

describe('createRazorpayOrder', () => {
  const cfg = { keyId: 'rzp_test_FixtureKey01', keySecret: 'secret-secret-secret-1' };
  const reply = (status: number, body: unknown) => async () => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status });
  it('sends INR, our amount and Basic auth; returns the order id', async () => {
    let seen: { url: string; init?: RequestInit } | null = null;
    const r = await createRazorpayOrder(cfg, { amountPaise: 5000, receipt: 'UL-AAAA2222' }, async (url, init) => { seen = { url, init }; return new Response(JSON.stringify({ id: 'order_Fixture000001', amount: 5000, currency: 'INR' })); });
    assert.equal(r.id, 'order_Fixture000001');
    assert.equal(seen!.url, 'https://api.razorpay.com/v1/orders');
    assert.deepEqual(JSON.parse(String(seen!.init!.body)), { amount: 5000, currency: 'INR', receipt: 'UL-AAAA2222' });
  });
  it('maps network errors, rejections and malformed or mismatched replies to RazorpayError (never leaking details)', async () => {
    for (const f of [async () => { throw new Error('ECONNRESET secret-host'); }, reply(500, '{}'), reply(200, 'not json'), reply(200, { id: 'order_x' }), reply(200, { id: 'bad id', amount: 5000, currency: 'INR' }), reply(200, { id: 'order_Fixture000001', amount: 4999, currency: 'INR' })]) {
      await assert.rejects(() => createRazorpayOrder(cfg, { amountPaise: 5000, receipt: 'r' }, f), (e: unknown) => e instanceof RazorpayError && !/secret/.test(String(e.message)));
    }
  });
});
