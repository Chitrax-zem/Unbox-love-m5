import { checkoutWithQuote } from './helpers/shop-quote';
/**
 * F3 paid-cancellation resolution, end to end through the REAL handlers (auth, CSRF, validation, services) against the
 * in-memory repository. It complements shop-orders.test.ts with the cross-workflow orderings, the invalid-input and
 * invalid-state paths, and the failure path of a restock whose product no longer exists.
 *
 * The same sequences run against a real MongoDB in tests/integration/shop.mongo.test.ts (not runnable offline).
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as h from '../../src/lib/shop/handlers';
import { checkout } from '../../src/lib/shop/checkout';
import { checkoutBody, checkoutUser, shopWorld, type Who } from './helpers/shop-fixtures';
import { checkoutCtx, placeOrder, type World } from './helpers/shop-flow';

type Opts = { who?: Who; csrf?: boolean | string; origin?: string | null; rawBody?: string };
const code = (b: unknown) => (b as { error: { code: string } }).error.code;
const cancel = (w: World, id: string) => h.handleAdminUpdateOrder(w.provider, w.request(`/api/admin/orders/${id}`, { who: 'owner', method: 'PATCH', body: { status: 'cancelled', note: 'customer asked' } }), id);
const restock = (w: World, id: string, body: unknown = {}, o: Opts = {}) =>
  h.handleAdminApproveRestock(w.provider, w.request(`/api/admin/orders/${id}/restock`, { who: 'owner', method: 'POST', ...(o.rawBody === undefined ? { body } : {}), ...o }), id);
const refund = (w: World, id: string, body: unknown = { reference: 'rfnd_fixture_0001' }, o: Opts = {}) =>
  h.handleAdminRecordRefund(w.provider, w.request(`/api/admin/orders/${id}/refund`, { who: 'owner', method: 'POST', ...(o.rawBody === undefined ? { body } : {}), ...o }), id);
const stored = async (w: World, id: string) => (await w.mem.repo.findOrder(id))!;

async function paidOrder(w: World, qty = 1, stock = 9) {
  const p = w.mem.addProduct({ stock });
  const o = await placeOrder(w, w.userA.id, p.id, qty);
  await w.mem.repo.confirmPayment({ orderId: o.id, razorpayOrderId: o.razorpayOrderId!, amountPaise: o.totalPaise, paymentId: 'pay_FixturePay0001', now: w.now() });
  return { p, o };
}
async function paidCancelledOrder(w: World, qty = 1) {
  const r = await paidOrder(w, qty);
  assert.equal((await cancel(w, r.o.id)).status, 200);
  const mockRefunds = new Map(
    ['rfnd_First0001', 'rfnd_Second0001', 'rfnd_Race0001', 'rfnd_Race0002'].map(id => [
      id,
      {
        entity: 'refund',
        id,
        payment_id: 'pay_FixturePay0001',
        amount: r.o.totalPaise,
        currency: 'INR',
        status: 'processed',
      },
    ] as const),
  );
  w.deps.refundEvidenceReader = async id => mockRefunds.get(id) ?? null;
  return r;
}

describe('F3: refund and restock are independent, in either order', () => {
  it('a COMPLETED refund is never reopened or altered by a later restock approval (refund first, restock second)', async () => {
    const w = await shopWorld();
    const { p, o } = await paidCancelledOrder(w, 2);
    assert.equal(w.mem.stockOf(p.id), 7);
    assert.equal((await refund(w, o.id, { reference: 'rfnd_First0001', note: 'verified in Razorpay' })).status, 200);
    const refunded = await stored(w, o.id);
    w.advance(60_000);
    const r = await restock(w, o.id, { note: 'returned to shelf' });
    assert.equal(r.status, 200);
    const after = await stored(w, o.id);
    assert.deepEqual([after.refundRequired, after.refundStatus, after.refundReference, after.refundRecordedBy, after.refundNote], [false, 'refunded', 'rfnd_First0001', w.owner.id, 'verified in Razorpay']);
    assert.equal(after.refundRecordedAt!.getTime(), refunded.refundRecordedAt!.getTime(), 'refund timestamp unchanged');
    assert.deepEqual([after.restockStatus, after.stockState, after.restockNote, after.restockApprovedBy], ['restocked', 'released', 'returned to shelf', w.owner.id]);
    assert.equal(w.mem.stockOf(p.id), 9, 'stock restored');
    // the response body shows the same independent states
    const body = (r.body as { order: { refundStatus: string; restockStatus: string; refundReference: string } }).order;
    assert.deepEqual([body.refundStatus, body.restockStatus, body.refundReference], ['refunded', 'restocked', 'rfnd_First0001']);
    // nothing can be repeated or replaced afterwards
    assert.equal((await restock(w, o.id)).status, 409);
    assert.equal(w.mem.stockOf(p.id), 9, 'restored exactly once');
    const again = await refund(w, o.id, { reference: 'rfnd_replacement' });
    assert.deepEqual([again.status, code(again.body)], [409, 'refund_not_pending']);
    assert.equal((await stored(w, o.id)).refundReference, 'rfnd_First0001');
  });

  it('a PENDING refund stays pending through a restock, and recording it later leaves the restock record untouched (restock first, refund second)', async () => {
    const w = await shopWorld();
    const { p, o } = await paidCancelledOrder(w, 2);
    assert.equal((await restock(w, o.id, { note: 'sealed package' })).status, 200);
    const restocked = await stored(w, o.id);
    assert.deepEqual([restocked.refundRequired, restocked.refundStatus, restocked.refundReference], [true, 'pending', null]);
    assert.equal(w.mem.stockOf(p.id), 9);
    w.advance(60_000);
    assert.equal((await refund(w, o.id, { reference: 'rfnd_Second0001' })).status, 200);
    const after = await stored(w, o.id);
    assert.deepEqual([after.refundRequired, after.refundStatus, after.refundReference], [false, 'refunded', 'rfnd_Second0001']);
    assert.deepEqual([after.restockStatus, after.stockState, after.restockNote, after.restockApprovedBy], ['restocked', 'released', 'sealed package', w.owner.id]);
    assert.equal(after.restockApprovedAt!.getTime(), restocked.restockApprovedAt!.getTime(), 'restock timestamp unchanged');
    assert.equal(w.mem.stockOf(p.id), 9);
  });

  it('a restock approval and a refund recording that happen at the same time both apply, independently and exactly once', async () => {
    const w = await shopWorld({ jitter: true });
    const { p, o } = await paidCancelledOrder(w, 3);
    const rs = await Promise.all([restock(w, o.id, { note: 'A' }), refund(w, o.id, { reference: 'rfnd_Race0001' }), restock(w, o.id, { note: 'B' }), refund(w, o.id, { reference: 'rfnd_Race0002' })]);
    assert.deepEqual(rs.map((x) => x.status).sort(), [200, 200, 409, 409]);
    const s = await stored(w, o.id);
    assert.deepEqual([s.restockStatus, s.stockState, s.refundStatus, s.refundRequired], ['restocked', 'released', 'refunded', false]);
    assert.equal(w.mem.stockOf(p.id), 9, 'stock restored exactly once (6 + 3)');
    assert.ok(['rfnd_Race0001', 'rfnd_Race0002'].includes(s.refundReference!));
  });
});

describe('F3: invalid input and invalid states change nothing', () => {
  it('restock approval rejects extra fields, over-long notes and non-object or malformed bodies (400) without touching stock or the order', async () => {
    const w = await shopWorld();
    const { p, o } = await paidCancelledOrder(w);
    for (const body of [{ note: 'x', extra: 1 }, { note: 'n'.repeat(201) }, { note: 5 }, [], 'text', null]) assert.equal((await restock(w, o.id, body)).status, 400, JSON.stringify(body));
    assert.equal((await restock(w, o.id, undefined, { rawBody: '{not json' })).status, 400);
    assert.equal(w.mem.stockOf(p.id), 8);
    const s = await stored(w, o.id);
    assert.deepEqual([s.restockStatus, s.stockState], ['pending_approval', 'committed']);
  });

  it('restock approval is a 409 unless the order is a paid cancellation still waiting for it; unknown or malformed ids are 404', async () => {
    const w = await shopWorld();
    const { p, o } = await paidOrder(w); // paid + confirmed, never cancelled
    const notCancelled = await restock(w, o.id);
    assert.deepEqual([notCancelled.status, code(notCancelled.body)], [409, 'restock_not_pending']);
    const unpaid = await placeOrder(w, w.userB.id, p.id, 1); // pending_payment, unpaid
    assert.equal((await restock(w, unpaid.id)).status, 409);
    assert.equal(w.mem.stockOf(p.id), 7, 'neither refusal moved stock');
    assert.equal((await restock(w, 'e'.repeat(24))).status, 404);
    assert.equal((await restock(w, 'not-an-id')).status, 404);
  });

  it('refund recording rejects a missing, blank or over-long reference, extra fields and non-object bodies (400), and records nothing', async () => {
    const w = await shopWorld();
    const { o } = await paidCancelledOrder(w);
    const bodies: unknown[] = [{}, { reference: '' }, { reference: '   ' }, { reference: 'r'.repeat(101) }, { reference: 7 }, { reference: 'rfnd_ok_0001', amount: 100 }, { reference: 'rfnd_ok_0001', note: 'n'.repeat(201) }, [], 'text'];
    for (const body of bodies) assert.equal((await refund(w, o.id, body)).status, 400, JSON.stringify(body));
    assert.equal((await refund(w, o.id, undefined, { rawBody: '{not json' })).status, 400);
    const s = await stored(w, o.id);
    assert.deepEqual([s.refundStatus, s.refundRequired, s.refundReference, s.refundRecordedBy], ['pending', true, null, null]);
  });

  it('a refund can only be recorded for an order that is actually waiting for one (409); unknown or malformed ids are 404', async () => {
    const w = await shopWorld();
    const { p, o } = await paidOrder(w); // paid, confirmed: nothing to refund
    const fine = await refund(w, o.id);
    assert.deepEqual([fine.status, code(fine.body)], [409, 'refund_not_pending']);
    const unpaid = await placeOrder(w, w.userB.id, p.id, 1);
    assert.equal((await refund(w, unpaid.id)).status, 409);
    assert.equal((await refund(w, 'e'.repeat(24))).status, 404);
    assert.equal((await refund(w, 'not-an-id')).status, 404);
    assert.deepEqual([(await stored(w, o.id)).refundStatus, (await stored(w, o.id)).refundReference], ['not_required', null]);
  });

  it('owner requests without a valid CSRF token or from a foreign origin cannot approve a restock or record a refund, and change nothing', async () => {
    const w = await shopWorld();
    const { p, o } = await paidCancelledOrder(w);
    for (const opt of [{ csrf: false }, { csrf: 'wrong-token' }, { origin: 'https://evil.example' }] as Opts[]) {
      assert.equal((await restock(w, o.id, {}, opt)).status, 403, `restock ${JSON.stringify(opt)}`);
      assert.equal((await refund(w, o.id, { reference: 'rfnd_csrf_0001' }, opt)).status, 403, `refund ${JSON.stringify(opt)}`);
    }
    assert.equal(w.mem.stockOf(p.id), 8);
    const s = await stored(w, o.id);
    assert.deepEqual([s.restockStatus, s.refundStatus, s.refundReference], ['pending_approval', 'pending', null]);
  });
});

describe('F3: a restock that cannot complete is rolled back and explained', () => {
  it('a missing product makes the approval a clear 409 (not a 500) and leaves the order, the refund and every other product\'s stock unchanged; it works once the product is back', async () => {
    const w = await shopWorld();
    const p1 = w.mem.addProduct({ stock: 9 }), p2 = w.mem.addProduct({ stock: 9 });
    await w.mem.repo.setCartLine(w.userA.id, p1.id, 2);
    await w.mem.repo.setCartLine(w.userA.id, p2.id, 3);
    const made = await checkoutWithQuote(checkoutCtx(w), checkoutUser(w.userA.id, 'Buyer', 'buyer@example.com'), checkoutBody({ idempotencyKey: 'f3-two-lines-0123456789' }));
    assert.equal(made.ok, true);
    const id = (made as { ok: true; data: { order: { id: string } } }).data.order.id;
    const paymentOrder = await w.mem.repo.findOrder(id);
    assert.ok(paymentOrder?.razorpayOrderId);
    await w.mem.repo.confirmPayment({ orderId: id, razorpayOrderId: paymentOrder.razorpayOrderId, amountPaise: paymentOrder.totalPaise, paymentId: 'pay_FixturePay0002', now: w.now() });
    assert.equal((await cancel(w, id)).status, 200);
    assert.deepEqual([w.mem.stockOf(p1.id), w.mem.stockOf(p2.id)], [7, 6]);

    const saved = w.mem.products.get(p2.id)!;
    w.mem.products.delete(p2.id); // the product was deleted after the order was placed
    const r = await restock(w, id, { note: 'try' });
    assert.deepEqual([r.status, code(r.body)], [409, 'restock_product_missing']);
    assert.equal(JSON.stringify(r.body).includes('stack'), false);
    assert.equal(w.mem.stockOf(p1.id), 7, 'the first product was not credited');
    const s = await stored(w, id);
    assert.deepEqual([s.stockState, s.restockStatus, s.refundStatus, s.refundRequired], ['committed', 'pending_approval', 'pending', true]);

    w.mem.products.set(p2.id, saved); // product is back: the same approval now succeeds, once
    assert.equal((await restock(w, id, { note: 'retry' })).status, 200);
    assert.deepEqual([w.mem.stockOf(p1.id), w.mem.stockOf(p2.id)], [9, 9]);
    assert.equal((await restock(w, id)).status, 409);
    assert.deepEqual([w.mem.stockOf(p1.id), w.mem.stockOf(p2.id)], [9, 9]);
  });
});


describe('REF01: unverified refund completion', () => {
  it('retains pending refund when evidence reader is unavailable', async () => {
    const w = await shopWorld();
    const { p, o } = await paidCancelledOrder(w);
    delete w.deps.refundEvidenceReader;
    const r = await refund(w, o.id, { reference: 'rfnd_First0001' });
    assert.equal(r.status, 409);
    assert.equal(code(r.body), 'refund_verification_unavailable');
    const saved = await stored(w, o.id);
    assert.equal(saved.refundRequired, true);
    assert.equal(saved.refundStatus, 'pending');
    assert.equal(saved.refundReference, null);
    assert.equal(w.mem.stockOf(p.id), 8);
  });

  it('rejects an unknown refund reference', async () => {
    const w = await shopWorld();
    const { o } = await paidCancelledOrder(w);
    const r = await refund(w, o.id, { reference: 'rfnd_Unknown0001' });
    assert.equal(r.status, 409);
    assert.equal((await stored(w, o.id)).refundRequired, true);
  });

  it('retains pending refund when the mock reader throws', async () => {
    const w = await shopWorld();
    const { o } = await paidCancelledOrder(w);
    w.deps.refundEvidenceReader = async () => {
      throw new Error('Simulated provider failure');
    };
    const r = await refund(w, o.id, { reference: 'rfnd_First0001' });
    assert.equal(r.status, 409);
    assert.equal(code(r.body), 'refund_verification_unavailable');
    assert.equal((await stored(w, o.id)).refundRequired, true);
  });
});