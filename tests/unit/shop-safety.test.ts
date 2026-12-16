import { checkoutWithQuote } from './helpers/shop-quote';
/**
 * M5 production-safety patch: server-side payment verification, ambiguous Razorpay recovery, webhook leases,
 * all-or-nothing stock restoration, strict index definitions, and persisted payment issues for the owner.
 * Everything uses the in-memory repo and a fake Razorpay (no network, no money, no database).
 */
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { checkout } from '../../src/lib/shop/checkout';
import { StockRestoreError } from '../../src/lib/shop/errors';
import { runExpiry } from '../../src/lib/shop/expiry';
import * as h from '../../src/lib/shop/handlers';
import { checkCollection, checkIndex, PAYMENT_EVENT_TTL_SECONDS, SHOP_INDEX_SPECS, type IndexInfo } from '../../src/lib/shop/index-spec';
import { fetchRazorpayOrder, fetchRazorpayPayment, PAYMENT_ID_RE, RazorpayError, type PaymentFacts } from '../../src/lib/shop/razorpay';
import { expiryReconciler, judgePayment } from '../../src/lib/shop/reconcile';
import { RZP, checkoutBody, checkoutUser, shopWorld } from './helpers/shop-fixtures';
import { checkoutCtx, placeOrder, signedCheckout, webhookRequest, type World } from './helpers/shop-flow';

const MIN = 60_000;
const root = join(__dirname, '..', '..');
type Body = Record<string, unknown>;
const errCode = (b: unknown) => (b as { error: { code: string } }).error.code;
const outcome = (r: { body: unknown }) => (r.body as { outcome: string }).outcome;
const quiet = async <T>(f: () => Promise<T>) => { const q = console.error; console.error = () => undefined; try { return await f(); } finally { console.error = q; } };
const verify = (w: World, body: unknown) => h.handleVerifyPayment(w.provider, w.request('/api/payments/verify', { body }));
const hook = (w: World, req: Request) => h.handleWebhook(w.provider, req);
const issues = (w: World, kind?: string) => [...w.mem.issues.values()].filter((i) => !kind || i.kind === kind);
const user = (w: World) => checkoutUser(w.userA.id, 'Asha', 'asha@example.com');
const KEY = 'idem-key-0123456789abcdef';
const reconciler = (w: World) => expiryReconciler({ repo: w.mem.repo, razorpay: RZP, now: w.now, fetchImpl: w.rzp.fetchImpl });
const startCheckout = async (w: World, key = KEY, qty = 1) => {
  const p = w.mem.addProduct({ stock: 5 });
  await w.mem.repo.setCartLine(w.userA.id, p.id, qty);
  return { p, r: await checkoutWithQuote(checkoutCtx(w), user(w), checkoutBody({ idempotencyKey: key })) };
};
const only = <T>(m: Map<string, T>) => [...m.values()][0];

