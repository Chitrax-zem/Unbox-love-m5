import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { describe, it } from 'node:test';
import * as h from '../../src/lib/shop/handlers';
import { paymentSignature, verifyPaymentSignature, verifyWebhookSignature, webhookSignature } from '../../src/lib/shop/razorpay';
import { RZP, shopWorld, sha256hex } from './helpers/shop-fixtures';
import { hmac, placeOrder, signedCheckout, webhookRequest } from './helpers/shop-flow';

const code = (b: unknown) => (b as { error: { code: string } }).error.code;
const verify = (w: Awaited<ReturnType<typeof shopWorld>>, body: unknown, who: 'a' | 'b' | 'anon' = 'a') => h.handleVerifyPayment(w.provider, w.request('/api/payments/verify', { who, body }));

describe('Razorpay signatures (independent HMAC-SHA256 vectors)', () => {
  it('payment signature = HMAC_SHA256(order_id|payment_id, key_secret) as lowercase hex', () => {
    const expected = createHmac('sha256', RZP.keySecret).update('order_Abc123|pay_Def456').digest('hex');
    assert.equal(paymentSignature(RZP, 'order_Abc123', 'pay_Def456'), expected);
    assert.equal(verifyPaymentSignature(RZP, 'order_Abc123', 'pay_Def456', expected), true);
    assert.equal(verifyPaymentSignature(RZP, 'order_Abc123', 'pay_Def456', expected.toUpperCase()), true);
  });
  it('rejects a wrong secret, wrong ids, swapped ids, truncated, non-hex and empty signatures', () => {
    const good = paymentSignature(RZP, 'order_Abc123', 'pay_Def456');
    for (const [o, p, s] of [
      ['order_Abc123', 'pay_Def456', hmac('another-secret-0123456789abcdef', 'order_Abc123|pay_Def456')],
      ['order_Other1', 'pay_Def456', good], ['order_Abc123', 'pay_Other1', good], ['pay_Def456', 'order_Abc123', good],
      ['order_Abc123', 'pay_Def456', good.slice(0, 63)], ['order_Abc123', 'pay_Def456', 'z'.repeat(64)], ['order_Abc123', 'pay_Def456', ''],
    ]) assert.equal(verifyPaymentSignature(RZP, o, p, s), false);
  });
  it('webhook signature covers the EXACT raw body: a re-serialised or altered body fails', () => {
    const raw = '{"event":"payment.captured",  "payload":{}}';
    const sig = createHmac('sha256', RZP.webhookSecret).update(raw).digest('hex');
    assert.equal(webhookSignature(RZP, raw), sig);
    assert.equal(verifyWebhookSignature(RZP, raw, sig), true);
    assert.equal(verifyWebhookSignature(RZP, JSON.stringify(JSON.parse(raw)), sig), false);
    assert.equal(verifyWebhookSignature(RZP, raw + ' ', sig), false);
    assert.equal(verifyWebhookSignature({ webhookSecret: RZP.keySecret }, raw, sig), false); // key secret is not the webhook secret
  });
});

