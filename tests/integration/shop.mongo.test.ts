import { checkoutWithQuote } from '../unit/helpers/shop-quote';
/**
 * Milestone 5 against a REAL MongoDB: transactional stock reservation, idempotent checkout, atomic payment confirmation,
 * the expiry worker (concurrent runs, duplicate runs, payment-vs-expiry races) and the product-deletion guard.
 * Skipped unless TEST_MONGODB_URI is set. Same safety rules as the other suites: a throwaway database named
 * unbox_love_test_<random>, no dropDatabase, fake Razorpay (no network), fixture data only.
 * Transactions require a replica set - MongoDB Atlas (any tier) qualifies; a standalone mongod does not.
 *
 *   TEST_MONGODB_URI="mongodb+srv://..."  npm run test:integration
 *
 * STATUS: written and syntax-checked only. NOT run in the build workspace (no MongoDB / npm there).
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import mongoose, { Types } from 'mongoose';
import * as adminSvc from '../../src/lib/admin/service';
import { checkout, type CheckoutCtx } from '../../src/lib/shop/checkout';
import { StockRestoreError } from '../../src/lib/shop/errors';
import { runExpiry } from '../../src/lib/shop/expiry';
import { checkIndex, SHOP_INDEX_SPECS } from '../../src/lib/shop/index-spec';
import { mongoAdminRepo } from '../../src/server/admin/mongo-repo';
import { Cart } from '../../src/server/models/cart';
import { Category } from '../../src/server/models/category';
import { Order } from '../../src/server/models/order';
import { PaymentEvent } from '../../src/server/models/payment-event';
import { PaymentIssue } from '../../src/server/models/payment-issue';
import { Product } from '../../src/server/models/product';
import { findMissingShopIndexes } from '../../src/server/shop/indexes';
import { mongoShopRepo as repo } from '../../src/server/shop/mongo-repo';
import { fakeRazorpay, RZP, checkoutBody, checkoutUser, T0 } from '../unit/helpers/shop-fixtures';
import { finishSuite, newTestDbName } from './helpers/test-db';

const uri = process.env.TEST_MONGODB_URI;
const dbName = newTestDbName('shop');
const MIN = 60_000;
const clock = { ms: T0 };
let seq = 0;
const rzp = fakeRazorpay();
const ctx = (): CheckoutCtx => ({ repo, razorpay: RZP, shippingFeePaise: 0, now: () => new Date(clock.ms), newOrderNumber: () => `UL-IT${Date.now().toString(36).toUpperCase()}${++seq}`.slice(0, 20), fetchImpl: rzp.fetchImpl });
const newUser = () => new Types.ObjectId().toHexString();
const stockOf = async (id: string) => (await Product.findById(id).lean())!.stock;

let categoryId = '';
async function mkProduct(stock: number, over: Record<string, unknown> = {}) {
  seq += 1;
  const doc = await Product.create({
    name: `Fixture Gift ${seq}`, slug: `fixture-gift-${seq}`, sku: `ITF-${seq}`, description: 'Fixture description for tests only.', categoryId,
    pricePaise: 25000, stock, status: 'published', images: [{ url: 'https://res.cloudinary.com/demo/image/upload/unbox-love/products/x.jpg', alt: 'x' }], ...over,
  });
  return String(doc._id);
}
async function place(userId: string, productId: string, qty = 1) {
  await repo.setCartLine(userId, productId, qty);
  const r = await checkoutWithQuote(ctx(), checkoutUser(userId, 'Buyer', 'buyer@example.com'), checkoutBody({ idempotencyKey: `it-${userId}-${seq}-${Math.random().toString(36).slice(2)}`.slice(0, 40) }));
  assert.equal(r.ok, true, JSON.stringify(r));
  return (await repo.findOrder((r as { ok: true; data: { order: { id: string } } }).data.order.id))!;
}

describe('shop against a real MongoDB', { skip: uri ? false : 'set TEST_MONGODB_URI to run' }, () => {
  before(async () => {
    await mongoose.connect(uri!, { dbName, serverSelectionTimeoutMS: 8000, bufferCommands: false });
    await Promise.all([Product.createIndexes(), Category.createIndexes(), Cart.createIndexes(), Order.createIndexes(), PaymentEvent.createIndexes(), PaymentIssue.createIndexes()]);
    categoryId = String((await Category.create({ name: 'Fixture Cat', slug: 'fixture-cat', visible: true }))._id);
  });
  after(async () => { await finishSuite(dbName, [Order, Cart, PaymentEvent, PaymentIssue, Product, Category]); });

  it('all shop indexes the guarantees depend on exist', async () => {
    assert.deepEqual(await findMissingShopIndexes(), []);
  });

  it('cart: add / set / remove, version bumps, concurrent first-adds create ONE cart', async () => {
    const u = newUser(), p1 = await mkProduct(5), p2 = await mkProduct(5);
    await Promise.all([repo.setCartLine(u, p1, 1), repo.setCartLine(u, p2, 2)]);
    assert.equal(await Cart.countDocuments({ userId: u }), 1);
    const c = (await repo.getCart(u))!;
    assert.equal(c.items.length, 2);
    await repo.setCartLine(u, p1, 3);
    assert.equal((await repo.getCart(u))!.items.find((i) => i.productId === p1)!.quantity, 3);
    await repo.setCartLine(u, p1, 0);
    assert.equal((await repo.getCart(u))!.items.some((i) => i.productId === p1), false);
    assert.ok((await repo.getCart(u))!.version > c.version);
  });

  it('checkout reserves stock transactionally, snapshots the items, empties the cart', async () => {
    const u = newUser(), p = await mkProduct(5, { name: 'Snapshot Hamper', pricePaise: 70000 });
    const o = await place(u, p, 2);
    assert.equal(await stockOf(p), 3);
    assert.deepEqual([o.status, o.stockState, o.totalPaise], ['pending_payment', 'reserved', 140000]);
    assert.equal(await repo.getCart(u), null);
    await Product.updateOne({ _id: p }, { $set: { name: 'Renamed', pricePaise: 1 } });
    const again = (await repo.findOrder(o.id))!;
    assert.deepEqual([again.items[0].name, again.items[0].unitPricePaise, again.items[0].sku.startsWith('ITF-')], ['Snapshot Hamper', 70000, true]);
  });

  it('a failure part-way rolls back EVERY deduction (two products, second one short)', async () => {
    const u = newUser(), a = await mkProduct(5), b = await mkProduct(1);
    await repo.setCartLine(u, a, 2); await repo.setCartLine(u, b, 1);
    const cart = (await repo.getCart(u))!;
    await Product.updateOne({ _id: b }, { $set: { stock: 0 } }); // sold out between pricing and reserving
    const r = await repo.reserveAndCreateOrder({
      userId: u, orderNumber: 'UL-ROLLBK1', idempotencyKey: 'rollback-key-0123456789', items: [
        { productId: a, name: 'a', sku: 'A', image: null, quantity: 2, unitPricePaise: 25000, lineTotalPaise: 50000 },
        { productId: b, name: 'b', sku: 'B', image: null, quantity: 1, unitPricePaise: 25000, lineTotalPaise: 25000 }],
      subtotalPaise: 75000, shippingPaise: 0, totalPaise: 75000, customer: { name: 'x', phone: '9876543210', email: 'x@example.com' },
      address: { line1: '12 Rose Lane', line2: '', city: 'Pune', state: 'Maharashtra', pincode: '411001' }, cartVersion: cart.version,
      reservationExpiresAt: new Date(Date.now() + 30 * MIN), now: new Date(),
    });
    assert.equal(r.kind, 'insufficient');
    assert.equal(await stockOf(a), 5, 'the first deduction was rolled back');
    assert.equal(await Order.countDocuments({ orderNumber: 'UL-ROLLBK1' }), 0);
    assert.ok(await repo.getCart(u), 'the cart is untouched');
  });

  it('stock 3, 10 simultaneous buyers: exactly 3 orders, stock exactly 0', async () => {
    const p = await mkProduct(3);
    const users = Array.from({ length: 10 }, newUser);
    await Promise.all(users.map((u) => repo.setCartLine(u, p, 1)));
    const rs = await Promise.all(users.map((u, i) => checkoutWithQuote(ctx(), checkoutUser(u, 'B', 'b@example.com'), checkoutBody({ idempotencyKey: `race-${i}-${u}`.slice(0, 40) }))));
    assert.equal(rs.filter((r) => r.ok).length, 3);
    assert.equal(await stockOf(p), 0);
    assert.equal(await Order.countDocuments({ 'items.productId': new Types.ObjectId(p) }), 3);
  });

  it('the same idempotency key (10 parallel requests) creates one order and one Razorpay order', async () => {
    const u = newUser(), p = await mkProduct(5);
    await repo.setCartLine(u, p, 1);
    const before = rzp.calls.length;
    const key = `idem-${u}`.slice(0, 40);
    const rs = await Promise.all(Array.from({ length: 10 }, () => checkoutWithQuote(ctx(), checkoutUser(u, 'B', 'b@example.com'), checkoutBody({ idempotencyKey: key }))));
    assert.equal(await Order.countDocuments({ userId: u }), 1);
    assert.equal(await stockOf(p), 4);
    assert.equal(rzp.calls.length - before, 1);
    assert.ok(rs.every((r) => r.ok || r.code === 'cart_empty' || r.code === 'cart_changed'));
  });

  it('different keys against the same cart: only one order is created (cart version guard)', async () => {
    const u = newUser(), p = await mkProduct(5);
    await repo.setCartLine(u, p, 2);
    await Promise.all(Array.from({ length: 6 }, (_, i) => checkoutWithQuote(ctx(), checkoutUser(u, 'B', 'b@example.com'), checkoutBody({ idempotencyKey: `diff-${i}-${u}`.slice(0, 40) }))));
    assert.equal(await Order.countDocuments({ userId: u }), 1);
    assert.equal(await stockOf(p), 3);
  });

  it('expiry: 5 concurrent workers release each order once; stock restored exactly once; a second run is a no-op', async () => {
    clock.ms += 31 * MIN;
    await runExpiry(repo, new Date(clock.ms)); // flush unpaid orders left behind by earlier tests so the counts below are exact
    const p = await mkProduct(10);
    const orders = [];
    for (let i = 0; i < 6; i += 1) orders.push(await place(newUser(), p, 1));
    assert.equal(await stockOf(p), 4);
    clock.ms += 31 * MIN;
    const reports = await Promise.all(Array.from({ length: 5 }, () => runExpiry(repo, new Date(clock.ms), { batch: 2 })));
    assert.equal(reports.reduce((s, r) => s + r.released, 0), 6);
    assert.equal(await stockOf(p), 10);
    for (const o of orders) assert.deepEqual([(await repo.findOrder(o.id))!.status, (await repo.findOrder(o.id))!.stockState], ['expired', 'released']);
    assert.equal((await runExpiry(repo, new Date(clock.ms))).released, 0);
    assert.equal(await stockOf(p), 10);
  });

  it('a paid order is never released, even long after its deadline', async () => {
    const p = await mkProduct(5);
    const o = await place(newUser(), p, 2);
    assert.equal((await repo.confirmPayment({ orderId: o.id, razorpayOrderId: o.razorpayOrderId!, amountPaise: o.totalPaise, paymentId: 'pay_ItPaid0001', now: new Date(clock.ms) })).kind, 'confirmed');
    clock.ms += 10 * 60 * MIN;
    assert.equal((await runExpiry(repo, new Date(clock.ms))).released, 0);
    assert.equal(await repo.releaseReservation({ orderId: o.id, reason: 'expired', now: new Date(clock.ms) }), 'not_pending');
    assert.equal(await stockOf(p), 3);
  });

  it('payment vs expiry at the boundary (40 rounds, both orders): the payer always ends paid, stock is never double-restored or negative', async () => {
    for (let round = 0; round < 40; round += 1) {
      const p = await mkProduct(4);
      const o = await place(newUser(), p, 1);
      clock.ms += 30 * MIN;
      const now = new Date(clock.ms);
      const jobs = [() => repo.confirmPayment({ orderId: o.id, razorpayOrderId: o.razorpayOrderId!, amountPaise: o.totalPaise, paymentId: 'pay_ItRace0001', now }), () => runExpiry(repo, now)];
      await Promise.all(round % 2 ? jobs.reverse().map((f) => f()) : jobs.map((f) => f()));
      const s = (await repo.findOrder(o.id))!;
      assert.equal(s.paymentStatus, 'paid', `round ${round}`);
      assert.deepEqual([s.status, s.stockState, s.refundRequired], ['confirmed', 'committed', false], `round ${round}`);
      assert.equal(await stockOf(p), 3, `round ${round}`);
    }
  });

  it('late payment after expiry: re-reserves when stock exists, otherwise flags a refund and leaves stock alone', async () => {
    const p = await mkProduct(1);
    const o1 = await place(newUser(), p, 1);
    clock.ms += 31 * MIN;
    await runExpiry(repo, new Date(clock.ms));
    assert.equal(await stockOf(p), 1);
    assert.equal((await repo.confirmPayment({ orderId: o1.id, razorpayOrderId: o1.razorpayOrderId!, amountPaise: o1.totalPaise, paymentId: 'pay_ItLate0001', now: new Date(clock.ms) })).kind, 'late_revived');
    assert.equal(await stockOf(p), 0);

    const q = await mkProduct(1);
    const o2 = await place(newUser(), q, 1);
    clock.ms += 31 * MIN;
    await runExpiry(repo, new Date(clock.ms));
    await place(newUser(), q, 1); // someone else takes the unit
    assert.equal((await repo.confirmPayment({ orderId: o2.id, razorpayOrderId: o2.razorpayOrderId!, amountPaise: o2.totalPaise, paymentId: 'pay_ItLate0002', now: new Date(clock.ms) })).kind, 'late_refund_required');
    const s = (await repo.findOrder(o2.id))!;
    assert.deepEqual([s.status, s.paymentStatus, s.refundRequired, s.refundStatus], ['expired', 'paid', true, 'pending']);
    assert.equal(await stockOf(q), 0);
    await Order.updateOne({ _id: o2.id }, { $unset: { refundStatus: '' } }); // legacy late-payment record before F3
    const legacyRefund = await repo.recordOrderRefund({ orderId: o2.id, ownerId: newUser(), expectedPaymentId: 'pay_ItLate0002', expectedAmountPaise: o2.totalPaise, reference: 'rfnd_late_legacy', note: 'verified in Razorpay', now: new Date(clock.ms) });
    assert.ok(legacyRefund);
    assert.equal(legacyRefund!.refundStatus, 'refunded');
  });

  it('webhook leases: of 10 simultaneous claims exactly one wins; in-progress, takeover after the lease, stale tokens, processed events', async () => {
    const now = new Date(clock.ms);
    const claims = await Promise.all(Array.from({ length: 10 }, () => repo.claimPaymentEvent({ eventId: 'evt_ItLease01', type: 'payment.captured', now, leaseMs: 60_000 })));
    assert.equal(claims.filter((c) => c.kind === 'claimed').length, 1);
    assert.equal(claims.filter((c) => c.kind === 'in_progress').length, 9);
    const first = claims.find((c) => c.kind === 'claimed')!;
    if (first.kind !== 'claimed') throw new Error('unreachable');
    // the worker "dies": after the lease a new delivery takes over; the old token can no longer complete
    const later = new Date(clock.ms + 61_000);
    const takeover = await repo.claimPaymentEvent({ eventId: 'evt_ItLease01', type: 'payment.captured', now: later, leaseMs: 60_000 });
    assert.equal(takeover.kind, 'claimed');
    if (takeover.kind !== 'claimed') throw new Error('unreachable');
    assert.equal(await repo.completePaymentEvent('evt_ItLease01', first.token, later), false);
    // an explicit release lets the very next delivery in at once
    await repo.releasePaymentEvent('evt_ItLease01', takeover.token);
    const again = await repo.claimPaymentEvent({ eventId: 'evt_ItLease01', type: 'payment.captured', now: later, leaseMs: 60_000 });
    assert.equal(again.kind, 'claimed');
    if (again.kind !== 'claimed') throw new Error('unreachable');
    assert.equal(await repo.completePaymentEvent('evt_ItLease01', again.token, later), true);
    assert.equal((await repo.claimPaymentEvent({ eventId: 'evt_ItLease01', type: 'payment.captured', now: later, leaseMs: 60_000 })).kind, 'processed');
    assert.equal(await repo.completePaymentEvent('evt_ItLease01', again.token, later), false);
    assert.equal(await PaymentEvent.countDocuments({ eventId: 'evt_ItLease01' }), 1);
  });

  it('stock restoration is all-or-nothing in a real transaction: a missing product aborts the release; nothing is credited; it succeeds once the product exists again', async () => {
    const a = await mkProduct(5), b = await mkProduct(5);
    const u = newUser();
    await repo.setCartLine(u, a, 2); await repo.setCartLine(u, b, 3);
    const r = await checkoutWithQuote(ctx(), checkoutUser(u, 'Buyer', 'buyer@example.com'), checkoutBody({ idempotencyKey: `it-restore-${seq}-${Math.random().toString(36).slice(2)}`.slice(0, 40) }));
    assert.equal(r.ok, true);
    const orderId = (r as { ok: true; data: { order: { id: string } } }).data.order.id;
    const saved = (await Product.findById(b).lean())!;
    await Product.deleteOne({ _id: b });
    clock.ms += 31 * MIN;
    await assert.rejects(() => repo.releaseReservation({ orderId, reason: 'expired', now: new Date(clock.ms) }), (e: unknown) => e instanceof StockRestoreError);
    assert.equal(await stockOf(a), 3, 'the first product was rolled back, not credited');
    const mid = (await repo.findOrder(orderId))!;
    assert.deepEqual([mid.status, mid.stockState], ['pending_payment', 'reserved']);
    await Product.create(saved); // the product is back
    assert.equal(await repo.releaseReservation({ orderId, reason: 'expired', now: new Date(clock.ms) }), 'released');
    assert.equal(await stockOf(a), 5); assert.equal(await stockOf(b), 5);
    assert.equal(await repo.releaseReservation({ orderId, reason: 'expired', now: new Date(clock.ms) }), 'not_pending');
    assert.equal(await stockOf(a), 5);
  });

  it('ambiguous Razorpay initialization is deferred; paid orders are never released', async () => {
    // Keep the shared fake provider isolated from state left by earlier tests.
    rzp.setMode('ok');
    rzp.state.readFailure = false;

    // Simulate Razorpay creating an order while its response is lost.
    // Unlike place(), this helper expects checkout to return an error and
    // retrieves the order that checkout persisted before reporting it.
    const placeAmbiguous = async (productId: string) => {
      const userId = newUser();
      const idempotencyKey = `amb-${userId}-${++seq}`.slice(0, 64);

      await repo.setCartLine(userId, productId, 1);
      rzp.setMode('timeout_after_create');

      const result = await checkoutWithQuote(
        ctx(),
        checkoutUser(userId, 'Buyer', 'buyer@example.com'),
        checkoutBody({ idempotencyKey })
      );

      assert.equal(result.ok, false, JSON.stringify(result));

      const saved = await Order.findOne({
        userId: new Types.ObjectId(userId),
        idempotencyKey,
      }).lean();

      assert.ok(saved, 'ambiguous checkout must persist its order');

      const order = await repo.findOrder(String(saved._id));
      assert.ok(order, 'persisted ambiguous order must be retrievable');
      assert.equal(
        order.paymentInitAmbiguous,
        true,
        'lost Razorpay creation response must mark initialization ambiguous'
      );

      // timeout_after_create applies to the next order creation only.
      rzp.setMode('ok');
      return order;
    };

    try {
      // CASE 1: An ambiguous unpaid order must not be released by expiry.
      const p = await mkProduct(5);
      const o = await placeAmbiguous(p);

      clock.ms += 31 * MIN;

      assert.equal(
        await repo.releaseReservation({
          orderId: o.id,
          reason: 'expired',
          now: new Date(clock.ms),
        }),
        'ambiguous'
      );
      assert.equal(await stockOf(p), 4);

      const report = await runExpiry(repo, new Date(clock.ms));
      assert.ok(report.deferred >= 1);
      assert.equal(await stockOf(p), 4);

      // Explicitly resolve the ambiguity before permitting release.
      assert.equal(
        await repo.releaseReservation({
          orderId: o.id,
          reason: 'expired',
          now: new Date(clock.ms),
          allowAmbiguous: true,
        }),
        'released'
      );
      assert.equal(await stockOf(p), 5);

      // CASE 2: A paid order is never released, even if initialization
      // originally had an ambiguous outcome.
      const q = await mkProduct(5);
      const paid = await placeAmbiguous(q);
      const providerId = 'order_ItPaidAssociation01';
      assert.equal(
        await repo.attachRazorpayOrder(paid.id, providerId),
        true
      );

      const confirmation = await repo.confirmPayment({
        orderId: paid.id,
        razorpayOrderId: providerId,
        amountPaise: paid.totalPaise,
        paymentId: 'pay_ItPaid000001',
        now: new Date(clock.ms),
      });
      assert.equal(confirmation.kind, 'confirmed');

      assert.equal(
        await repo.releaseReservation({
          orderId: paid.id,
          reason: 'expired',
          now: new Date(clock.ms + 31 * MIN),
          allowAmbiguous: true,
        }),
        'not_pending'
      );
      assert.equal(await stockOf(q), 4);

      // CASE 3: Attaching the reconciled Razorpay order clears ambiguity.
      const r2 = await mkProduct(5);
      const o2 = await placeAmbiguous(r2);

      assert.equal(
        await repo.attachRazorpayOrder(o2.id, 'order_ItAttach000001'),
        true
      );
      assert.equal(
        (await repo.findOrder(o2.id))!.paymentInitAmbiguous,
        false
      );
      assert.equal(
        (await repo.findOrderByOrderNumber(o2.orderNumber))!.id,
        o2.id
      );
    } finally {
      // Never leak fake-provider failure modes into later integration tests.
      rzp.state.readFailure = false;
      rzp.setMode('ok');
    }
  });

  it('payment issues: one row per problem (concurrent writers included), occurrences counted, resolvable once', async () => {
    const now = new Date(clock.ms);
    const input = { kind: 'payment_mismatch' as const, dedupeKey: 'payment_mismatch:it:1', orderId: null, orderNumber: null, razorpayOrderId: 'order_ItIssue0001', razorpayPaymentId: 'pay_ItIssue0001', expectedAmountPaise: 5000, actualAmountPaise: 100, currency: 'INR', source: 'webhook' as const, detail: 'does not match: amount', now };
    await Promise.all(Array.from({ length: 8 }, () => repo.recordPaymentIssue(input)));
    assert.equal(await PaymentIssue.countDocuments({ dedupeKey: input.dedupeKey }), 1);
    const open = await repo.listPaymentIssues({ status: 'open', skip: 0, limit: 50 });
    const row = open.items.find((i) => i.razorpayPaymentId === 'pay_ItIssue0001')!;
    assert.equal(row.occurrences, 8); assert.equal(row.actualAmountPaise, 100); assert.equal(row.status, 'open');
    const done = (await repo.resolvePaymentIssue({ id: row.id, note: 'handled', now }))!;
    assert.deepEqual([done.status, done.resolvedNote], ['resolved', 'handled']);
    assert.equal((await repo.resolvePaymentIssue({ id: row.id, note: 'again', now }))!.resolvedNote, 'handled');
    assert.equal(await repo.resolvePaymentIssue({ id: new Types.ObjectId().toHexString(), note: 'x', now }), null);
    // the same problem again reopens it: open, resolution cleared, occurrences keep counting (also with concurrent writers)
    const later = new Date(clock.ms + MIN);
    await Promise.all(Array.from({ length: 4 }, () => repo.recordPaymentIssue({ ...input, now: later })));
    const reopened = (await repo.listPaymentIssues({ status: 'open', skip: 0, limit: 50 })).items.find((i) => i.razorpayPaymentId === 'pay_ItIssue0001')!;
    assert.deepEqual([reopened.status, reopened.resolvedAt, reopened.resolvedNote, reopened.occurrences], ['open', null, '', 12]);
    assert.equal(reopened.lastSeenAt.getTime(), later.getTime());
    assert.equal(await PaymentIssue.countDocuments({ dedupeKey: input.dedupeKey }), 1);
  });

  it('index verification judges real index metadata: wrong TTL / uniqueness / partial filter / key order are reported', async () => {
    const scratch = mongoose.connection.collection('scratch_index_check');
    await scratch.createIndex({ receivedAt: 1 }, { name: 'payment_event_ttl', expireAfterSeconds: 30 * 24 * 3600 });
    await scratch.createIndex({ razorpayOrderId: 1 }, { name: 'order_razorpay_unique', unique: true }); // no partial filter
    await scratch.createIndex({ createdAt: -1, userId: 1 }, { name: 'order_user_recent' });
    const info = await scratch.indexes();
    const spec = (n: string) => SHOP_INDEX_SPECS.find((x) => x.name === n)!;
    assert.match(checkIndex(spec('payment_event_ttl'), info)[0], /expireAfterSeconds must be 7776000/);
    assert.match(checkIndex(spec('order_razorpay_unique'), info)[0], /partialFilterExpression/);
    assert.match(checkIndex(spec('order_user_recent'), info)[0], /wrong key/);
    await scratch.drop();
  });

  it('owner transitions are conditional: of two conflicting changes exactly one wins', async () => {
    const p = await mkProduct(5);
    const o = await place(newUser(), p, 1);
    await repo.confirmPayment({ orderId: o.id, razorpayOrderId: o.razorpayOrderId!, amountPaise: o.totalPaise, paymentId: 'pay_ItOwner001', now: new Date(clock.ms) });
    const rs = await Promise.all([
      repo.transitionOrder({ orderId: o.id, from: ['confirmed'], to: 'processing', note: '', now: new Date(clock.ms) }),
      repo.transitionOrder({ orderId: o.id, from: ['confirmed'], to: 'cancelled', note: '', now: new Date(clock.ms) }),
    ]);
    assert.equal(rs.filter(Boolean).length, 1);
    assert.equal((await repo.findOrder(o.id))!.history.length, 3);
  });

  it('paid cancellation waits for explicit restock approval; approval restores stock exactly once', async () => {
    const p = await mkProduct(8);
    const o = await place(newUser(), p, 2);
    await repo.confirmPayment({ orderId: o.id, razorpayOrderId: o.razorpayOrderId!, amountPaise: o.totalPaise, paymentId: 'pay_ItCancelRestock01', now: new Date(clock.ms) });
    const cancelled = await repo.transitionOrder({ orderId: o.id, from: ['confirmed'], to: 'cancelled', note: 'customer cancellation', now: new Date(clock.ms) });
    assert.ok(cancelled);
    assert.deepEqual([await stockOf(p), cancelled!.restockStatus, cancelled!.refundStatus], [6, 'pending_approval', 'pending']);
    const approved = await repo.approveOrderRestock({ orderId: o.id, ownerId: newUser(), note: 'return checked', now: new Date(clock.ms) });
    assert.ok(approved);
    assert.deepEqual([await stockOf(p), approved!.stockState, approved!.restockStatus], [8, 'released', 'restocked']);
    assert.equal(approved!.restockNote, 'return checked');
    assert.deepEqual([approved!.refundRequired, approved!.refundStatus], [true, 'pending'], 'restocking does not complete or alter the pending refund');
    assert.equal(await repo.approveOrderRestock({ orderId: o.id, ownerId: newUser(), note: '', now: new Date(clock.ms) }), null);
    assert.equal(await stockOf(p), 8);
  });

  it('concurrent MongoDB restock approvals restore stock exactly once', async () => {
    const p = await mkProduct(8);
    const o = await place(newUser(), p, 2);
    await repo.confirmPayment({ orderId: o.id, razorpayOrderId: o.razorpayOrderId!, amountPaise: o.totalPaise, paymentId: 'pay_ItCancelRestock03', now: new Date(clock.ms) });
    await repo.transitionOrder({ orderId: o.id, from: ['confirmed'], to: 'cancelled', note: '', now: new Date(clock.ms) });
    const ownerA = newUser(), ownerB = newUser();
    const results = await Promise.all([
      repo.approveOrderRestock({ orderId: o.id, ownerId: ownerA, note: 'A', now: new Date(clock.ms) }),
      repo.approveOrderRestock({ orderId: o.id, ownerId: ownerB, note: 'B', now: new Date(clock.ms) }),
    ]);
    assert.equal(results.filter(Boolean).length, 1);
    assert.equal(await stockOf(p), 8);
    assert.equal((await repo.findOrder(o.id))!.restockStatus, 'restocked');
  });

  it('restock transaction rolls back order state when an order product is missing', async () => {
    const p = await mkProduct(8);
    const o = await place(newUser(), p, 2);
    await repo.confirmPayment({ orderId: o.id, razorpayOrderId: o.razorpayOrderId!, amountPaise: o.totalPaise, paymentId: 'pay_ItCancelRestock02', now: new Date(clock.ms) });
    await repo.transitionOrder({ orderId: o.id, from: ['confirmed'], to: 'cancelled', note: '', now: new Date(clock.ms) });
    await Product.deleteOne({ _id: p });
    await assert.rejects(() => repo.approveOrderRestock({ orderId: o.id, ownerId: newUser(), note: '', now: new Date(clock.ms) }), StockRestoreError);
    const unchanged = (await repo.findOrder(o.id))!;
    assert.deepEqual([unchanged.stockState, unchanged.restockStatus], ['committed', 'pending_approval']);
  });

  it('refund completion is an explicit owner record and remains independent from stock approval', async () => {
    const p = await mkProduct(8);
    const o = await place(newUser(), p, 1);
    await repo.confirmPayment({ orderId: o.id, razorpayOrderId: o.razorpayOrderId!, amountPaise: o.totalPaise, paymentId: 'pay_ItRefundRecord01', now: new Date(clock.ms) });
    await repo.transitionOrder({ orderId: o.id, from: ['confirmed'], to: 'cancelled', note: '', now: new Date(clock.ms) });
    const ownerId = newUser();
    const recorded = await repo.recordOrderRefund({ orderId: o.id, ownerId, expectedPaymentId: 'pay_ItRefundRecord01', expectedAmountPaise: o.totalPaise, reference: 'rfnd_it_123456', note: 'verified in Razorpay', now: new Date(clock.ms) });
    assert.ok(recorded);
    assert.deepEqual([recorded!.refundRequired, recorded!.refundStatus, recorded!.refundReference, recorded!.refundRecordedBy], [false, 'refunded', 'rfnd_it_123456', ownerId]);
    assert.equal(recorded!.restockStatus, 'pending_approval');
    assert.equal(await stockOf(p), 7);
    assert.equal(await repo.recordOrderRefund({ orderId: o.id, ownerId, expectedPaymentId: 'pay_ItRefundRecord01', expectedAmountPaise: o.totalPaise, reference: 'rfnd_duplicate', note: '', now: new Date(clock.ms) }), null);
    // Completed refund FIRST, restock afterwards: approving the restock must neither reopen nor overwrite the refund.
    const refundAt = recorded!.refundRecordedAt!.getTime();
    const restocked = await repo.approveOrderRestock({ orderId: o.id, ownerId: newUser(), note: 'returned to shelf', now: new Date(clock.ms + MIN) });
    assert.ok(restocked);
    assert.deepEqual([restocked!.refundRequired, restocked!.refundStatus, restocked!.refundReference, restocked!.refundRecordedBy, restocked!.refundNote], [false, 'refunded', 'rfnd_it_123456', ownerId, 'verified in Razorpay']);
    assert.equal(restocked!.refundRecordedAt!.getTime(), refundAt, 'refund audit timestamp unchanged');
    assert.deepEqual([restocked!.stockState, restocked!.restockStatus, restocked!.restockNote], ['released', 'restocked', 'returned to shelf']);
    assert.equal(await stockOf(p), 8, 'stock restored');
    const stored = (await Order.findById(o.id).lean()) as unknown as Record<string, unknown>; // the stored document, not just the returned record
    assert.deepEqual([stored.refundRequired, stored.refundStatus, stored.refundReference], [false, 'refunded', 'rfnd_it_123456']);
    assert.equal(await repo.approveOrderRestock({ orderId: o.id, ownerId: newUser(), note: 'again', now: new Date(clock.ms + 2 * MIN) }), null);
    assert.equal(await stockOf(p), 8, 'a second approval restores nothing: stock is restored exactly once');
    assert.equal(await repo.recordOrderRefund({ orderId: o.id, ownerId, expectedPaymentId: 'pay_ItRefundRecord01', expectedAmountPaise: o.totalPaise, reference: 'rfnd_after_restock', note: '', now: new Date(clock.ms) }), null);
    assert.equal((await repo.findOrder(o.id))!.refundReference, 'rfnd_it_123456', 'a completed refund can never be reopened or replaced');
  });

  it('legacy paid cancellations without F3 fields remain actionable after deployment', async () => {
    const p = await mkProduct(5);
    const o = await place(newUser(), p, 1);
    await repo.confirmPayment({ orderId: o.id, razorpayOrderId: o.razorpayOrderId!, amountPaise: o.totalPaise, paymentId: 'pay_ItLegacyF301', now: new Date(clock.ms) });
    await repo.transitionOrder({ orderId: o.id, from: ['confirmed'], to: 'cancelled', note: '', now: new Date(clock.ms) });
    await Order.updateOne({ _id: o.id }, { $unset: { restockStatus: '', refundStatus: '' }, $set: { refundRequired: false } });
    const legacy = (await repo.findOrder(o.id))!;
    assert.deepEqual([legacy.restockStatus, legacy.refundStatus, legacy.refundRequired], ['pending_approval', 'pending', true]);
    const ownerId = newUser();
    const restocked = await repo.approveOrderRestock({ orderId: o.id, ownerId, note: 'legacy return', now: new Date(clock.ms) });
    assert.ok(restocked);
    assert.deepEqual([restocked!.refundRequired, restocked!.refundStatus], [true, 'pending'], 'legacy refund stays actionable after restock');
    const refunded = await repo.recordOrderRefund({ orderId: o.id, ownerId, expectedPaymentId: 'pay_ItLegacyF301', expectedAmountPaise: o.totalPaise, reference: 'rfnd_legacy_123', note: 'manual refund done', now: new Date(clock.ms) });
    assert.ok(refunded);
    assert.equal(refunded!.refundStatus, 'refunded');
    assert.equal(await stockOf(p), 5);
  });

  it('a unique Razorpay order id cannot be attached to two orders', async () => {
    const o1 = await place(newUser(), await mkProduct(5), 1), o2 = await place(newUser(), await mkProduct(5), 1);
    await Order.updateOne({ _id: o1.id }, { $set: { razorpayOrderId: null } });
    await Order.updateOne({ _id: o2.id }, { $set: { razorpayOrderId: null } });
    assert.equal(await repo.attachRazorpayOrder(o1.id, 'order_ItUnique0001'), true);
    await assert.rejects(() => repo.attachRazorpayOrder(o2.id, 'order_ItUnique0001'));
  });

  it('product deletion protection: a product in ANY order cannot be permanently deleted, archiving still works', async () => {
    const p = await mkProduct(5);
    await place(newUser(), p, 1);
    await Product.updateOne({ _id: p }, { $set: { status: 'archived' } }); // archived products are otherwise deletable
    assert.equal(await mongoAdminRepo.productReferencedByOrders(p), true);
    const r = await adminSvc.deleteProduct(mongoAdminRepo, p);
    assert.equal(r.ok, false);
    assert.equal(!r.ok && r.code, 'product_in_orders');
    assert.ok(await Product.exists({ _id: p }));
    const free = await mkProduct(5, { status: 'draft' });
    assert.equal((await adminSvc.deleteProduct(mongoAdminRepo, free)).ok, true);
  });

  it('a draft/archived/hidden-category product cannot be bought (findProducts reports purchasable=false)', async () => {
    const hidden = String((await Category.create({ name: 'Hidden Cat', slug: 'hidden-cat', visible: false }))._id);
    const [pub, draft, arch, inHidden] = [await mkProduct(5), await mkProduct(5, { status: 'draft' }), await mkProduct(5, { status: 'archived' }), await mkProduct(5, { categoryId: hidden })];
    const got = new Map((await repo.findProducts([pub, draft, arch, inHidden])).map((x) => [x.id, x.purchasable]));
    assert.deepEqual([got.get(pub), got.get(draft), got.get(arch), got.get(inHidden)], [true, false, false, false]);
  });
});