// ============================================================ 1. server-side payment verification
describe('payment verification: the server asks Razorpay; a signature alone never marks an order paid', () => {
  it('judgePayment: exact match is ok; wrong payment id / order id / amount / currency are mismatches; only "captured" counts', () => {
    const f: PaymentFacts = { id: 'pay_A', orderId: 'order_A', amountPaise: 5000, currency: 'INR', status: 'captured', captured: true };
    const j = (over: Partial<typeof f>) => judgePayment({ totalPaise: 5000 }, 'pay_A', 'order_A', { ...f, ...over });
    assert.deepEqual(j({}), { kind: 'ok' });
    assert.deepEqual(j({ id: 'pay_B' }), { kind: 'mismatch', fields: ['payment_id'] });
    assert.deepEqual(j({ orderId: 'order_B' }), { kind: 'mismatch', fields: ['razorpay_order_id'] });
    assert.deepEqual(j({ orderId: null }), { kind: 'mismatch', fields: ['razorpay_order_id'] });
    assert.deepEqual(j({ amountPaise: 4999 }), { kind: 'mismatch', fields: ['amount'] });
    assert.deepEqual(j({ currency: 'USD' }), { kind: 'mismatch', fields: ['currency'] });
    for (const status of ['created', 'authorized', 'failed', 'refunded']) assert.deepEqual(j({ status, captured: false }), { kind: 'not_captured', status });
    assert.deepEqual(j({ status: 'captured', captured: false }), { kind: 'not_captured', status: 'captured' }); // both must agree
  });

  it('a VALID signature for a payment Razorpay does not know: 502 payment_unconfirmed, nothing paid', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    const r = await verify(w, signedCheckout(o)); // signed, but never registered at Razorpay
    assert.equal(r.status, 502); assert.equal(errCode(r.body), 'payment_unconfirmed');
    const s = (await w.mem.repo.findOrder(o.id))!;
    assert.deepEqual([s.status, s.paymentStatus, s.stockState], ['pending_payment', 'pending', 'reserved']);
    assert.ok(w.rzp.reads.some((u) => u.endsWith('/v1/payments/pay_FixturePay0001')), 'the payment was fetched from Razorpay');
  });
  it('Razorpay unreachable (network / 5xx): 502, nothing paid, and a retry succeeds once it is back', async () => {
    for (const failure of ['network', 'server'] as const) {
      const w = await shopWorld();
      const p = w.mem.addProduct({ stock: 5 });
      const o = await placeOrder(w, w.userA.id, p.id, 1);
      const body = signedCheckout(o, undefined, w);
      w.rzp.state.readFailure = failure;
      assert.equal((await verify(w, body)).status, 502, failure);
      assert.equal((await w.mem.repo.findOrder(o.id))!.paymentStatus, 'pending');
      w.rzp.state.readFailure = false;
      assert.equal((await verify(w, body)).status, 200);
      assert.equal((await w.mem.repo.findOrder(o.id))!.paymentStatus, 'paid');
    }
  });
  it('amount, currency or Razorpay-order mismatch: 409 payment_mismatch, NOT paid, and the mismatch is stored with expected and actual values', async () => {
    const cases: [string, { amount?: number; currency?: string; orderId?: string }][] = [
      ['amount', { amount: 100 }], ['currency', { currency: 'USD' }], ['order', { orderId: 'order_SomeoneElse1' }],
    ];
    for (const [label, over] of cases) {
      const w = await shopWorld();
      const p = w.mem.addProduct({ stock: 5 });
      const o = await placeOrder(w, w.userA.id, p.id, 1);
      w.rzp.addPayment({ id: 'pay_FixturePay0001', orderId: over.orderId ?? o.razorpayOrderId, amount: over.amount ?? o.totalPaise, currency: over.currency });
      const r = await verify(w, signedCheckout(o));
      assert.equal(r.status, 409, label); assert.equal(errCode(r.body), 'payment_mismatch', label);
      const s = (await w.mem.repo.findOrder(o.id))!;
      assert.deepEqual([s.status, s.paymentStatus, s.stockState], ['pending_payment', 'pending', 'reserved'], label);
      const [issue] = issues(w, 'payment_mismatch');
      assert.ok(issue, label);
      assert.equal(issue.status, 'open'); assert.equal(issue.expectedAmountPaise, o.totalPaise); assert.equal(issue.razorpayPaymentId, 'pay_FixturePay0001'); assert.equal(issue.orderId, o.id);
      if (over.amount) assert.equal(issue.actualAmountPaise, 100);
      if (over.currency) assert.equal(issue.currency, 'USD');
    }
  });
  it('authorized / failed / refunded payments are not captured: 409 payment_pending, not paid, no issue noise', async () => {
    for (const status of ['authorized', 'created', 'failed', 'refunded']) {
      const w = await shopWorld();
      const p = w.mem.addProduct({ stock: 5 });
      const o = await placeOrder(w, w.userA.id, p.id, 1);
      w.rzp.addPayment({ id: 'pay_FixturePay0001', orderId: o.razorpayOrderId, amount: o.totalPaise, status });
      const r = await verify(w, signedCheckout(o));
      assert.equal(r.status, 409, status); assert.equal(errCode(r.body), 'payment_pending', status);
      assert.equal((await w.mem.repo.findOrder(o.id))!.paymentStatus, 'pending', status);
      assert.equal(issues(w).length, 0, status);
    }
  });
  it('captured + exact amount + INR + our Razorpay order: confirmed; replays of that payment do not ask Razorpay again', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    const o = await placeOrder(w, w.userA.id, p.id, 2);
    const body = signedCheckout(o, undefined, w);
    assert.equal((await verify(w, body)).status, 200);
    const reads = w.rzp.reads.length;
    const again = await verify(w, body);
    assert.equal(again.status, 200); assert.equal((again.body as { outcome: string }).outcome, 'already_paid');
    assert.equal(w.rzp.reads.length, reads);
    assert.equal(w.mem.stockOf(p.id), 3);
  });
  it('a SECOND captured payment for an already-paid order is stored as a duplicate_payment issue (refund one)', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    assert.equal((await verify(w, signedCheckout(o, undefined, w))).status, 200);
    const r = await verify(w, signedCheckout(o, 'pay_SecondPay0002', w));
    assert.equal(r.status, 200);
    const [dup] = issues(w, 'duplicate_payment');
    assert.ok(dup); assert.equal(dup.razorpayPaymentId, 'pay_SecondPay0002'); assert.equal(dup.orderId, o.id);
    assert.equal((await w.mem.repo.findOrder(o.id))!.razorpayPaymentId, 'pay_FixturePay0001'); // the first payment stays the recorded one
  });
  it('paid after expiry with the stock gone: money is flagged (order + refund_required issue), never silently dropped', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 1 });
    const a = await placeOrder(w, w.userA.id, p.id, 1);
    w.advance(31 * MIN);
    await runExpiry(w.mem.repo, w.now());
    await placeOrder(w, w.userB.id, p.id, 1); // someone else took the last unit
    const r = await verify(w, signedCheckout(a, undefined, w));
    assert.equal(r.status, 409); assert.equal(errCode(r.body), 'paid_after_expiry');
    const s = (await w.mem.repo.findOrder(a.id))!;
    assert.equal(s.refundRequired, true); assert.equal(s.paymentStatus, 'paid');
    assert.equal(issues(w, 'refund_required').length, 1);
    assert.equal(w.mem.stockOf(p.id), 0);
  });

  it('PAY03: additional payment remains separate from an existing refund requirement', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 1 });
    const o = await placeOrder(w, w.userA.id, p.id, 1);

    w.advance(31 * MIN);
    await runExpiry(w.mem.repo, w.now());
    await placeOrder(w, w.userB.id, p.id, 1);

    const first = await verify(w, signedCheckout(o, undefined, w));
    assert.equal(first.status, 409);

    await verify(w, signedCheckout(o, 'pay_Pay03Second001', w));

    const refunds = issues(w, 'refund_required');
    const duplicates = issues(w, 'duplicate_payment');

    assert.equal(refunds.length, 1);
    assert.equal(duplicates.length, 1);
    assert.equal(refunds[0].razorpayPaymentId, 'pay_FixturePay0001');
    assert.equal(duplicates[0].razorpayPaymentId, 'pay_Pay03Second001');

    const stored = (await w.mem.repo.findOrder(o.id))!;
    assert.equal(stored.razorpayPaymentId, 'pay_FixturePay0001');
    assert.equal(stored.refundRequired, true);
    assert.equal(stored.stockState, 'released');
    assert.equal(w.mem.stockOf(p.id), 0);
  });

  it('PAY03: repeated additional payments create one issue per payment', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    const o = await placeOrder(w, w.userA.id, p.id, 1);

    assert.equal(
      (await verify(w, signedCheckout(o, undefined, w))).status,
      200
    );

    const second = signedCheckout(o, 'pay_Pay03Second002', w);
    const third = signedCheckout(o, 'pay_Pay03Third003', w);

    await Promise.all([
      verify(w, second),
      verify(w, second),
      verify(w, third),
      verify(w, third),
    ]);

    const duplicates = issues(w, 'duplicate_payment');

    assert.equal(duplicates.length, 2);
    assert.deepEqual(
      duplicates.map(x => x.razorpayPaymentId).sort(),
      ['pay_Pay03Second002', 'pay_Pay03Third003']
    );

    assert.equal(
      (await w.mem.repo.findOrder(o.id))!.razorpayPaymentId,
      'pay_FixturePay0001'
    );

    assert.equal(w.mem.stockOf(p.id), 4);
  });

  it('the key secret check, ownership and CSRF are unchanged: a bad signature never reaches Razorpay', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    const bad = { ...signedCheckout(o), razorpaySignature: 'a'.repeat(64) };
    assert.equal((await verify(w, bad)).status, 400);
    assert.equal(w.rzp.reads.length, 0);
  });
  it('rejects a payment id that is not a Razorpay id before it can reach a URL', () => {
    assert.equal(PAYMENT_ID_RE.test('pay_Abc123'), true);
    for (const bad of ['../orders', 'pay_', 'pay_a/b', 'order_Abc123', 'pay_Abc123?x=1', '']) assert.equal(PAYMENT_ID_RE.test(bad), false, bad);
  });
});

describe('webhook verification is consistent with checkout verification (same shared function)', () => {
  it('Razorpay\'s API is authoritative: a signed webhook whose payload says "paid the right amount" but whose payment really differs is NOT confirmed and is stored', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    w.rzp.addPayment({ id: 'pay_FixturePay0001', orderId: o.razorpayOrderId, amount: 100 }); // reality: 1 rupee
    const r = await hook(w, webhookRequest(w, { event: 'payment.captured', rzpOrderId: o.razorpayOrderId, amount: o.totalPaise }, { register: false }).request); // payload lies
    assert.equal(r.status, 200); assert.equal(outcome(r), 'amount_mismatch');
    assert.equal((await w.mem.repo.findOrder(o.id))!.paymentStatus, 'pending');
    assert.equal(issues(w, 'payment_mismatch').length, 1);
  });
  it('payment not captured yet at Razorpay: 500 (retry), event NOT processed, order untouched; a later delivery confirms', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    const mk = () => webhookRequest(w, { event: 'payment.captured', rzpOrderId: o.razorpayOrderId, amount: o.totalPaise }, { status: 'authorized', eventId: 'evt_auth' }).request;
    assert.equal((await quiet(() => hook(w, mk()))).status, 500);
    assert.equal(w.mem.events.get('evt_auth')!.processed, false);
    w.rzp.addPayment({ id: 'pay_FixturePay0001', orderId: o.razorpayOrderId, amount: o.totalPaise }); // now captured
    assert.equal(outcome(await hook(w, mk())), 'confirmed');
    assert.equal(w.mem.events.get('evt_auth')!.processed, true);
  });
  it('Razorpay API down while handling a webhook: 500, event not processed, nothing paid; works after recovery', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    const mk = () => webhookRequest(w, { event: 'payment.captured', rzpOrderId: o.razorpayOrderId, amount: o.totalPaise }, { eventId: 'evt_down' }).request;
    w.rzp.state.readFailure = 'network';
    assert.equal((await quiet(() => hook(w, mk()))).status, 500);
    assert.equal((await w.mem.repo.findOrder(o.id))!.paymentStatus, 'pending');
    w.rzp.state.readFailure = false;
    assert.equal((await hook(w, mk())).status, 200);
    assert.equal((await w.mem.repo.findOrder(o.id))!.paymentStatus, 'paid');
  });
});