describe('POST /api/payments/verify', () => {
  it('a valid signature confirms the order: paid, stock stays deducted, status confirmed', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    const o = await placeOrder(w, w.userA.id, p.id, 2);
    const r = await verify(w, signedCheckout(o, undefined, w));
    assert.equal(r.status, 200);
    const s = (await w.mem.repo.findOrder(o.id))!;
    assert.deepEqual([s.status, s.paymentStatus, s.stockState], ['confirmed', 'paid', 'committed']);
    assert.equal(w.mem.stockOf(p.id), 3); assert.equal(s.razorpayPaymentId, 'pay_FixturePay0001'); assert.ok(s.paidAt);
    assert.equal(r.headers['Cache-Control'], 'no-store');
  });
  it('is idempotent: repeating (also concurrently) changes nothing and never double-deducts', async () => {
    const w = await shopWorld({ jitter: true });
    const p = w.mem.addProduct({ stock: 5 });
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    const rs = await Promise.all(Array.from({ length: 8 }, () => verify(w, signedCheckout(o, undefined, w))));
    assert.ok(rs.every((r) => r.status === 200));
    assert.equal(w.mem.stockOf(p.id), 4);
    assert.equal((await w.mem.repo.findOrder(o.id))!.history.filter((x) => x.status === 'confirmed').length, 1);
  });
  it('a forged / wrong / tampered signature is a 400 and changes nothing', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    const good = signedCheckout(o, undefined, w);
    for (const bad of [
      { ...good, razorpaySignature: 'a'.repeat(64) },
      { ...good, razorpayPaymentId: 'pay_OtherPay001' },
      { ...good, razorpayOrderId: 'order_SomeOtherOrder1', razorpaySignature: hmac(RZP.keySecret, 'order_SomeOtherOrder1|pay_FixturePay0001') }, // validly signed, but NOT our payment order
    ]) {
      const r = await verify(w, bad);
      assert.equal(r.status, 400); assert.equal(code(r.body), 'invalid_signature');
    }
    const s = (await w.mem.repo.findOrder(o.id))!;
    assert.deepEqual([s.status, s.paymentStatus, s.stockState], ['pending_payment', 'pending', 'reserved']);
  });
  it('a frontend "success" claim without a signature, or with extra fields (amount, status), is rejected', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    assert.equal((await verify(w, { orderId: o.id, status: 'paid' })).status, 400);
    assert.equal((await verify(w, { ...signedCheckout(o, undefined, w), paymentStatus: 'paid' })).status, 400);
    assert.equal((await verify(w, { ...signedCheckout(o, undefined, w), razorpaySignature: '' })).status, 400);
    assert.equal((await w.mem.repo.findOrder(o.id))!.paymentStatus, 'pending');
  });
  it("another customer's order is a 404 even with a perfectly valid signature; anonymous is 401", async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    assert.equal((await verify(w, signedCheckout(o, undefined, w), 'b')).status, 404);
    assert.equal((await verify(w, signedCheckout(o, undefined, w), 'anon')).status, 401);
    assert.equal((await w.mem.repo.findOrder(o.id))!.paymentStatus, 'pending');
  });
  it('without Razorpay configured: 503', async () => {
    const w = await shopWorld({ razorpay: null });
    assert.equal((await verify(w, { orderId: 'a'.repeat(24) })).status, 503);
  });
});

