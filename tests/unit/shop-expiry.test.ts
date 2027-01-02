/**
 * Reservation expiry: the worker core, the cron endpoint, and every race with payment.
 * The invariant under test everywhere: each reserved unit goes back to stock AT MOST once, and never for a paid order.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { runExpiry } from '../../src/lib/shop/expiry';
import * as h from '../../src/lib/shop/handlers';
import { CRON_SECRET, shopWorld } from './helpers/shop-fixtures';
import { expireWorld, expiryEvidence, placeOrder, signedCheckout, type World } from './helpers/shop-flow';

const MIN = 60_000;
const uid = (n: number) => `c${n}`.padEnd(24, '0');
const quiet = async <T>(f: () => Promise<T>) => { const q = console.error; console.error = () => undefined; try { return await f(); } finally { console.error = q; } };

async function manyOrders(w: World, count: number, stock: number) {
  const p = w.mem.addProduct({ stock });
  const orders = [];
  for (let i = 0; i < count; i += 1) orders.push(await placeOrder(w, uid(i), p.id, 1));
  return { p, orders };
}

describe('expiry worker: basics', () => {
  it('releases only orders whose 30-minute hold has passed, and returns their stock', async () => {
    const w = await shopWorld();
    const { p, orders } = await manyOrders(w, 3, 10);
    assert.equal(w.mem.stockOf(p.id), 7);
    w.advance(29 * MIN + 59_000);
    assert.equal((await expireWorld(w)).released, 0);
    assert.equal(w.mem.stockOf(p.id), 7);
    w.advance(1_000); // exactly 30:00 -> due (boundary is inclusive)
    const r = await expireWorld(w);
    assert.equal(r.released, 3); assert.equal(w.mem.stockOf(p.id), 10);
    for (const o of orders) { const s = (await w.mem.repo.findOrder(o.id))!; assert.deepEqual([s.status, s.stockState, s.paymentStatus], ['expired', 'released', 'pending']); assert.ok(s.history.some((x) => x.status === 'expired' && x.by === 'system')); }
  });
  it('running it again (duplicate execution) changes nothing', async () => {
    const w = await shopWorld();
    const { p } = await manyOrders(w, 4, 10);
    w.advance(31 * MIN);
    await expireWorld(w);
    const restored = w.mem.calls.restoredUnits;
    for (let i = 0; i < 3; i += 1) { const r = await expireWorld(w); assert.equal(r.scanned, 0); }
    assert.equal(w.mem.stockOf(p.id), 10); assert.equal(w.mem.calls.restoredUnits, restored); assert.equal(restored, 4);
  });
  it('calling the release step directly twice returns the stock once (idempotent), the second is not_pending', async () => {
    const w = await shopWorld();
    const { p, orders } = await manyOrders(w, 1, 5);
    w.advance(31 * MIN);
    const request = { orderId: orders[0].id, reason: 'expired' as const, now: w.now() };
    assert.equal(await w.mem.repo.releaseReservation(request), 'ambiguous');
    assert.equal(w.mem.stockOf(p.id), 4);
    const expirySnapshot = await expiryEvidence(w, orders[0]);
    assert.equal(await w.mem.repo.releaseReservation({ ...request, expirySnapshot }), 'released');
    assert.equal(await w.mem.repo.releaseReservation({ ...request, expirySnapshot }), 'not_pending');
    assert.equal(w.mem.stockOf(p.id), 5);
  });
  it('keeps reserved units until a successful provider check permits release', async () => {
    const w = await shopWorld();
    const { p } = await manyOrders(w, 1, 5);
    w.advance(31 * MIN);
    const missing = await runExpiry(w.mem.repo, w.now());
    assert.deepEqual([missing.released, missing.deferred, w.mem.stockOf(p.id)], [0, 1, 4]);
    w.rzp.state.readFailure = 'network';
    const unavailable = await expireWorld(w);
    assert.deepEqual([unavailable.released, unavailable.deferred, w.mem.stockOf(p.id)], [0, 1, 4]);
    w.rzp.state.readFailure = false;
    const recovered = await expireWorld(w);
    assert.deepEqual([recovered.released, recovered.deferred, w.mem.stockOf(p.id)], [1, 0, 5]);
  });
  it('an order that is not yet due is never released, even if asked directly', async () => {
    const w = await shopWorld();
    const { p, orders } = await manyOrders(w, 1, 5);
    assert.equal(await w.mem.repo.releaseReservation({ orderId: orders[0].id, reason: 'expired', now: w.now() }), 'not_due');
    assert.equal(w.mem.stockOf(p.id), 4);
  });
  it('abandoned unpaid orders are released with nobody visiting the site (worker alone), and failed-payment orders too', async () => {
    const w = await shopWorld();
    const { p, orders } = await manyOrders(w, 2, 5);
    await w.mem.repo.markPaymentFailed(orders[0].id, w.now());
    w.advance(45 * MIN);
    await expireWorld(w);
    assert.equal(w.mem.stockOf(p.id), 5);
  });
  it('one failing order does not stop the others; the error is counted and logged without details', async () => {
    const w = await shopWorld();
    const { p, orders } = await manyOrders(w, 3, 5);
    w.advance(31 * MIN);
    const orig = w.mem.repo.releaseReservation;
    w.mem.repo.releaseReservation = async (i) => { if (i.orderId === orders[1].id) throw Object.assign(new Error('mongodb://u:secret@host'), { name: 'MongoNetworkError' }); return orig(i); };
    let logged = '';
    const q = console.error; console.error = (...a: unknown[]) => { logged += JSON.stringify(a); };
    let r; try { r = await expireWorld(w); } finally { console.error = q; }
    assert.equal(r.released, 2); assert.equal(r.errors, 1); assert.equal(w.mem.stockOf(p.id), 4);
    assert.equal(logged.includes('secret'), false); assert.equal(logged.includes('mongodb://'), false);
    w.mem.repo.releaseReservation = orig; // next run picks the failed one up
    assert.equal((await expireWorld(w)).released, 1); assert.equal(w.mem.stockOf(p.id), 5);
  });
  it('a permanently failing repo makes the run stop (no endless loop) and report truncated', async () => {
    const w = await shopWorld();
    await manyOrders(w, 2, 5);
    w.advance(31 * MIN);
    w.mem.repo.releaseReservation = async () => { throw new Error('down'); };
    const r = await quiet(() => expireWorld(w));
    assert.equal(r.errors, 2); assert.equal(r.truncated, true);
  });
  it('processes more than one batch per run', async () => {
    const w = await shopWorld();
    const { p } = await manyOrders(w, 7, 20);
    w.advance(31 * MIN);
    const r = await expireWorld(w, { batch: 3 });
    assert.equal(r.released, 7); assert.equal(w.mem.stockOf(p.id), 20);
  });
});

describe('expiry worker: simultaneous workers', () => {
  it('6 workers running at the same moment release each order exactly once (stock restored once)', async () => {
    const w = await shopWorld({ jitter: true });
    const { p, orders } = await manyOrders(w, 8, 20);
    w.advance(31 * MIN);
    const reports = await Promise.all(Array.from({ length: 6 }, () => expireWorld(w, { batch: 3 })));
    assert.equal(reports.reduce((s, r) => s + r.released, 0), 8);
    assert.equal(w.mem.calls.restoredUnits, 8); assert.equal(w.mem.stockOf(p.id), 20);
    for (const o of orders) assert.equal((await w.mem.repo.findOrder(o.id))!.status, 'expired');
  });
  it('120 randomised rounds of concurrent workers never over-restore stock', async () => {
    for (let round = 0; round < 120; round += 1) {
      const w = await shopWorld({ jitter: true });
      const { p } = await manyOrders(w, 3, 6);
      w.advance(31 * MIN);
      await Promise.all([expireWorld(w), expireWorld(w), expireWorld(w, { batch: 1 })]);
      assert.equal(w.mem.stockOf(p.id), 6, `round ${round}`);
      assert.equal(w.mem.calls.restoredUnits, 3, `round ${round}`);
    }
  });
});

describe('expiry vs payment races', () => {
  it('paid orders are never released: not selected, and a direct release is not_pending', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    const o = await placeOrder(w, uid(1), p.id, 2);
    await w.mem.repo.confirmPayment({ orderId: o.id, razorpayOrderId: o.razorpayOrderId!, amountPaise: o.totalPaise, paymentId: 'pay_FixturePay0001', now: w.now() });
    w.advance(5 * 60 * MIN);
    assert.deepEqual(await w.mem.repo.findExpiredOrderIds(w.now(), 10), []);
    assert.equal(await w.mem.repo.releaseReservation({ orderId: o.id, reason: 'expired', now: w.now() }), 'not_pending');
    assert.equal((await expireWorld(w)).released, 0);
    assert.equal(w.mem.stockOf(p.id), 3); assert.equal((await w.mem.repo.findOrder(o.id))!.status, 'confirmed');
  });
  it('payment arriving one millisecond BEFORE the boundary wins; the later expiry run does nothing', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    const o = await placeOrder(w, uid(1), p.id, 1);
    w.advance(30 * MIN - 1);
    assert.equal((await w.mem.repo.confirmPayment({ orderId: o.id, razorpayOrderId: o.razorpayOrderId!, amountPaise: o.totalPaise, paymentId: 'pay_FixturePay0001', now: w.now() })).kind, 'confirmed');
    w.advance(1);
    assert.equal((await expireWorld(w)).released, 0);
    assert.equal(w.mem.stockOf(p.id), 4);
  });
  it('a valid payment that arrives after the deadline but BEFORE the worker ran still confirms (stock was still held)', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    const o = await placeOrder(w, uid(1), p.id, 1);
    w.advance(30 * MIN + 5_000);
    const a = await w.mem.repo.findOrder(o.id);
    assert.equal(a!.stockState, 'reserved');
    assert.equal((await w.mem.repo.confirmPayment({ orderId: o.id, razorpayOrderId: o.razorpayOrderId!, amountPaise: o.totalPaise, paymentId: 'pay_FixturePay0001', now: w.now() })).kind, 'confirmed');
    assert.equal((await expireWorld(w)).released, 0); assert.equal(w.mem.stockOf(p.id), 4);
  });
  it('expiry wins, stock still available: a late payment RE-RESERVES the stock and confirms the order', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 5 });
    const o = await placeOrder(w, uid(1), p.id, 2);
    w.advance(31 * MIN);
    await expireWorld(w);
    assert.equal(w.mem.stockOf(p.id), 5);
    const c = await w.mem.repo.confirmPayment({ orderId: o.id, razorpayOrderId: o.razorpayOrderId!, amountPaise: o.totalPaise, paymentId: 'pay_FixturePay0001', now: w.now() });
    assert.equal(c.kind, 'late_revived');
    const s = (await w.mem.repo.findOrder(o.id))!;
    assert.deepEqual([s.status, s.paymentStatus, s.stockState, s.refundRequired], ['confirmed', 'paid', 'committed', false]);
    assert.equal(w.mem.stockOf(p.id), 3);
  });
  it('expiry wins and the stock was sold to someone else: the payment is recorded, the order is flagged for REFUND, stock is untouched and never negative', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 2 });
    const o = await placeOrder(w, uid(1), p.id, 2);
    w.advance(31 * MIN);
    await expireWorld(w);
    const other = await placeOrder(w, uid(2), p.id, 2); // takes all the stock
    assert.equal(w.mem.stockOf(p.id), 0);
    const c = await w.mem.repo.confirmPayment({ orderId: o.id, razorpayOrderId: o.razorpayOrderId!, amountPaise: o.totalPaise, paymentId: 'pay_FixturePay0001', now: w.now() });
    assert.equal(c.kind, 'late_refund_required');
    const s = (await w.mem.repo.findOrder(o.id))!;
    assert.deepEqual([s.status, s.paymentStatus, s.refundRequired, s.stockState], ['expired', 'paid', true, 'released']);
    assert.equal(w.mem.stockOf(p.id), 0); assert.equal((await w.mem.repo.findOrder(other.id))!.status, 'pending_payment');
  });
  it('through the HTTP handler a refund-required late payment is a clear 409 paid_after_expiry', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 1 });
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    w.advance(31 * MIN);
    await expireWorld(w);
    await placeOrder(w, uid(9), p.id, 1);
    const r = await h.handleVerifyPayment(w.provider, w.request('/api/payments/verify', { body: signedCheckout(o, undefined, w) }));
    assert.equal(r.status, 409); assert.equal((r.body as { error: { code: string } }).error.code, 'paid_after_expiry');
  });
  it('a customer cannot pay for an expired order through "resume payment" (409 order_not_payable)', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    const o = await placeOrder(w, w.userA.id, p.id, 1);
    w.advance(31 * MIN);
    const r = await h.handleOrderPayment(w.provider, w.request(`/api/orders/${o.id}/payment`, { method: 'POST', body: {} }), o.id);
    assert.equal(r.status, 409); assert.equal((r.body as { error: { code: string } }).error.code, 'order_not_payable');
  });
  it('500 randomised rounds of payment vs expiry at the boundary: stock is never double-restored, never negative, and a paid order is never released', async () => {
    const outcomes = new Set<string>();
    // Exercise both write orders explicitly, then keep all 500 random races.
    for (let round = 0; round < 502; round += 1) {
      const w = await shopWorld({ jitter: true });
      const p = w.mem.addProduct({ stock: 4 });
      const o = await placeOrder(w, uid(1), p.id, 1);
      w.advance(30 * MIN); // exactly due
      const pay = () => w.mem.repo.confirmPayment({
        orderId: o.id, razorpayOrderId: o.razorpayOrderId!, amountPaise: o.totalPaise,
        paymentId: 'pay_FixturePay0001', now: w.now(),
      });
      if (round === 0) {
        assert.equal((await expireWorld(w)).released, 1);
        assert.equal((await pay()).kind, 'late_revived');
      } else if (round === 1) {
        assert.equal((await pay()).kind, 'confirmed');
        assert.equal((await expireWorld(w)).released, 0);
      } else if (round % 2) {
        // Race at the final conditional write, after the provider read.
        const release = w.mem.repo.releaseReservation;
        w.mem.repo.releaseReservation = async input => {
          const [result] = await Promise.all([release(input), pay()]);
          return result;
        };
        const report = await expireWorld(w);
        assert.equal(report.errors + report.deferred, 0);
      } else {
        await Promise.all([pay(), expireWorld(w)]);
      }
      const s = (await w.mem.repo.findOrder(o.id))!;
      assert.equal(s.paymentStatus, 'paid', `round ${round}: money was received`);
      assert.equal(s.refundRequired, false, `round ${round}: stock was available`);
      assert.deepEqual([s.status, s.stockState], ['confirmed', 'committed'], `round ${round}`);
      assert.equal(w.mem.stockOf(p.id), 3, `round ${round}: exactly one unit is held for the paid order`);
      outcomes.add(s.history.some((x) => x.note.includes('re-reserved')) ? 'expiry-first' : 'payment-first');
    }
    assert.deepEqual([...outcomes].sort(), ['expiry-first', 'payment-first'], 'both interleavings were exercised');
  });
  it('the same race with a competing buyer: the unit is either held for the payer or refund-flagged, never both, never oversold', async () => {
    const seen = new Set<string>();
    for (let round = 0; round < 200; round += 1) {
      const w = await shopWorld({ jitter: true });
      const p = w.mem.addProduct({ stock: 1 });
      const o = await placeOrder(w, uid(1), p.id, 1);
      w.advance(30 * MIN);
      await w.mem.repo.setCartLine(uid(2), p.id, 1);
      await Promise.all([
        w.mem.repo.confirmPayment({ orderId: o.id, razorpayOrderId: o.razorpayOrderId!, amountPaise: o.totalPaise, paymentId: 'pay_FixturePay0001', now: w.now() }),
        expireWorld(w).then(() => placeOrder(w, uid(2), p.id, 1).catch(() => null)),
      ]);
      const s = (await w.mem.repo.findOrder(o.id))!;
      const held = [...w.mem.orders.values()].filter((x) => x.stockState === 'reserved' || x.stockState === 'committed').reduce((n, x) => n + x.items[0].quantity, 0);
      assert.ok(w.mem.stockOf(p.id) >= 0, `round ${round}`);
      assert.equal(w.mem.stockOf(p.id) + held, 1, `round ${round}: stock + held units == starting stock`);
      assert.equal(s.paymentStatus, 'paid');
      seen.add(s.refundRequired ? 'refund' : 'payer-kept-unit');
    }
    assert.ok(seen.size >= 1);
  });
});

describe('cron endpoint /api/cron/expire-reservations', () => {
  const call = (w: World, auth?: string) => h.handleExpireReservations(w.provider, new Request('https://shop.example/api/cron/expire-reservations', { method: 'POST', headers: auth ? { authorization: auth } : {} }));
  it('refuses everything when CRON_SECRET is not configured (503), never "open by default"', async () => {
    const w = await shopWorld({ cronSecret: null });
    assert.equal((await call(w, `Bearer ${CRON_SECRET}`)).status, 503);
  });
  it('requires the exact bearer secret: missing, wrong, wrong-length, wrong scheme and a customer/owner session are all 401', async () => {
    const w = await shopWorld();
    await manyOrders(w, 1, 5); w.advance(31 * MIN);
    for (const a of [undefined, 'Bearer nope', `Bearer ${CRON_SECRET}x`, `Bearer ${CRON_SECRET.slice(1)}`, `Basic ${CRON_SECRET}`, CRON_SECRET, 'Bearer ']) assert.equal((await call(w, a)).status, 401, String(a));
    const withCookie = await h.handleExpireReservations(w.provider, new Request('https://shop.example/x', { method: 'POST', headers: { cookie: w.owner.cookie } }));
    assert.equal(withCookie.status, 401);
    assert.equal([...w.mem.orders.values()][0].status, 'pending_payment');
  });
  it('with the secret it runs the expiry, reports counts only, and is no-store', async () => {
    const w = await shopWorld();
    const { p } = await manyOrders(w, 3, 5); w.advance(31 * MIN);
    const r = await call(w, `Bearer ${CRON_SECRET}`);
    assert.equal(r.status, 200); assert.equal(r.headers['Cache-Control'], 'no-store');
    assert.deepEqual(r.body, { report: { scanned: 3, released: 3, alreadyHandled: 0, notDue: 0, errors: 0, deferred: 0, truncated: false } });
    assert.equal(w.mem.stockOf(p.id), 5);
    assert.equal(JSON.stringify(r.body).includes(CRON_SECRET), false);
  });
  it('two overlapping cron calls release each order once', async () => {
    const w = await shopWorld({ jitter: true });
    const { p } = await manyOrders(w, 5, 9); w.advance(31 * MIN);
    await Promise.all([call(w, `Bearer ${CRON_SECRET}`), call(w, `Bearer ${CRON_SECRET}`), call(w, `Bearer ${CRON_SECRET}`)]);
    assert.equal(w.mem.stockOf(p.id), 9); assert.equal(w.mem.calls.restoredUnits, 5);
  });
});

describe('checkout also frees abandoned stock opportunistically', () => {
  it('a new buyer can take the last unit once the previous hold has lapsed, even before the worker ran', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct({ stock: 1 });
    await placeOrder(w, uid(1), p.id, 1);
    w.advance(31 * MIN);
    const second = await placeOrder(w, uid(2), p.id, 1);
    assert.equal(second.status, 'pending_payment'); assert.equal(w.mem.stockOf(p.id), 0);
    assert.equal(w.mem.calls.restoredUnits, 1);
  });
});

describe('fresh checkout recovery with ample stock', () => {
  it('returns an unrelated abandoned unit exactly once even across a later sweep', async () => {
    const w = await shopWorld();
    const { p, orders } = await manyOrders(w, 1, 40);
    w.advance(31 * MIN);
    await placeOrder(w, uid(2), w.mem.addProduct().id);
    assert.equal((await w.mem.repo.findOrder(orders[0].id))?.status, 'expired');
    assert.equal(w.mem.stockOf(p.id), 40);
    assert.equal((await expireWorld(w)).released, 0);
    assert.equal(w.mem.calls.restoredUnits, 1);
  });

  it('confirms a captured payment instead of releasing its stock', async () => {
    const w = await shopWorld();
    const { p, orders } = await manyOrders(w, 1, 40);
    signedCheckout(orders[0], undefined, w); // provider captured, callback never arrived
    w.advance(31 * MIN);
    await placeOrder(w, uid(2), w.mem.addProduct().id);
    assert.equal((await w.mem.repo.findOrder(orders[0].id))?.paymentStatus, 'paid');
    assert.equal(w.mem.stockOf(p.id), 39);
    assert.equal(w.mem.calls.restoredUnits, 0);
  });

  it('does not release on an inconclusive provider read', async () => {
    const w = await shopWorld();
    const { p } = await manyOrders(w, 1, 40);
    w.advance(31 * MIN);
    w.rzp.state.readFailure = 'network';
    await placeOrder(w, uid(2), w.mem.addProduct().id);
    assert.equal(w.mem.stockOf(p.id), 39);
    assert.equal(w.mem.calls.restoredUnits, 0);
  });

  it('races the worker without returning a unit twice', async () => {
    const w = await shopWorld();
    const { p } = await manyOrders(w, 1, 40);
    w.advance(31 * MIN);
    await Promise.all([placeOrder(w, uid(2), p.id), expireWorld(w)]);
    assert.equal(w.mem.calls.restoredUnits, 1);
    assert.equal(w.mem.stockOf(p.id), 39);
  });
});