// ============================================================ 2. Razorpay order creation recovery
describe('Razorpay order creation: ambiguous outcomes never release stock and never create a second order', () => {
  it('response lost AFTER Razorpay created the order: stock held; the retry adopts THAT order (found by receipt) - exactly one Razorpay order exists', async () => {
    const w = await shopWorld({ rzpMode: 'timeout_after_create' });
    const { p, r } = await startCheckout(w);
    assert.equal(r.ok, false); assert.equal(!r.ok && r.code, 'payment_setup_pending');
    assert.equal(w.mem.stockOf(p.id), 4);
    assert.equal(w.rzp.orders.size, 1);
    const created = only(w.rzp.orders);
    assert.equal(created.receipt, only(w.mem.orders).orderNumber); // the stable reference we can reconcile by

    w.rzp.setMode('ok');
    w.advance(61_000); // the lost attempt's claim is stale now
    const again = await checkoutWithQuote(checkoutCtx(w), user(w), checkoutBody({ idempotencyKey: KEY }));
    assert.ok(again.ok);
    if (again.ok) { assert.equal(again.data.created, false); assert.equal(again.data.payment?.razorpayOrderId, created.id); }
    assert.equal(w.rzp.orders.size, 1, 'no duplicate Razorpay order');
    assert.equal(w.rzp.calls.length, 1, 'the retry did not even try to create another');
    const o = only(w.mem.orders);
    assert.deepEqual([o.status, o.stockState, o.razorpayOrderId, o.paymentInitAmbiguous], ['pending_payment', 'reserved', created.id, false]);
  });
  it('response lost BEFORE Razorpay created anything: stock held; after the claim is stale the retry looks, finds nothing, and creates exactly one', async () => {
    for (const mode of ['network', 'server_error'] as const) {
      const w = await shopWorld({ rzpMode: mode });
      const { p, r } = await startCheckout(w);
      assert.equal(!r.ok && r.code, 'payment_setup_pending', mode);
      assert.equal(w.mem.stockOf(p.id), 4, mode);
      w.rzp.setMode('ok'); w.advance(61_000);
      const again = await checkoutWithQuote(checkoutCtx(w), user(w), checkoutBody({ idempotencyKey: KEY }));
      assert.ok(again.ok, mode);
      assert.equal(w.rzp.orders.size, 1, mode);
      assert.equal(w.rzp.calls.length, 2, mode); // the failed attempt + one real creation
      assert.ok(only(w.mem.orders).razorpayOrderId, mode);
    }
  });
  it('a retry while the previous attempt\'s claim is still fresh talks to Razorpay not at all', async () => {
    const w = await shopWorld({ rzpMode: 'network' });
    await startCheckout(w);
    w.rzp.setMode('ok');
    const calls = w.rzp.calls.length, reads = w.rzp.reads.length;
    const again = await checkoutWithQuote(checkoutCtx(w), user(w), checkoutBody({ idempotencyKey: KEY }));
    assert.ok(again.ok && again.data.payment === null);
    assert.equal(w.rzp.calls.length, calls); assert.equal(w.rzp.reads.length, reads);
  });
  it('many simultaneous retries after the claim went stale: still exactly ONE Razorpay order (claim + receipt lookup)', async () => {
    const w = await shopWorld({ rzpMode: 'timeout_after_create', jitter: true });
    await startCheckout(w);
    w.rzp.setMode('ok'); w.advance(61_000);
    const rs = await Promise.all(Array.from({ length: 8 }, () => checkoutWithQuote(checkoutCtx(w), user(w), checkoutBody({ idempotencyKey: KEY }))));
    assert.ok(rs.every((r) => r.ok));
    assert.equal(w.rzp.orders.size, 1);
    assert.equal(w.mem.orders.size, 1);
    const withPayment = rs.filter((r) => r.ok && r.data.payment).map((r) => (r.ok ? r.data.payment!.razorpayOrderId : ''));
    assert.ok(new Set(withPayment).size <= 1);
  });
  it('Razorpay cannot be asked during reconciliation: nothing is created, nothing is released, still recoverable later', async () => {
    const w = await shopWorld({ rzpMode: 'timeout_after_create' });
    const { p } = await startCheckout(w);
    w.rzp.setMode('ok'); w.advance(61_000); w.rzp.state.readFailure = 'network';
    const again = await checkoutWithQuote(checkoutCtx(w), user(w), checkoutBody({ idempotencyKey: KEY }));
    assert.equal(!again.ok && again.code, 'payment_setup_pending');
    assert.equal(w.rzp.calls.length, 1); assert.equal(w.mem.stockOf(p.id), 4);
    assert.equal(only(w.mem.orders).status, 'pending_payment');
    w.rzp.state.readFailure = false; w.advance(61_000);
    assert.ok((await checkoutWithQuote(checkoutCtx(w), user(w), checkoutBody({ idempotencyKey: KEY }))).ok);
    assert.equal(w.rzp.orders.size, 1);
  });
  it('two Razorpay orders share the receipt (or one has another amount): nothing is guessed - issue stored, no new order, stock held', async () => {
    const w = await shopWorld({ rzpMode: 'timeout_after_create' });
    const { p } = await startCheckout(w);
    const o = only(w.mem.orders);
    w.rzp.orders.set('order_Duplicate0001', { id: 'order_Duplicate0001', amount: o.totalPaise, currency: 'INR', receipt: o.orderNumber });
    w.rzp.setMode('ok'); w.advance(61_000);
    const again = await checkoutWithQuote(checkoutCtx(w), user(w), checkoutBody({ idempotencyKey: KEY }));
    assert.equal(!again.ok && again.code, 'payment_setup_pending');
    assert.equal(issues(w, 'payment_order_conflict').length, 1);
    assert.equal(w.rzp.calls.length, 1); assert.equal(w.mem.stockOf(p.id), 4);
  });
  it('a definite rejection after an earlier ambiguous attempt does not release uncertain inventory', async () => {
    const w = await shopWorld({ rzpMode: 'network' });
    const { p } = await startCheckout(w);
    w.rzp.setMode('rejected'); w.advance(61_000);
    const again = await checkoutWithQuote(checkoutCtx(w), user(w), checkoutBody({ idempotencyKey: KEY }));
    assert.equal(again.ok, false);
    assert.equal(w.mem.stockOf(p.id), 4);
    assert.equal(only(w.mem.orders).status, 'pending_payment');
    assert.equal(only(w.mem.orders).stockState, 'reserved');
  });
  it('POST /api/orders/:id/payment drives the same recovery (a customer who comes back later gets the adopted order)', async () => {
    const w = await shopWorld({ rzpMode: 'timeout_after_create' });
    await startCheckout(w);
    const o = only(w.mem.orders);
    w.rzp.setMode('ok'); w.advance(61_000);
    const r = await h.handleOrderPayment(w.provider, w.request(`/api/orders/${o.id}/payment`, { method: 'POST', body: {} }), o.id);
    assert.equal(r.status, 200);
    assert.equal((r.body as { payment: { razorpayOrderId: string } }).payment.razorpayOrderId, only(w.rzp.orders).id);
    assert.equal(w.rzp.orders.size, 1);
  });
  it('a webhook for a Razorpay order we never stored is matched to our order by receipt and confirms it', async () => {
    const w = await shopWorld({ rzpMode: 'timeout_after_create' });
    await startCheckout(w);
    const o = only(w.mem.orders);
    const rzp = only(w.rzp.orders);
    const r = await hook(w, webhookRequest(w, { event: 'payment.captured', rzpOrderId: rzp.id, amount: o.totalPaise }).request);
    assert.equal(outcome(r), 'confirmed');
    const s = (await w.mem.repo.findOrder(o.id))!;
    assert.deepEqual([s.status, s.paymentStatus, s.razorpayOrderId], ['confirmed', 'paid', rzp.id]);
  });
  it('a webhook for a Razorpay order that matches NONE of our orders is acknowledged AND stored as an unknown_order issue with its amount', async () => {
    const w = await shopWorld();
    w.rzp.orders.set('order_Stranger00001', { id: 'order_Stranger00001', amount: 12300, currency: 'INR', receipt: 'not-ours' });
    const r = await hook(w, webhookRequest(w, { event: 'payment.captured', rzpOrderId: 'order_Stranger00001', amount: 12300 }, { eventId: 'evt_stranger' }).request);
    assert.equal(r.status, 200); assert.equal(outcome(r), 'unknown_order');
    const [i] = issues(w, 'unknown_order');
    assert.ok(i); assert.equal(i.actualAmountPaise, 12300); assert.equal(i.razorpayPaymentId, 'pay_FixturePay0001'); assert.equal(i.razorpayOrderId, 'order_Stranger00001');
    assert.equal(w.mem.events.get('evt_stranger')!.processed, true);
  });
  it('unknown order while Razorpay cannot be asked: 500 and retried later - not decided, not dropped', async () => {
    const w = await shopWorld();
    w.rzp.state.readFailure = 'server';
    const r = await quiet(() => hook(w, webhookRequest(w, { event: 'payment.captured', rzpOrderId: 'order_Stranger00001', amount: 100 }, { eventId: 'evt_s2' }).request));
    assert.equal(r.status, 500);
    assert.equal(w.mem.events.get('evt_s2')!.processed, false);
    assert.equal(issues(w).length, 0);
  });
});