describe('POST /api/payments/webhook', () => {
  const post = (w: Awaited<ReturnType<typeof shopWorld>>, req: Request) => h.handleWebhook(w.provider, req);
  it('payment.captured with a valid signature confirms the order', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    const r = await post(w, webhookRequest(w, { event: 'payment.captured', rzpOrderId: o.razorpayOrderId, amount: o.totalPaise }).request);
    assert.equal(r.status, 200);
    assert.equal((await w.mem.repo.findOrder(o.id))!.status, 'confirmed');
  });
  it('invalid / missing signature, wrong secret, altered body: 400 and no state change', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    const base = { event: 'payment.captured', rzpOrderId: o.razorpayOrderId, amount: o.totalPaise };
    for (const req of [
      webhookRequest(w, base, { secret: 'attacker-secret-0123456789abcdef' }).request,
      webhookRequest(w, base, { tamper: true }).request,
      new Request('https://shop.example/api/payments/webhook', { method: 'POST', body: webhookRequest(w, base).raw }),
    ]) {
      const r = await post(w, req);
      assert.equal(r.status, 400); assert.equal(code(r.body), 'invalid_signature');
    }
    assert.equal((await w.mem.repo.findOrder(o.id))!.paymentStatus, 'pending');
  });
  it('replaying the same event (also concurrently) is a no-op: confirmed once, stock deducted once', async () => {
    const w = await shopWorld({ jitter: true });
    const p = w.mem.addProduct({ stock: 5 });
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    const mk = () => webhookRequest(w, { event: 'payment.captured', rzpOrderId: o.razorpayOrderId, amount: o.totalPaise }).request;
    const rs = await Promise.all(Array.from({ length: 6 }, () => post(w, mk())));
    // one delivery holds the lease and works; the others are told to come back (409) or see it already processed (200)
    assert.ok(rs.every((r) => r.status === 200 || r.status === 409));
    assert.ok(rs.some((r) => r.status === 200));
    assert.equal(w.mem.stockOf(p.id), 4);
    assert.equal((await w.mem.repo.findOrder(o.id))!.history.filter((x) => x.status === 'confirmed').length, 1);
    const again = await post(w, mk());
    assert.equal((again.body as { outcome: string }).outcome, 'duplicate');
  });
  it('without an event-id header, an identical replay still dedupes (body hash)', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    const a = webhookRequest(w, { event: 'payment.captured', rzpOrderId: o.razorpayOrderId, amount: o.totalPaise }, { eventId: null });
    await post(w, a.request);
    const second = await post(w, webhookRequest(w, { event: 'payment.captured', rzpOrderId: o.razorpayOrderId, amount: o.totalPaise }, { eventId: null }).request);
    assert.equal((second.body as { outcome: string }).outcome, 'duplicate');
    assert.ok(w.mem.events.has('sha256:' + sha256hex(a.raw)));
  });
  it('an event whose first processing crashed is processed again on Razorpay\'s retry (500 then 200)', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    const orig = w.mem.repo.confirmPayment;
    w.mem.repo.confirmPayment = async () => { throw new Error('db blip'); };
    const mk = () => webhookRequest(w, { event: 'payment.captured', rzpOrderId: o.razorpayOrderId, amount: o.totalPaise }).request;
    const first = await (async () => { const q = console.error; console.error = () => undefined; try { return await post(w, mk()); } finally { console.error = q; } })();
    assert.equal(first.status, 500);
    w.mem.repo.confirmPayment = orig;
    assert.equal((await post(w, mk())).status, 200);
    assert.equal((await w.mem.repo.findOrder(o.id))!.status, 'confirmed');
  });
  it('payment.failed records the failure but keeps the stock reserved and the order payable; a later capture still succeeds', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    await post(w, webhookRequest(w, { event: 'payment.failed', rzpOrderId: o.razorpayOrderId, amount: o.totalPaise }, { eventId: 'evt_failed1' }).request);
    let s = (await w.mem.repo.findOrder(o.id))!;
    assert.deepEqual([s.status, s.paymentStatus, s.stockState], ['pending_payment', 'failed', 'reserved']);
    assert.equal(w.mem.stockOf(p.id), 4);
    await post(w, webhookRequest(w, { event: 'payment.captured', paymentId: 'pay_RetryPay0002', rzpOrderId: o.razorpayOrderId, amount: o.totalPaise }, { eventId: 'evt_cap1' }).request);
    s = (await w.mem.repo.findOrder(o.id))!;
    assert.deepEqual([s.status, s.paymentStatus], ['confirmed', 'paid']);
  });
  it('a failure event arriving AFTER payment never un-pays an order', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    await verify(w, signedCheckout(o, undefined, w));
    await post(w, webhookRequest(w, { event: 'payment.failed', rzpOrderId: o.razorpayOrderId, amount: o.totalPaise }, { eventId: 'evt_late_fail' }).request);
    assert.equal((await w.mem.repo.findOrder(o.id))!.paymentStatus, 'paid');
  });
  it('amount or currency mismatch is NOT confirmed; unknown orders are acknowledged and recorded as issues; unrelated events are ignored', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    const quiet = async <T>(f: () => Promise<T>) => { const q = console.error; console.error = () => undefined; try { return await f(); } finally { console.error = q; } };
    const wrongAmount = await quiet(() => post(w, webhookRequest(w, { event: 'payment.captured', rzpOrderId: o.razorpayOrderId, amount: 100 }, { eventId: 'evt_amt' }).request));
    assert.equal((wrongAmount.body as { outcome: string }).outcome, 'amount_mismatch');
    const wrongCur = await quiet(() => post(w, webhookRequest(w, { event: 'payment.captured', paymentId: 'pay_UsdPayment0001', rzpOrderId: o.razorpayOrderId, amount: o.totalPaise, currency: 'USD' }, { eventId: 'evt_cur' }).request));
    assert.equal((wrongCur.body as { outcome: string }).outcome, 'amount_mismatch');
    assert.equal((await w.mem.repo.findOrder(o.id))!.paymentStatus, 'pending');
    const unknown = await post(w, webhookRequest(w, { event: 'payment.captured', rzpOrderId: 'order_NotOurs12345', amount: 1 }, { eventId: 'evt_unk' }).request);
    assert.equal(unknown.status, 200); assert.equal((unknown.body as { outcome: string }).outcome, 'unknown_order'); // acknowledged, and recorded for the owner (see shop-safety)
    assert.equal([...w.mem.issues.values()].filter((i) => i.kind === 'unknown_order').length, 1);
    const other = await post(w, webhookRequest(w, { event: 'refund.processed', rzpOrderId: o.razorpayOrderId, amount: 1 }, { eventId: 'evt_other' }).request);
    assert.equal((other.body as { outcome: string }).outcome, 'ignored');
  });
  it('answers 503 when Razorpay is not configured and 413 for an oversized body; never uses a session', async () => {
    assert.equal((await h.handleWebhook((await shopWorld({ razorpay: null })).provider, new Request('https://shop.example/x', { method: 'POST', body: '{}' }))).status, 503);
    const w = await shopWorld();
    assert.equal((await post(w, new Request('https://shop.example/x', { method: 'POST', body: 'x'.repeat(300_000) }))).status, 413);
  });
});