describe('expiry never releases an order whose Razorpay order may exist, unless Razorpay says it is safe', () => {
  const ambiguousOrder = async (mode: 'timeout_after_create' | 'network') => {
    const w = await shopWorld({ rzpMode: mode });
    const { p } = await startCheckout(w);
    w.rzp.setMode('ok'); w.advance(31 * MIN);
    return { w, p, o: only(w.mem.orders) };
  };
  it('no reconciler configured: deferred, stock stays held (repo guard), nothing released on a guess', async () => {
    const { w, p, o } = await ambiguousOrder('timeout_after_create');
    const r = await runExpiry(w.mem.repo, w.now());
    assert.deepEqual([r.released, r.deferred, r.errors], [0, 1, 0]);
    assert.equal(w.mem.stockOf(p.id), 4); assert.equal((await w.mem.repo.findOrder(o.id))!.status, 'pending_payment');
    assert.equal(await w.mem.repo.releaseReservation({ orderId: o.id, reason: 'expired', now: w.now() }), 'ambiguous');
  });
  it('Razorpay cannot be asked: deferred, stock held; once it can, the order is reconciled and released exactly once', async () => {
    const { w, p, o } = await ambiguousOrder('timeout_after_create');
    w.rzp.state.readFailure = 'network';
    const down = await runExpiry(w.mem.repo, w.now(), { reconcile: reconciler(w) });
    assert.deepEqual([down.released, down.deferred], [0, 1]); assert.equal(w.mem.stockOf(p.id), 4);
    w.rzp.state.readFailure = false;
    const up = await runExpiry(w.mem.repo, w.now(), { reconcile: reconciler(w) });
    assert.equal(up.released, 1); assert.equal(w.mem.stockOf(p.id), 5);
    const s = (await w.mem.repo.findOrder(o.id))!;
    assert.deepEqual([s.status, s.stockState], ['expired', 'released']);
    assert.equal((await runExpiry(w.mem.repo, w.now(), { reconcile: reconciler(w) })).released, 0);
    assert.equal(w.mem.stockOf(p.id), 5);
  });
  it('empty receipt lookup cannot prove an ambiguous initialization is safe to release', async () => {
    const { w, p, o } = await ambiguousOrder('network');
    const report = await runExpiry(w.mem.repo, w.now(), { reconcile: reconciler(w) });
    assert.equal(report.released, 0);
    assert.equal(report.deferred, 1);
    assert.equal(w.mem.stockOf(p.id), 4);
    assert.equal((await w.mem.repo.findOrder(o.id))!.stockState, 'reserved');
  });
  it('an order created at Razorpay whose payment arrives after the release is still honoured (revived or flagged for refund)', async () => {
    const { w, p, o } = await ambiguousOrder('timeout_after_create');
    await runExpiry(w.mem.repo, w.now(), { reconcile: reconciler(w) });
    const rzp = only(w.rzp.orders);
    const r = await hook(w, webhookRequest(w, { event: 'payment.captured', rzpOrderId: rzp.id, amount: o.totalPaise }).request);
    assert.equal(outcome(r), 'late_revived');
    assert.equal(w.mem.stockOf(p.id), 4);
  });
  it('a PAID order is never released, even if it was flagged ambiguous', async () => {
    const w = await shopWorld({ rzpMode: 'timeout_after_create' });
    const { p } = await startCheckout(w);
    const o = only(w.mem.orders);
    const providerOrder = only(w.rzp.orders);
    assert.equal(
      await w.mem.repo.attachRazorpayOrder(o.id, providerOrder.id),
      true
    );

    const confirmation = await w.mem.repo.confirmPayment({
      orderId: o.id,
      razorpayOrderId: providerOrder.id,
      amountPaise: o.totalPaise,
      paymentId: 'pay_Paid000001',
      now: w.now(),
    });

    assert.equal(confirmation.kind, 'confirmed');
    assert.equal(
      (await w.mem.repo.findOrder(o.id))?.paymentStatus,
      'paid'
    );
    w.advance(31 * MIN);
    assert.equal(await w.mem.repo.releaseReservation({ orderId: o.id, reason: 'expired', now: w.now(), allowAmbiguous: true }), 'not_pending');
    assert.equal(w.mem.stockOf(p.id), 4);
  });
});

// ============================================================ 3. webhook concurrency
describe('webhook processing leases', () => {
  const setup = async (jitter = false) => {
    const w = await shopWorld({ jitter });
    const p = w.mem.addProduct({ stock: 5 });
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    const mk = (eventId = 'evt_lease1') => webhookRequest(w, { event: 'payment.captured', rzpOrderId: o.razorpayOrderId, amount: o.totalPaise }, { eventId }).request;
    return { w, p, o, mk };
  };
  it('simultaneous deliveries of one event: exactly one does the work (one confirmation), the rest get 409 or "duplicate"', async () => {
    for (let round = 0; round < 25; round += 1) {
      const { w, p, o, mk } = await setup(true);
      const rs = await Promise.all(Array.from({ length: 8 }, () => hook(w, mk())));
      assert.equal(rs.filter((r) => r.status === 200 && outcome(r) === 'confirmed').length, 1, `round ${round}`);
      assert.ok(rs.every((r) => r.status === 409 || (r.status === 200 && ['confirmed', 'duplicate'].includes(outcome(r)))), `round ${round}`);
      assert.equal(w.mem.calls.confirm, 1, `round ${round}`);
      assert.equal(w.mem.stockOf(p.id), 4);
      assert.equal((await w.mem.repo.findOrder(o.id))!.history.filter((x) => x.status === 'confirmed').length, 1);
      assert.equal(outcome(await hook(w, mk())), 'duplicate');
    }
  });
  it('a worker that died mid-processing: deliveries inside its lease get 409; after the lease expires another delivery takes over and completes', async () => {
    const { w, o, mk } = await setup();
    const claim = await w.mem.repo.claimPaymentEvent({ eventId: 'evt_lease1', type: 'payment.captured', now: w.now(), leaseMs: 120_000 }); // ...and then "crashes"
    assert.equal(claim.kind, 'claimed');
    const early = await hook(w, mk());
    assert.equal(early.status, 409); assert.equal(errCode(early.body), 'event_in_progress');
    assert.equal(early.headers['Retry-After'], '30');
    assert.equal((await w.mem.repo.findOrder(o.id))!.paymentStatus, 'pending');
    w.advance(121_000);
    const late = await hook(w, mk());
    assert.equal(late.status, 200); assert.equal(outcome(late), 'confirmed');
    assert.equal(w.mem.events.get('evt_lease1')!.attempts, 2);
    assert.equal(outcome(await hook(w, mk())), 'duplicate');
  });
  it('a failure releases the lease at once: the immediate redelivery works, and the event was never marked processed before success', async () => {
    const { w, o, mk } = await setup();
    const orig = w.mem.repo.confirmPayment;
    w.mem.repo.confirmPayment = async () => { throw new Error('db blip'); };
    assert.equal((await quiet(() => hook(w, mk()))).status, 500);
    assert.equal(w.mem.events.get('evt_lease1')!.processed, false);
    w.mem.repo.confirmPayment = orig;
    assert.equal((await hook(w, mk())).status, 200); // no waiting for the lease to run out
    assert.equal(w.mem.events.get('evt_lease1')!.processed, true);
    assert.equal((await w.mem.repo.findOrder(o.id))!.paymentStatus, 'paid');
  });
  it('marking processed happens AFTER the business operation (observed from inside confirmPayment)', async () => {
    const { w, mk } = await setup();
    let seenProcessed: boolean | null = null;
    const orig = w.mem.repo.confirmPayment;
    w.mem.repo.confirmPayment = async (i) => { seenProcessed = w.mem.events.get('evt_lease1')!.processed; return orig(i); };
    await hook(w, mk());
    assert.equal(seenProcessed, false);
    assert.equal(w.mem.events.get('evt_lease1')!.processed, true);
  });
  it('repo contract: a processed event is never claimable again; only the current token may complete; a stale worker cannot complete', async () => {
    const w = await shopWorld();
    const r = w.mem.repo;
    const a = await r.claimPaymentEvent({ eventId: 'e1', type: 't', now: w.now(), leaseMs: 1000 });
    assert.equal(a.kind, 'claimed');
    assert.equal((await r.claimPaymentEvent({ eventId: 'e1', type: 't', now: w.now(), leaseMs: 1000 })).kind, 'in_progress');
    w.advance(1001);
    const b = await r.claimPaymentEvent({ eventId: 'e1', type: 't', now: w.now(), leaseMs: 1000 });
    assert.equal(b.kind, 'claimed');
    if (a.kind !== 'claimed' || b.kind !== 'claimed') throw new Error('unreachable');
    assert.equal(await r.completePaymentEvent('e1', a.token, w.now()), false); // the stale worker lost the lease
    assert.equal(await r.completePaymentEvent('e1', b.token, w.now()), true);
    assert.equal((await r.claimPaymentEvent({ eventId: 'e1', type: 't', now: w.now(), leaseMs: 1000 })).kind, 'processed');
    assert.equal(await r.completePaymentEvent('e1', b.token, w.now()), false);
  });
});

// ============================================================ 4. stock restoration
describe('stock restoration is all-or-nothing', () => {
  const twoProductOrder = async () => {
    const w = await shopWorld();
    const a = w.mem.addProduct({ stock: 5 }), b = w.mem.addProduct({ stock: 5 });
    await w.mem.repo.setCartLine(w.userA.id, a.id, 2); await w.mem.repo.setCartLine(w.userA.id, b.id, 3);
    const r = await checkoutWithQuote(checkoutCtx(w), user(w), checkoutBody());
    assert.ok(r.ok);
    return { w, a, b, o: only(w.mem.orders) };
  };
  it('a missing product aborts the whole release: order stays reserved, no unit returned, StockRestoreError thrown', async () => {
    const { w, a, b, o } = await twoProductOrder();
    assert.equal(w.mem.stockOf(a.id), 3); assert.equal(w.mem.stockOf(b.id), 2);
    w.mem.products.delete(b.id); // the second product disappeared
    w.advance(31 * MIN);
    const decision = await reconciler(w)(o);
    if (decision.kind !== 'release') throw new Error('Expected release evidence');
    const expirySnapshot = decision.snapshot;
    await assert.rejects(() => w.mem.repo.releaseReservation({ orderId: o.id, reason: 'expired', now: w.now(), expirySnapshot }), (e: unknown) => e instanceof StockRestoreError && e.productId === b.id);
    assert.equal(w.mem.stockOf(a.id), 3, 'the first product was NOT credited');
    const s = (await w.mem.repo.findOrder(o.id))!;
    assert.deepEqual([s.status, s.stockState], ['pending_payment', 'reserved']);
  });
  it('the worker reports the error, leaves a stock_restore_failed issue (deduped), and succeeds once the product exists again', async () => {
    const { w, a, b, o } = await twoProductOrder();
    const saved = w.mem.products.get(b.id)!;
    w.mem.products.delete(b.id);
    w.advance(31 * MIN);
    const first = await quiet(() => runExpiry(w.mem.repo, w.now(), { reconcile: reconciler(w) }));
    assert.deepEqual([first.released, first.errors], [0, 1]);
    await quiet(() => runExpiry(w.mem.repo, w.now(), { reconcile: reconciler(w) }));
    const list = issues(w, 'stock_restore_failed');
    assert.equal(list.length, 1); assert.equal(list[0].occurrences, 2); assert.equal(list[0].orderId, o.id); assert.equal(list[0].status, 'open');
    w.mem.products.set(b.id, saved); // the product is restored
    const third = await runExpiry(w.mem.repo, w.now(), { reconcile: reconciler(w) });
    assert.equal(third.released, 1);
    assert.equal(w.mem.stockOf(a.id), 5); assert.equal(w.mem.stockOf(b.id), 5);
    assert.equal((await runExpiry(w.mem.repo, w.now(), { reconcile: reconciler(w) })).released, 0); // idempotent: no double restore
    assert.equal(w.mem.stockOf(a.id), 5);
  });
  it('concurrent workers still return each unit exactly once', async () => {
    const { w, a, b, o } = await twoProductOrder();
    w.advance(31 * MIN);
    const decision = await reconciler(w)(o);
    if (decision.kind !== 'release') throw new Error('Expected release evidence');
    const expirySnapshot = decision.snapshot;
    const rs = await Promise.all(Array.from({ length: 6 }, () => w.mem.repo.releaseReservation({ orderId: o.id, reason: 'expired', now: w.now(), expirySnapshot })));
    assert.equal(rs.filter((x) => x === 'released').length, 1);
    assert.equal(w.mem.stockOf(a.id), 5); assert.equal(w.mem.stockOf(b.id), 5);
  });
  it('the Mongo repo checks EVERY restore update and aborts the transaction (structural)', () => {
    const src = readFileSync(join(root, 'src/server/shop/mongo-repo.ts'), 'utf8');
    const rel = src.slice(src.indexOf('async releaseReservation'), src.indexOf('// ------------------------------------------------------------------ owner'));
    assert.match(rel, /for \(const it of claimed\.items[^)]*\) \{[\s\S]*Product\.updateOne\([^;]*\{ session \}\);[\s\S]*matchedCount !== 1[\s\S]*throw new StockRestoreError/);
    assert.equal(/for \(const it of claimed\.items as Lean\[\]\) await Product\.updateOne/.test(rel), false, 'the unchecked loop is gone');
  });
});

// ============================================================ 5. index definitions
describe('index verification validates definitions, not names', () => {
  const good = (collection: Parameters<typeof checkCollection>[0]): IndexInfo[] => SHOP_INDEX_SPECS.filter((s) => s.collection === collection).map((s) => ({
    name: s.name, key: Object.fromEntries(s.key), ...(s.unique ? { unique: true } : {}), ...(s.partialFilterExpression ? { partialFilterExpression: s.partialFilterExpression } : {}),
    ...(s.expireAfterSeconds !== undefined ? { expireAfterSeconds: s.expireAfterSeconds } : {}),
  }));
  const spec = (name: string) => SHOP_INDEX_SPECS.find((s) => s.name === name)!;
  const mutate = (collection: Parameters<typeof checkCollection>[0], name: string, f: (i: IndexInfo) => IndexInfo | null) =>
    good(collection).flatMap((i) => (i.name === name ? (f(i) ? [f(i)!] : []) : [i]));

  it('the exact definitions required by the patch', () => {
    assert.deepEqual(spec('order_expiry_scan').key, [['status', 1], ['stockState', 1], ['reservationExpiresAt', 1]]);
    assert.deepEqual(spec('order_user_recent').key, [['userId', 1], ['createdAt', -1]]);
    assert.equal(spec('order_user_recent').unique, false);
    assert.equal(spec('order_razorpay_unique').unique, true);
    assert.deepEqual(spec('order_razorpay_unique').partialFilterExpression, { razorpayOrderId: { $type: 'string' } });
    assert.equal(spec('payment_event_ttl').expireAfterSeconds, 7_776_000); assert.equal(PAYMENT_EVENT_TTL_SECONDS, 90 * 24 * 3600);
    assert.equal(spec('payment_event_unique').unique, true);
  });
  it('correct definitions pass for every collection', () => {
    for (const c of ['orders', 'carts', 'paymentevents', 'paymentissues'] as const) assert.deepEqual(checkCollection(c, good(c)), [], c);
  });
  it('every required index is reported when it is missing', () => {
    for (const s of SHOP_INDEX_SPECS) {
      const problems = checkCollection(s.collection, good(s.collection).filter((i) => i.name !== s.name));
      assert.deepEqual(problems, [`${s.collection}.${s.name} is missing`], s.name);
    }
  });
  it('order_expiry_scan: wrong field order, wrong direction, a missing field, an extra field, uniqueness all fail', () => {
    const wrong: Record<string, number>[] = [
      { stockState: 1, status: 1, reservationExpiresAt: 1 }, { status: 1, stockState: 1, reservationExpiresAt: -1 }, { status: 1, reservationExpiresAt: 1 },
      { status: 1, stockState: 1, reservationExpiresAt: 1, createdAt: 1 },
    ];
    for (const key of wrong) assert.match(checkCollection('orders', mutate('orders', 'order_expiry_scan', (i) => ({ ...i, key })))[0], /order_expiry_scan is defined wrongly: wrong key/);
    assert.match(checkCollection('orders', mutate('orders', 'order_expiry_scan', (i) => ({ ...i, unique: true })))[0], /must not be unique/);
  });
  it('order_user_recent: must be userId asc + createdAt DESC, and must not be unique', () => {
    assert.match(checkCollection('orders', mutate('orders', 'order_user_recent', (i) => ({ ...i, key: { userId: 1, createdAt: 1 } })))[0], /wrong key/);
    assert.match(checkCollection('orders', mutate('orders', 'order_user_recent', (i) => ({ ...i, key: { createdAt: -1, userId: 1 } })))[0], /wrong key/);
    assert.match(checkCollection('orders', mutate('orders', 'order_user_recent', (i) => ({ ...i, unique: true })))[0], /must not be unique/);
  });
  it('order_razorpay_unique: must be unique AND carry exactly the string partial filter (a plain unique index would reject many unset orders)', () => {
    assert.match(checkCollection('orders', mutate('orders', 'order_razorpay_unique', (i) => ({ ...i, unique: false })))[0], /must be unique/);
    assert.match(checkCollection('orders', mutate('orders', 'order_razorpay_unique', (i) => { const { partialFilterExpression: _p, ...rest } = i; return rest; }))[0], /partialFilterExpression/);
    for (const pfe of [{ razorpayOrderId: { $exists: true } }, { razorpayOrderId: { $type: 'int' } }, { razorpayOrderId: { $type: 'string' }, status: 'x' }, {}]) {
      assert.match(checkCollection('orders', mutate('orders', 'order_razorpay_unique', (i) => ({ ...i, partialFilterExpression: pfe })))[0], /partialFilterExpression/);
    }
    assert.match(checkCollection('orders', mutate('orders', 'order_razorpay_unique', (i) => ({ ...i, sparse: true })))[0], /sparse/);
  });
  it('payment_event_ttl: must exist with exactly 90 days; 30 days, none, or a unique index fail', () => {
    for (const secs of [30 * 86400, 91 * 86400, 0, 7_776_001]) assert.match(checkCollection('paymentevents', mutate('paymentevents', 'payment_event_ttl', (i) => ({ ...i, expireAfterSeconds: secs })))[0], /expireAfterSeconds must be 7776000/);
    assert.match(checkCollection('paymentevents', mutate('paymentevents', 'payment_event_ttl', (i) => { const { expireAfterSeconds: _e, ...rest } = i; return rest; }))[0], /expireAfterSeconds/);
    assert.match(checkCollection('paymentevents', mutate('paymentevents', 'payment_event_ttl', (i) => ({ ...i, key: { eventId: 1 } })))[0], /wrong key/);
  });
  it('the unique indexes the checkout relies on must really be unique, and a right name with the wrong key still fails', () => {
    for (const name of ['order_number_unique', 'order_idempotency_unique']) assert.match(checkCollection('orders', mutate('orders', name, (i) => ({ ...i, unique: false })))[0], /must be unique/, name);
    assert.match(checkCollection('orders', mutate('orders', 'order_idempotency_unique', (i) => ({ ...i, key: { idempotencyKey: 1, userId: 1 } })))[0], /wrong key/);
    assert.match(checkCollection('paymentevents', mutate('paymentevents', 'payment_event_unique', (i) => ({ ...i, unique: false })))[0], /must be unique/);
    assert.match(checkIndex(spec('cart_user_unique'), [{ name: 'cart_user_unique', key: { userId: 'text' } as Record<string, unknown>, unique: true }])[0], /wrong key/);
  });
  it('the Mongoose models declare exactly these definitions (name, key, uniqueness, partial filter, TTL)', () => {
    const files: Record<string, string> = {
      orders: readFileSync(join(root, 'src/server/models/order.ts'), 'utf8'), carts: readFileSync(join(root, 'src/server/models/cart.ts'), 'utf8'),
      paymentevents: readFileSync(join(root, 'src/server/models/payment-event.ts'), 'utf8'), paymentissues: readFileSync(join(root, 'src/server/models/payment-issue.ts'), 'utf8'),
    };
    for (const s of SHOP_INDEX_SPECS) {
      const src = files[s.collection];
      const line = src.split('\n').find((l) => l.includes(`name: '${s.name}'`));
      assert.ok(line, `${s.name} is not declared in its model`);
      const key = s.key.map(([k, d]) => `${/\./.test(k) ? `'${k}'` : k}: ${d}`).join(', ');
      assert.ok(line.includes(`{ ${key} }`), `${s.name}: key in the model differs from the spec: ${line.trim()}`);
      assert.equal(/unique: true/.test(line), s.unique, `${s.name} uniqueness`);
      if (s.partialFilterExpression) assert.ok(line.includes("partialFilterExpression: { razorpayOrderId: { $type: 'string' } }"), s.name);
      if (s.expireAfterSeconds !== undefined) assert.ok(line.includes('expireAfterSeconds: 90 * 24 * 60 * 60'), s.name);
    }
  });
  it('findMissingShopIndexes uses the checker for all four collections', () => {
    const src = readFileSync(join(root, 'src/server/shop/indexes.ts'), 'utf8');
    for (const c of ['orders', 'carts', 'paymentevents', 'paymentissues']) assert.match(src, new RegExp(`checkCollection\\('${c}'`));
    assert.match(src, /PaymentIssue\.collection\.indexes/);
  });
});

// ============================================================ 6. issues for the owner
describe('payment issues: stored once, visible to the owner only, resolvable with a note', () => {
  const seed = async (w: World) => {
    const p = w.mem.addProduct({ stock: 5 });
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    w.rzp.addPayment({ id: 'pay_FixturePay0001', orderId: o.razorpayOrderId, amount: 100 });
    await verify(w, signedCheckout(o));
    await verify(w, signedCheckout(o)); // the same problem again
    return o;
  };
  it('the same problem is one row whose occurrence count grows', async () => {
    const w = await shopWorld();
    await seed(w);
    assert.equal(issues(w).length, 1); assert.equal(issues(w)[0].occurrences, 2);
  });
  it('GET /api/admin/payment-issues: owner only (401 / 403), open by default, bad query 400', async () => {
    const w = await shopWorld();
    await seed(w);
    assert.equal((await h.handleAdminListIssues(w.provider, w.request('/x', { who: 'anon' }), new URLSearchParams())).status, 401);
    assert.equal((await h.handleAdminListIssues(w.provider, w.request('/x', { who: 'forged' }), new URLSearchParams())).status, 401);
    assert.equal((await h.handleAdminListIssues(w.provider, w.request('/x', { who: 'a' }), new URLSearchParams())).status, 403);
    const ok = await h.handleAdminListIssues(w.provider, w.request('/x', { who: 'owner' }), new URLSearchParams());
    assert.equal(ok.status, 200); assert.equal(ok.headers['Cache-Control'], 'no-store');
    const items = (ok.body as { items: { kind: string; expectedAmountPaise: number; actualAmountPaise: number }[] }).items;
    assert.equal(items.length, 1); assert.equal(items[0].kind, 'payment_mismatch'); assert.equal(items[0].actualAmountPaise, 100);
    assert.equal((await h.handleAdminListIssues(w.provider, w.request('/x', { who: 'owner' }), new URLSearchParams('status=bogus'))).status, 400);
    assert.equal(((await h.handleAdminListIssues(w.provider, w.request('/x', { who: 'owner' }), new URLSearchParams('status=resolved'))).body as { items: unknown[] }).items.length, 0);
  });
  it('PATCH /api/admin/payment-issues/:id: owner + CSRF, a note is required, resolves (idempotently), unknown id 404; customers cannot', async () => {
    const w = await shopWorld();
    await seed(w);
    const id = issues(w)[0].id;
    const patch = (opt: Parameters<typeof w.request>[1], rid = id) => h.handleAdminResolveIssue(w.provider, w.request(`/api/admin/payment-issues/${rid}`, { method: 'PATCH', ...opt }), rid);
    assert.equal((await patch({ who: 'anon', body: { note: 'x' } })).status, 401);
    assert.equal((await patch({ who: 'a', body: { note: 'x' } })).status, 403);
    assert.equal((await patch({ who: 'owner', body: { note: 'refunded' }, csrf: false })).status, 403);
    assert.equal((await patch({ who: 'owner', body: {} })).status, 400);
    assert.equal((await patch({ who: 'owner', body: { note: '' } })).status, 400);
    assert.equal((await patch({ who: 'owner', body: { note: 'ok', status: 'open' } })).status, 400); // strict schema
    assert.equal(issues(w)[0].status, 'open');
    const ok = await patch({ who: 'owner', body: { note: 'Checked in Razorpay: customer paid Rs 1 by mistake; refunded' } });
    assert.equal(ok.status, 200);
    assert.deepEqual([issues(w)[0].status, issues(w)[0].resolvedNote.slice(0, 7)], ['resolved', 'Checked']);
    assert.equal((await patch({ who: 'owner', body: { note: 'again' } })).status, 200);
    assert.equal(issues(w)[0].resolvedNote.slice(0, 7), 'Checked'); // the first resolution stands
    assert.equal((await patch({ who: 'owner', body: { note: 'x' } }, 'f'.repeat(24))).status, 404);
    assert.equal((await patch({ who: 'owner', body: { note: 'x' } }, 'not-an-id')).status, 404);
    const open = await h.handleAdminListIssues(w.provider, w.request('/x', { who: 'owner' }), new URLSearchParams());
    assert.equal((open.body as { items: unknown[] }).items.length, 0);
  });
  it('stored issues contain ids and amounts only - never signatures, secrets or raw error text', async () => {
    const w = await shopWorld();
    await seed(w);
    const text = JSON.stringify(issues(w));
    for (const secret of [RZP.keySecret, RZP.webhookSecret, 'razorpaySignature', 'mongodb://']) assert.equal(text.includes(secret), false, secret);
  });
  it('RazorpayError separates definite refusals from ambiguous outcomes', () => {
    assert.equal(new RazorpayError('rejected').ambiguous, false);
    for (const r of ['network', 'server', 'bad_response'] as const) assert.equal(new RazorpayError(r).ambiguous, true, r);
  });
});

// ============================================================ follow-up corrections
describe('a recurring problem reopens its resolved issue (and is still counted)', () => {
  const mismatch = async (w: World) => {
    const p = w.mem.addProduct({ stock: 5 });
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    w.rzp.addPayment({ id: 'pay_FixturePay0001', orderId: o.razorpayOrderId, amount: 100 });
    return o;
  };
  it('open -> resolved -> the same mismatch again: open again, resolution cleared, occurrences keep counting, visible in the default list', async () => {
    const w = await shopWorld();
    const o = await mismatch(w);
    await verify(w, signedCheckout(o));
    const id = issues(w)[0].id;
    const patch = (note: string) => h.handleAdminResolveIssue(w.provider, w.request(`/api/admin/payment-issues/${id}`, { method: 'PATCH', who: 'owner', body: { note } }), id);
    assert.equal((await patch('refunded the 1 rupee')).status, 200);
    const list = () => h.handleAdminListIssues(w.provider, w.request('/x', { who: 'owner' }), new URLSearchParams());
    assert.equal(((await list()).body as { items: unknown[] }).items.length, 0);
    w.advance(5 * MIN);
    await verify(w, signedCheckout(o)); // the problem comes back
    const rows = issues(w);
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].status, rows[0].resolvedAt, rows[0].resolvedNote, rows[0].occurrences], ['open', null, '', 2]);
    assert.equal(rows[0].lastSeenAt.getTime(), w.now().getTime());
    const shown = (await list()).body as { items: { id: string; status: string; occurrences: number }[] };
    assert.deepEqual(shown.items.map((i) => [i.id, i.status, i.occurrences]), [[id, 'open', 2]]);
    assert.equal((await patch('refunded again')).status, 200); // and it can be resolved again
    assert.equal(issues(w)[0].resolvedNote, 'refunded again');
  });
  it('an issue that stays open just counts (no other field changes)', async () => {
    const w = await shopWorld();
    const o = await mismatch(w);
    await verify(w, signedCheckout(o)); await verify(w, signedCheckout(o)); await verify(w, signedCheckout(o));
    assert.deepEqual([issues(w).length, issues(w)[0].status, issues(w)[0].occurrences], [1, 'open', 3]);
  });
  it('the Mongo repo reopens in BOTH its write paths (normal upsert and the duplicate-key retry) and does not leave status only on insert (structural)', () => {
    const src = readFileSync(join(root, 'src/server/shop/mongo-repo.ts'), 'utf8');
    const fn = src.slice(src.indexOf('async recordPaymentIssue'), src.indexOf('async listPaymentIssues'));
    assert.match(fn, /const bump = \{ \$set: \{ lastSeenAt: i\.now, status: 'open', resolvedAt: null, resolvedNote: '' \}, \$inc: \{ occurrences: 1 \} \}/);
    assert.match(fn, /\.\.\.bump,/); assert.match(fn, /updateOne\(filter, bump\)/);
    assert.equal(/\$setOnInsert:[\s\S]*status:/.test(fn), false, 'status must not be set-on-insert only (it would not reopen)');
  });
});

describe('Razorpay HTTP errors are classified by meaning: only a genuine 404 is "not found"', () => {
  const cfg = { keyId: 'rzp_test_FixtureKey01', keySecret: 'secret-secret-secret-1' };
  const reply = (status: number) => async () => new Response('{"error":{"description":"secret-host"}}', { status });
  const cases: [number, string, boolean][] = [[404, 'not_found', false], [401, 'auth', false], [403, 'auth', false], [400, 'rejected', false], [422, 'rejected', false], [408, 'server', true], [429, 'server', true], [500, 'server', true], [502, 'server', true], [503, 'server', true]];
  it('fetchRazorpayOrder / fetchRazorpayPayment / creation map each status to the right reason and ambiguity', async () => {
    for (const [status, reason, ambiguous] of cases) {
      for (const call of [() => fetchRazorpayOrder(cfg, 'order_Abc12345', reply(status)), () => fetchRazorpayPayment(cfg, 'pay_Abc12345', reply(status))]) {
        await assert.rejects(call, (e: unknown) => e instanceof RazorpayError && e.reason === reason && e.ambiguous === ambiguous && e.httpStatus === status && !/secret/.test(e.message), `HTTP ${status}`);
      }
    }
  });
  it('a malformed id is never sent and is not reported as a 404', async () => {
    await assert.rejects(() => fetchRazorpayOrder(cfg, '../x', reply(404)), (e: unknown) => e instanceof RazorpayError && e.reason === 'rejected' && e.httpStatus === null);
  });
  it('checkout: 401/403 on order creation is a definite refusal (nothing was created): released, not "ambiguous"', async () => {
    for (const status of [401, 403, 404]) {
      const w = await shopWorld();
      const base = w.rzp.fetchImpl;
      const p = w.mem.addProduct({ stock: 5 });
      await w.mem.repo.setCartLine(w.userA.id, p.id, 1);
      const ctx = { ...checkoutCtx(w), fetchImpl: async (url: string, init?: RequestInit) => (init?.method === 'POST' ? new Response('{}', { status }) : base(url, init)) };
      const r = await checkoutWithQuote(ctx, user(w), checkoutBody({ idempotencyKey: KEY }));
      assert.equal(!r.ok && r.code, 'payment_unavailable', String(status));
      assert.equal(w.mem.stockOf(p.id), 5, String(status));
    }
  });
});

describe('webhook for an unknown Razorpay order: only a genuine 404 is recorded as unknown_order', () => {
  const stranger = (w: World, eventId: string) => webhookRequest(w, { event: 'payment.captured', rzpOrderId: 'order_Stranger00001', amount: 12300 }, { eventId }).request;

  it('HTTP 404 from Razorpay: acknowledged, processed, stored as an unknown_order issue', async () => {
    const w = await shopWorld();
    const r = await hook(w, stranger(w, 'evt_404')); // the fake answers 404 for an order it never created
    assert.equal(r.status, 200); assert.equal(outcome(r), 'unknown_order');
    assert.equal(issues(w, 'unknown_order').length, 1);
    assert.equal(w.mem.events.get('evt_404')!.processed, true);
  });
  it('HTTP 401 and 403 (our keys / permissions are wrong): 500, event NOT processed, NO unknown_order issue; redelivery works once the keys are fixed', async () => {
    for (const status of [401, 403]) {
      const w = await shopWorld();
      const p = w.mem.addProduct({ stock: 5 });
      const o = await placeOrder(w, w.userA.id, p.id, 1); // a normal order that the same bad keys also cannot verify
      w.rzp.state.readStatus = status;
      const r = await quiet(() => hook(w, stranger(w, 'evt_auth')));
      assert.equal(r.status, 500, String(status));
      assert.equal(errCode(r.body), 'server_error');
      assert.equal(w.mem.events.get('evt_auth')!.processed, false, String(status));
      assert.equal(issues(w, 'unknown_order').length, 0, String(status));
      assert.equal(w.mem.events.get('evt_auth')!.leaseUntil, null, 'lease released so the retry is immediate');
      // keys fixed: Razorpay now answers 404 for the stranger -> recorded then
      w.rzp.state.readStatus = null;
      assert.equal(outcome(await hook(w, stranger(w, 'evt_auth'))), 'unknown_order');
      assert.equal(w.mem.events.get('evt_auth')!.processed, true);
      assert.equal((await w.mem.repo.findOrder(o.id))!.paymentStatus, 'pending');
    }
  });
  it('other 4xx (400), 5xx and network errors are not "unknown" either: 500, retried, nothing stored', async () => {
    for (const status of [400, 422, 500, 503]) {
      const w = await shopWorld();
      w.rzp.state.readStatus = status;
      assert.equal((await quiet(() => hook(w, stranger(w, 'evt_x')))).status, 500, String(status));
      assert.equal(w.mem.events.get('evt_x')!.processed, false, String(status));
      assert.equal(issues(w).length, 0, String(status));
    }
  });
  it('a 401 while verifying a KNOWN order (webhook or checkout) confirms nothing and records no mismatch', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    const body = signedCheckout(o, undefined, w);
    w.rzp.state.readStatus = 401;
    assert.equal((await verify(w, body)).status, 502);
    assert.equal((await quiet(() => hook(w, webhookRequest(w, { event: 'payment.captured', rzpOrderId: o.razorpayOrderId, amount: o.totalPaise }, { eventId: 'evt_k401' }).request))).status, 500);
    assert.equal((await w.mem.repo.findOrder(o.id))!.paymentStatus, 'pending');
    assert.equal(issues(w).length, 0);
    w.rzp.state.readStatus = null;
    assert.equal((await verify(w, body)).status, 200);
  });
  it('payments.ts decides "unknown" only from reason === not_found (structural)', () => {
    const src = readFileSync(join(root, 'src/lib/shop/payments.ts'), 'utf8');
    const fn = src.slice(src.indexOf('async function resolveUnknownOrder'), src.indexOf('async function applyEvent'));
    assert.match(fn, /err\.reason !== 'not_found'\) throw err/);
    assert.equal(/\.ambiguous/.test(fn), false);
  });
});
