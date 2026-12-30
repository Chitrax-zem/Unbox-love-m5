import { coupons, reserveCoupon, stillEligible } from './coupons';
import { MAX_UNPAID_RESERVATIONS } from '../../lib/shop/constants';
/**
 * MongoDB implementation of ShopRepo.
 *
 * Atomicity rules:
 * - Single-document changes use conditional updates as their concurrency guards.
 * - Changes to an order and product stock together run in a MongoDB transaction.
 * - Paid orders are never released by the unpaid reservation-release workflow.
 *
 * This repository does not open the connection or decide authorization.
 */

import { randomUUID } from 'node:crypto';

import mongoose, { Types, type ClientSession } from 'mongoose';

import type {

  Address, CartRecord, ConfirmResult, EventClaim, HistoryEntry, OrderDraft, OrderItem, OrderQuery, OrderRecord, PaymentIssueRecord, ReleaseResult, ReserveResult, SaleProduct, ShopRepo,

} from '@/lib/shop/types';

import { StockRestoreError } from '@/lib/shop/errors';
import { MAX_STOCK } from '@/lib/catalogue/constants';

import { MAX_LINE_QTY, MAX_CART_LINES, type OrderStatus } from '@/lib/shop/constants';

import type { Lean } from '../catalogue/mongo-repo';

import { Cart } from '../models/cart';

import { Category } from '../models/category';

import { Order } from '../models/order';

import { PaymentEvent } from '../models/payment-event';

import { PaymentIssue } from '../models/payment-issue';

import { Product } from '../models/product';

const oid = (id: string) => new Types.ObjectId(id);

const escapeRegex = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function isDuplicateKey(err: unknown): { index: string } | null {

  const e = err as { code?: number; keyPattern?: Record<string, unknown>; message?: string };

  if (e?.code !== 11000) return null;

  const k = Object.keys(e.keyPattern ?? {});

  if (k.includes('orderNumber') || /order_number_unique/.test(e.message ?? '')) return { index: 'orderNumber' };

  if (k.includes('idempotencyKey') || /order_idempotency_unique/.test(e.message ?? '')) return { index: 'idempotencyKey' };

  return { index: k.join(',') || 'other' };

}

/** Thrown inside a transaction to ROLL IT BACK while still returning a normal, typed result to the caller. */

class Rollback<T> extends Error {

  constructor(readonly result: T) { super('rollback'); this.name = 'Rollback'; }

}

/** Runs `fn` in a transaction (the driver retries transient errors). `Rollback` aborts and yields its result. */

async function inTransaction<T>(fn: (session: ClientSession) => Promise<T>): Promise<T> {

  const session = await mongoose.startSession();

  try {

    let result: T | undefined;

    let have = false;

    try {

      await session.withTransaction(async () => { have = false; result = await fn(session); have = true; });

    } catch (err) {

      if (err instanceof Rollback) return err.result as T;

      throw err;

    }

    if (!have) throw new Error('transaction produced no result');

    return result as T;

  } finally {

    await session.endSession();

  }

}

function toOrder(d: Lean): OrderRecord {

  // Older paid cancellations may have no F3 workflow fields at all.
  // Keep them actionable unless an explicit refund completion is recorded.
  const legacyRefundRequired =
    d.status === 'cancelled' &&
    d.paymentStatus === 'paid' &&
    d.stockState === 'committed' &&
    d.refundStatus == null &&
    d.refundRequired !== true;
  return {

    id: String(d._id), orderNumber: d.orderNumber, userId: String(d.userId), idempotencyKey: d.idempotencyKey,

    items: (d.items ?? []).map((i: Lean): OrderItem => ({

      productId: String(i.productId), name: i.name, sku: i.sku, image: i.image ? { url: i.image.url, alt: i.image.alt ?? '' } : null,

      quantity: i.quantity, unitPricePaise: i.unitPricePaise, lineTotalPaise: i.lineTotalPaise,

    })),

    ...(d.coupon && { coupon: d.coupon }), subtotalPaise: d.subtotalPaise, shippingPaise: d.shippingPaise, totalPaise: d.totalPaise,

    ...(d.gift && { gift: {
      recipient: d.gift.recipient, sender: d.gift.sender ?? '', message: d.gift.message ?? '',
      wrap: d.gift.wrap, surprise: d.gift.surprise, hidePrices: d.gift.hidePrices,
    } }),
    shipment: d.shipment ?? null,
    customer: { name: d.customer?.name ?? '', phone: d.customer?.phone ?? '', email: d.customer?.email ?? '' },

    address: { line1: d.address?.line1 ?? '', line2: d.address?.line2 ?? '', city: d.address?.city ?? '', state: d.address?.state ?? '', pincode: d.address?.pincode ?? '' } satisfies Address,

    status: d.status, paymentStatus: d.paymentStatus, stockState: d.stockState, reservationExpiresAt: d.reservationExpiresAt,

    razorpayOrderId: d.razorpayOrderId ?? null, razorpayPaymentId: d.razorpayPaymentId ?? null, paymentInitAt: d.paymentInitAt ?? null, paymentInitAmbiguous: !!d.paymentInitAmbiguous,

    paidAt: d.paidAt ?? null, refundRequired: d.refundRequired === true || legacyRefundRequired,

    restockStatus: d.restockStatus ?? (d.status === 'cancelled' && d.paymentStatus === 'paid' && d.stockState === 'committed' ? 'pending_approval' : 'not_required'),

    refundStatus: d.refundStatus ?? ((d.refundRequired === true || legacyRefundRequired) ? 'pending' : 'not_required'),

    restockApprovedAt: d.restockApprovedAt ?? null, restockApprovedBy: d.restockApprovedBy ? String(d.restockApprovedBy) : null, restockNote: d.restockNote ?? '',

    refundRecordedAt: d.refundRecordedAt ?? null, refundRecordedBy: d.refundRecordedBy ? String(d.refundRecordedBy) : null, refundReference: d.refundReference ?? null, refundNote: d.refundNote ?? '',

    history: (d.history ?? []).map((h: Lean): HistoryEntry => ({ status: h.status, at: h.at, by: h.by, note: h.note ?? '' })),

    createdAt: d.createdAt, updatedAt: d.updatedAt,

  };

}

const toCart = (d: Lean): CartRecord => ({ userId: String(d.userId), items: (d.items ?? []).map((i: Lean) => ({ productId: String(i.productId), quantity: i.quantity })), version: d.version ?? 0 });

const toIssue = (d: Lean): PaymentIssueRecord => ({

  id: String(d._id), kind: d.kind, status: d.status, source: d.source, orderId: d.orderId ? String(d.orderId) : null, orderNumber: d.orderNumber ?? null,

  razorpayOrderId: d.razorpayOrderId ?? null, razorpayPaymentId: d.razorpayPaymentId ?? null, expectedAmountPaise: d.expectedAmountPaise ?? null,

  actualAmountPaise: d.actualAmountPaise ?? null, currency: d.currency ?? null, detail: d.detail ?? '', occurrences: d.occurrences ?? 1,

  createdAt: d.createdAt, lastSeenAt: d.lastSeenAt, resolvedAt: d.resolvedAt ?? null, resolvedNote: d.resolvedNote ?? '',

});

const entry = (status: OrderStatus, at: Date, by: HistoryEntry['by'], note: string): HistoryEntry => ({ status, at, by, note });

export const mongoShopRepo: ShopRepo = {
  coupons,

  // ------------------------------------------------------------------ cart

  async getCart(userId) {

    const doc = await Cart.findOne({ userId: oid(userId) }).lean();

    return doc ? toCart(doc as Lean) : null;

  },

  async setCartLine(userId, productId, quantity) {
    const user = oid(userId), product = oid(productId);

    if (quantity <= 0) {
      await Cart.updateOne(
        { userId: user },
        {
          $pull: { items: { productId: product } },
          $inc: { version: 1 },
        }
      );
      return;
    }

    const set = () => Cart.updateOne(
      { userId: user, 'items.productId': product },
      {
        $set: { 'items.$.quantity': quantity },
        $inc: { version: 1 },
      }
    );

    // A competing request may create the cart with a
    // different product. Retry the entire operation.
    for (let attempt = 0; attempt < 8; attempt++) {
      if ((await set()).matchedCount === 1) return;

      try {
        const result = await Cart.updateOne(
          {
            userId: user,
            'items.productId': { $ne: product },
          },
          {
            $push: { items: { productId: product, quantity } },
            $inc: { version: 1 },
          },
          { upsert: true }
        );

        if (
          result.matchedCount === 1 ||
          result.upsertedCount === 1
        ) return;
      } catch (err) {
        if ((err as { code?: number })?.code !== 11000) {
          throw err;
        }
      }
    }

    throw new Error('Cart update contention: retry required');
  },

  async compareAndSetCart(userId, expectedVersion, items) {
    if (
      items.length > MAX_CART_LINES ||
      new Set(items.map(i => i.productId)).size !== items.length ||
      items.some(i =>
        !Number.isInteger(i.quantity) ||
        i.quantity < 1 ||
        i.quantity > MAX_LINE_QTY
      )
    ) {
      throw new Error('Invalid cart replacement');
    }

    const user = oid(userId);
    const lines = items.map(i => ({
      productId: oid(i.productId),
      quantity: i.quantity,
    }));

    if (expectedVersion === null) {
      try {
        await Cart.create({
          userId: user,
          items: lines,
          version: 1,
        });
        return true;
      } catch (err) {
        if ((err as { code?: number })?.code === 11000) {
          return false;
        }
        throw err;
      }
    }

    const result = await Cart.updateOne(
      {
        userId: user,
        ...(expectedVersion === 0
          ? { $or: [
              { version: 0 },
              { version: { $exists: false } },
            ] }
          : { version: expectedVersion }),
      },
      {
        $set: { items: lines },
        $inc: { version: 1 },
      },
      { runValidators: true }
    );

    return result.matchedCount === 1;
  },

  async findProducts(ids) {

    if (!ids.length) return [];

    // Resolve category visibility in the same round trip as the live prices.
    // Keep hidden/missing categories in the result so their lines remain unavailable.
    const docs = await Product.aggregate<Lean>([
      { $match: { _id: { $in: ids.map(oid) } } },
      { $lookup: { from: Category.collection.name, localField: 'categoryId', foreignField: '_id', as: 'categories' } },
      { $project: {
        name: 1, slug: 1, sku: 1, pricePaise: 1, stock: 1, status: 1, variants: 1,
        images: { $slice: [{ $ifNull: ['$images', []] }, 1] },
        visibleCategory: { $in: [true, '$categories.visible'] },
      } },
    ]);

    return docs.map((p): SaleProduct => ({

      id: String(p._id), name: p.name, slug: p.slug, sku: p.sku, pricePaise: p.pricePaise, stock: p.stock ?? 0,

      purchasable: p.status === 'published' && p.visibleCategory === true && (p.variants === undefined || (Array.isArray(p.variants) && p.variants.length === 0)),

      image: p.images?.[0] ? { url: p.images[0].url, alt: p.images[0].alt ?? '' } : null,

    }));

  },

  // ------------------------------------------------------------------ checkout

  async reserveAndCreateOrder(d: OrderDraft): Promise<ReserveResult> {

    const user = oid(d.userId);

    try {

      return await inTransaction<ReserveResult>(async (session) => {

        const dup = (await Order.findOne({ userId: user, idempotencyKey: d.idempotencyKey }).session(session).lean()) as Lean | null;

        if (dup) return { kind: 'existing', order: toOrder(dup) };

        const cart = (await Cart.findOne({ userId: user }).session(session).lean()) as Lean | null;

        if (!cart || (cart.version ?? 0) !== d.cartVersion) throw new Rollback<ReserveResult>({ kind: 'cart_changed' });

        if (d.coupon && !(await reserveCoupon(d, session))) throw new Rollback<ReserveResult>({ kind: 'coupon_changed' });

        // Successful reservations also update the same
        // customer cart inside this transaction.
        const held = await Order.countDocuments({
          userId: user,
          stockState: 'reserved',
          paymentStatus: { $ne: 'paid' },
        }).session(session);

        if (held >= MAX_UNPAID_RESERVATIONS) {
          throw new Rollback<ReserveResult>({
            kind: 'reservation_limit',
          });
        }

        // Everything must still be purchasable at the priced amount (published, visible category, same price)...

        const live = (await Product.find({ _id: { $in: d.items.map((i) => oid(i.productId)) } }).session(session).lean()) as Lean[];

        const byId = new Map(live.map((p) => [String(p._id), p]));

        const visible = new Set(((await Category.find({ _id: { $in: live.map((p) => p.categoryId) }, visible: true }).session(session).select({ _id: 1 }).lean()) as Lean[]).map((c) => String(c._id)));

        for (const it of d.items) {

          const p = byId.get(it.productId);

          if (!p || p.status !== 'published' || !visible.has(String(p.categoryId)) || p.pricePaise !== it.unitPricePaise || (p.variants !== undefined && (!Array.isArray(p.variants) || p.variants.length !== 0))) throw new Rollback<ReserveResult>({ kind: 'unavailable', productId: it.productId });

        }

        // ...and the deduction itself is guarded by `stock >= quantity`, so concurrent buyers can never push stock below zero.

        for (const it of d.items) {

          const r = await Product.updateOne({ _id: oid(it.productId), stock: { $gte: it.quantity }, status: "published", pricePaise: it.unitPricePaise, $or: [{ variants: { $exists: false } }, { variants: { $size: 0 } }] }, { $inc: { stock: -it.quantity }, $push: { stockLog: { $each: [{ at: new Date(), reason: 'Checkout reservation', delta: -it.quantity }], $slice: -20 } } }, { session });

          if (r.modifiedCount !== 1) throw new Rollback<ReserveResult>({ kind: 'insufficient', productId: it.productId }); // rolls back earlier deductions too

        }

        // The cart is consumed by exactly one checkout: the version we priced from must still be the current one.

        const consumed = await Cart.updateOne({ userId: user, version: d.cartVersion }, { $set: { items: [] }, $inc: { version: 1 } }, { session });

        if (consumed.modifiedCount !== 1) throw new Rollback<ReserveResult>({ kind: 'cart_changed' });

        const [created] = await Order.create([{

          orderNumber: d.orderNumber, userId: user, idempotencyKey: d.idempotencyKey,

          items: d.items.map((i) => ({ ...i, productId: oid(i.productId) })),

          ...(d.coupon && { coupon: d.coupon }), subtotalPaise: d.subtotalPaise, shippingPaise: d.shippingPaise, totalPaise: d.totalPaise,

          ...(d.gift && { gift: d.gift }),
          customer: d.customer, address: d.address, status: 'pending_payment', paymentStatus: 'pending', stockState: 'reserved',

          reservationExpiresAt: d.reservationExpiresAt, paymentInitAt: d.now, paymentInitAmbiguous: false, refundRequired: false,

          history: [entry('pending_payment', d.now, 'customer', 'Order placed')],

        }], { session });

        return { kind: 'created', order: toOrder(created.toObject() as Lean) };

      });

    } catch (err) {

      const dup = isDuplicateKey(err);

      if (dup?.index === 'orderNumber') return { kind: 'number_taken' };

      if (dup?.index === 'idempotencyKey') {

        const existing = await mongoShopRepo.findOrderByIdempotency(d.userId, d.idempotencyKey);

        if (existing) return { kind: 'existing', order: existing };

      }

      throw err;

    }

  },

  async findOrderByIdempotency(userId, key) {

    const doc = await Order.findOne({ userId: oid(userId), idempotencyKey: key }).lean();

    return doc ? toOrder(doc as Lean) : null;

  },

  async attachRazorpayOrder(orderId, razorpayOrderId) {

    const r = await Order.updateOne({ _id: oid(orderId), status: 'pending_payment', razorpayOrderId: null }, { $set: { razorpayOrderId, paymentInitAmbiguous: false } });

    return r.modifiedCount === 1;

  },

  async findOrderByOrderNumber(orderNumber) {

    const doc = await Order.findOne({ orderNumber }).lean();

    return doc ? toOrder(doc as Lean) : null;

  },

  async markPaymentInitAmbiguous(orderId) {

    const r = await Order.updateOne({ _id: oid(orderId), status: 'pending_payment', razorpayOrderId: null }, { $set: { paymentInitAmbiguous: true } });

    return r.modifiedCount === 1;

  },

  async claimPaymentStart({ orderId, now, staleMs }) {

    const r = await Order.updateOne(

      {
        _id: oid(orderId),
        status: 'pending_payment',
        stockState: 'reserved',
        paymentStatus: { $ne: 'paid' },
        reservationExpiresAt: { $gt: now },
        razorpayOrderId: null,
        $or: [
          { paymentInitAt: null },
          { paymentInitAt: { $lte: new Date(now.getTime() - staleMs) } },
        ],
      },

      { $set: { paymentInitAt: now } },

    );

    return r.modifiedCount === 1;

  },

  // ------------------------------------------------------------------ reads

  async findOrder(id) {

    const doc = await Order.findById(oid(id)).lean();

    return doc ? toOrder(doc as Lean) : null;

  },

  async findOrderForUser(id, userId) {

    const doc = await Order.findOne({ _id: oid(id), userId: oid(userId) }).lean();

    return doc ? toOrder(doc as Lean) : null;

  },

  async findOrderByRazorpayOrderId(razorpayOrderId) {

    const doc = await Order.findOne({ razorpayOrderId }).lean();

    return doc ? toOrder(doc as Lean) : null;

  },

  async listOrders(q: OrderQuery) {

    const match: Record<string, unknown> = {};

    if (q.userId) match.userId = oid(q.userId);

    if (q.status) match.status = q.status;

    if (q.paymentStatus) match.paymentStatus = q.paymentStatus;

    if (q.restockStatus === 'pending_approval') {
      // Mirror toOrder for older cancellations. Keep the refund filter's $or independent.
      match.$and = [{ $or: [
        { restockStatus: 'pending_approval' },
        { restockStatus: null, status: 'cancelled', paymentStatus: 'paid', stockState: 'committed' },
      ] }];
    } else if (q.restockStatus === 'restocked') {
      match.restockStatus = 'restocked';
    }

    if (q.refundRequired) {

      // Include paid cancellations created before F3, whose new workflow fields do not exist yet.

      match.$or = [

        { refundRequired: true },

        { status: 'cancelled', paymentStatus: 'paid', refundRequired: { $ne: true }, refundStatus: { $exists: false } },

      ];

    }

    if (q.orderNumber) match.orderNumber = q.orderNumber;
    else if (q.search) match.orderNumber = { $regex: '^' + escapeRegex(q.search) };

    const [docs, total] = await Promise.all([

      Order.find(match).sort({ createdAt: -1, _id: -1 }).skip(q.skip).limit(q.limit).lean(),

      Order.countDocuments(match),

    ]);

    return { items: (docs as Lean[]).map(toOrder), total };

  },

  // ------------------------------------------------------------------ payments

  async confirmPayment({ orderId, paymentId, razorpayOrderId, amountPaise, now }): Promise<ConfirmResult> {

    const id = oid(orderId);

    if (!razorpayOrderId || !Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
      return { kind: 'association_mismatch' };
    }

    const association = {
      razorpayOrderId,
      totalPaise: amountPaise,
    };

    // 1) The normal path: ONE conditional update. It only matches while the stock is still reserved and unpaid,

    //    so it can never race with the expiry release (which needs the very same state).

    const won = (await Order.findOneAndUpdate(

      { _id: id, ...association, status: 'pending_payment', stockState: 'reserved', paymentStatus: { $ne: 'paid' } },

      { $set: { status: 'confirmed', paymentStatus: 'paid', stockState: 'committed', razorpayPaymentId: paymentId, paidAt: now }, $push: { history: entry('confirmed', now, 'payment', 'Payment received') } },

      { returnDocument: 'after' },

    ).lean()) as Lean | null;

    if (won) return { kind: 'confirmed', order: toOrder(won) };

    const current = (await Order.findById(id).lean()) as Lean | null;

    if (!current) return { kind: 'not_found' };
    if (current.razorpayOrderId !== razorpayOrderId || current.totalPaise !== amountPaise) {
      return { kind: 'association_mismatch' };
    }

    if (current.paymentStatus === 'paid') return { kind: current.refundRequired && current.razorpayPaymentId === paymentId ? 'late_refund_required' : 'already_paid', order: toOrder(current) };

    // 2) The hold already expired (stock released) but the customer did pay: re-reserve the stock if it is still there.

    if (current.status === 'expired' && current.stockState === 'released') {

      const revived = await inTransaction<Lean | null>(async (session) => {

        if (current.coupon) {
          // Serialize a late revival with checkout, and never silently exceed a customer's limit.
          const cart = await Cart.updateOne({ userId: current.userId }, { $inc: { version: 1 } }, { session });
          if (!cart.matchedCount || !(await stillEligible(String(current.userId), current.coupon, session))) {
            throw new Rollback<Lean | null>(null);
          }
        }
        const claimed = (await Order.findOneAndUpdate(

          { _id: id, ...association, status: 'expired', stockState: 'released', paymentStatus: { $ne: 'paid' } },

          { $set: { status: 'confirmed', paymentStatus: 'paid', stockState: 'committed', razorpayPaymentId: paymentId, paidAt: now }, $push: { history: entry('confirmed', now, 'payment', 'Payment received after the hold expired; stock re-reserved') } },

          { returnDocument: 'after', session },

        ).lean()) as Lean | null;

        if (!claimed) return null;

        for (const it of claimed.items as Lean[]) {

          const r = await Product.updateOne({ _id: it.productId, stock: { $gte: it.quantity } }, { $inc: { stock: -it.quantity }, $push: { stockLog: { $each: [{ at: new Date(), reason: 'Payment reconciliation', delta: -it.quantity }], $slice: -20 } } }, { session });

          if (r.modifiedCount !== 1) throw new Rollback<Lean | null>(null); // not enough stock any more: undo the claim and the deductions

        }

        return claimed;

      });

      if (revived) return { kind: 'late_revived', order: toOrder(revived) };

    }

    // 3) Money arrived for an order that cannot be fulfilled: record it and flag it for a manual refund.

    const flagged = (await Order.findOneAndUpdate(

      { _id: id, ...association, paymentStatus: { $ne: 'paid' } },

      { $set: { paymentStatus: 'paid', razorpayPaymentId: paymentId, paidAt: now, refundRequired: true, refundStatus: 'pending' }, $push: { history: entry(current.status, now, 'payment', 'Payment received but the order cannot be fulfilled: refund required') } },

      { returnDocument: 'after' },

    ).lean()) as Lean | null;

    if (flagged) return { kind: 'late_refund_required', order: toOrder(flagged) };

    // Lost a race to another confirmation of the same order.

    const again = (await Order.findById(id).lean()) as Lean | null;

    if (!again) return { kind: 'not_found' };
    if (
      again.razorpayOrderId !== razorpayOrderId ||
      again.totalPaise !== amountPaise ||
      again.paymentStatus !== 'paid'
    ) {
      return { kind: 'association_mismatch' };
    }
    return { kind: again.refundRequired && again.razorpayPaymentId === paymentId ? 'late_refund_required' : 'already_paid', order: toOrder(again) };

  },

  async markPaymentFailed(orderId) {

    const r = await Order.updateOne({ _id: oid(orderId), status: 'pending_payment', stockState: 'reserved', paymentStatus: { $ne: 'paid' } }, { $set: { paymentStatus: 'failed' } });

    return r.modifiedCount === 1;

  },

  async claimPaymentEvent({ eventId, type, now, leaseMs }): Promise<EventClaim> {

    const token = randomUUID();

    const leaseUntil = new Date(now.getTime() + leaseMs);

    try {

      const r = await PaymentEvent.updateOne(

        { eventId },

        { $setOnInsert: { type, processed: false, receivedAt: now, leaseUntil, claimToken: token, attempts: 1, processedAt: null } },

        { upsert: true },

      );

      if (r.upsertedCount === 1) return { kind: 'claimed', token };

    } catch (err) {

      if ((err as { code?: number })?.code !== 11000) throw err; // a concurrent delivery inserted it first

    }

    // The event exists. Take it over ONLY if it is unprocessed and no live lease is held (never started, released, or its worker died).

    const taken = await PaymentEvent.updateOne(

      { eventId, processed: false, $or: [{ leaseUntil: null }, { leaseUntil: { $lte: now } }] },

      { $set: { leaseUntil, claimToken: token }, $inc: { attempts: 1 } },

    );

    if (taken.modifiedCount === 1) return { kind: 'claimed', token };

    const e = (await PaymentEvent.findOne({ eventId }).lean()) as Lean | null;

    return e?.processed ? { kind: 'processed' } : { kind: 'in_progress' };

  },

  async completePaymentEvent(eventId, token, now) {

    const r = await PaymentEvent.updateOne({ eventId, claimToken: token, processed: false }, { $set: { processed: true, processedAt: now, leaseUntil: null } });

    return r.modifiedCount === 1;

  },

  async releasePaymentEvent(eventId, token) {

    await PaymentEvent.updateOne({ eventId, claimToken: token, processed: false }, { $set: { leaseUntil: null } });

  },

  // ------------------------------------------------------------------ issues

  async recordPaymentIssue(i) {

    const filter = { dedupeKey: i.dedupeKey };

    // A recurrence REOPENS a resolved issue (status open, resolution cleared) and still counts the occurrence: a problem that

    // comes back must reappear on the owner's list.

    const bump = { $set: { lastSeenAt: i.now, status: 'open', resolvedAt: null, resolvedNote: '' }, $inc: { occurrences: 1 } };

    try {

      await PaymentIssue.updateOne(filter, {

        ...bump,

        $setOnInsert: {

          kind: i.kind, source: i.source, orderId: i.orderId ? oid(i.orderId) : null, orderNumber: i.orderNumber, razorpayOrderId: i.razorpayOrderId,

          razorpayPaymentId: i.razorpayPaymentId, expectedAmountPaise: i.expectedAmountPaise, actualAmountPaise: i.actualAmountPaise, currency: i.currency,

          detail: i.detail.slice(0, 300),

        },

      }, { upsert: true });

    } catch (err) {

      if ((err as { code?: number })?.code !== 11000) throw err;

      await PaymentIssue.updateOne(filter, bump); // a concurrent writer inserted the same issue first: just count this occurrence

    }

  },

  async listPaymentIssues(q) {

    const match = q.status ? { status: q.status } : {};

    const [docs, total] = await Promise.all([

      PaymentIssue.find(match).sort({ lastSeenAt: -1, _id: -1 }).skip(q.skip).limit(q.limit).lean(),

      PaymentIssue.countDocuments(match),

    ]);

    return { items: (docs as Lean[]).map(toIssue), total };

  },

  async resolvePaymentIssue({ id, note, now }) {

    await PaymentIssue.updateOne({ _id: oid(id), status: 'open' }, { $set: { status: 'resolved', resolvedAt: now, resolvedNote: note } });

    const doc = (await PaymentIssue.findById(oid(id)).lean()) as Lean | null;

    return doc ? toIssue(doc) : null;

  },

  // ------------------------------------------------------------------ expiry

  async findExpiredOrderIds(now, limit) {

    const docs = (await Order.find({ status: 'pending_payment', stockState: 'reserved', paymentStatus: { $ne: 'paid' }, reservationExpiresAt: { $lte: now } })

      .sort({ reservationExpiresAt: 1 }).limit(limit).select({ _id: 1 }).lean()) as Lean[];

    return docs.map((d) => String(d._id));

  },

  async releaseReservation({ orderId, reason, now, allowAmbiguous, expectedPaymentInitAt, expirySnapshot }): Promise<ReleaseResult> {

    const id = oid(orderId);

    return inTransaction<ReleaseResult>(async (session) => {

      const target: OrderStatus = reason === 'expired' ? 'expired' : 'cancelled';

      const note = reason === 'expired' ? 'Reservation expired; stock released' : 'Payment could not be started; stock released';

      // The claim and the stock return are ONE transaction: the order can only be flipped to "released" together with

      // returning its units, and only while it is unpaid and still `reserved` - so it can run twice or concurrently, and a

      // paid order is never touched.

      const claimed = (await Order.findOneAndUpdate(

        {

          _id: id, status: 'pending_payment', stockState: 'reserved', paymentStatus: { $ne: 'paid' },

          ...(reason === 'expired' ? { reservationExpiresAt: { $lte: now } } : {}),

          // Razorpay may hold an order we never saw (creation timed out): do not release until that was reconciled.

          ...(reason === 'expired'
            ? expirySnapshot &&
              expirySnapshot.id === orderId &&
              expirySnapshot.razorpayOrderId &&
              !expirySnapshot.paymentInitAmbiguous &&
              expirySnapshot.paymentStatus !== 'paid'
              ? {
                  razorpayOrderId: expirySnapshot.razorpayOrderId,
                  paymentInitAt: expirySnapshot.paymentInitAt,
                  paymentInitAmbiguous: { $ne: true },
                  $and: [
                    { paymentStatus: expirySnapshot.paymentStatus },
                  ],
                }
              : {
                  razorpayOrderId: null,
                  paymentInitAt: null,
                  paymentInitAmbiguous: { $ne: true },
                }
            : {
                razorpayOrderId: null,
                paymentInitAmbiguous: { $ne: true },
                paymentInitAt: expectedPaymentInitAt ?? null,
              }),

        },

        { $set: { status: target, stockState: 'released' }, $push: { history: entry(target, now, 'system', note) } },

        { returnDocument: 'after', session },

      ).lean()) as Lean | null;

      if (!claimed) {

        const o = (await Order.findById(id).session(session).lean()) as Lean | null;

        if (!o) return 'not_found';

        const pending = o.status === 'pending_payment' && o.stockState === 'reserved' && o.paymentStatus !== 'paid';

        if (pending && reason === 'expired' && o.reservationExpiresAt > now) return 'not_due';

        if (
          pending &&
          (
            o.razorpayOrderId != null ||
            o.paymentInitAmbiguous === true ||
            (reason === 'expired' && o.paymentInitAt != null)
          )
        ) return 'ambiguous';

        return 'not_pending';

      }

      // EVERY product update is checked. If one product is missing (or cannot be updated) the whole transaction aborts: the order

      // stays reserved, no unit is returned, and the next run can try again. (Returning only some units would be unrecoverable.)

      for (const it of claimed.items as Lean[]) {

        const r = await Product.updateOne({ _id: it.productId, stock: { $lte: MAX_STOCK - it.quantity } }, { $inc: { stock: it.quantity }, $push: { stockLog: { $each: [{ at: new Date(), reason: 'Reservation released', delta: it.quantity }], $slice: -20 } } }, { session });

        if (r.matchedCount !== 1 || r.modifiedCount !== 1) throw new StockRestoreError(orderId, String(it.productId));

      }

      if (reason === 'payment_init_failed') {
        let cart = await Cart.findOne({
          userId: claimed.userId,
        }).session(session);

        if (!cart) {
          cart = new Cart({
            userId: claimed.userId,
            items: [],
            version: Date.now(),
          });
        }

        let omitted = 0;

        for (const item of claimed.items as Lean[]) {
          const existing = cart.items.find(
            (line) => String(line.productId) === String(item.productId),
          );

          if (existing) {
            const restored = Math.min(
              item.quantity,
              Math.max(0, MAX_LINE_QTY - existing.quantity),
            );

            existing.quantity += restored;
            omitted += item.quantity - restored;
          } else if (cart.items.length < MAX_CART_LINES) {
            const restored = Math.min(item.quantity, MAX_LINE_QTY);

            cart.items.push({
              productId: oid(String(item.productId)),
              quantity: restored,
            });

            omitted += item.quantity - restored;
          } else {
            omitted += item.quantity;
          }
        }

        cart.version += 1;
        await cart.save({ session });

        await Order.updateOne(
          { _id: id },
          {
            $push: {
              history: entry(
                target,
                now,
                'system',
                omitted > 0
                  ? `Cart partially restored; ${omitted} units exceeded cart limits. Review original order.`
                  : 'Original checkout items restored to cart',
              ),
            },
          },
          { session },
        );
      }

      return 'released';

    });

  },

  // ------------------------------------------------------------------ owner

  async transitionOrder({ orderId, from, to, shipment, note, now }) {

    // Paid cancellations create two independent owner tasks. No stock or money moves here.

    const set = to === 'cancelled'

      ? { status: to, refundRequired: true, refundStatus: 'pending' as const, restockStatus: 'pending_approval' as const }

      : { status: to, ...(to === 'shipped' && shipment ? { shipment } : {}) };

    const doc = (await Order.findOneAndUpdate(

      { _id: oid(orderId), status: { $in: from }, ...(to === 'cancelled' ? { paymentStatus: 'paid' } : {}) },

      { $set: set, $push: { history: entry(to, now, 'owner', note) } },

      { returnDocument: 'after' },

    ).lean()) as Lean | null;

    return doc ? toOrder(doc) : null;

  },

  async approveOrderRestock({ orderId, ownerId, note, now }) {

    return inTransaction<OrderRecord | null>(async (session) => {

      const claimed = (await Order.findOneAndUpdate(

        { _id: oid(orderId), status: 'cancelled', paymentStatus: 'paid', stockState: 'committed', $or: [{ restockStatus: 'pending_approval' }, { restockStatus: { $exists: false } }] },

        { $set: { stockState: 'released', restockStatus: 'restocked', restockApprovedAt: now, restockApprovedBy: oid(ownerId), restockNote: note } },

        { returnDocument: 'after', session },

      ).lean()) as Lean | null;

      if (!claimed) return null;

      for (const it of claimed.items as Lean[]) {

        const r = await Product.updateOne({ _id: it.productId, stock: { $lte: MAX_STOCK - it.quantity } }, { $inc: { stock: it.quantity }, $push: { stockLog: { $each: [{ at: new Date(), reason: 'Restock approved', delta: it.quantity }], $slice: -20 } } }, { session });

        if (r.matchedCount !== 1 || r.modifiedCount !== 1) throw new StockRestoreError(orderId, String(it.productId));

      }

      // Older paid cancellations have no refund fields at all. They only looked "refund pending" while the stock was still committed,

      // so materialise that pending refund now. A refund that already exists (pending OR refunded) is never touched.

      await Order.updateOne(

        { _id: oid(orderId), status: 'cancelled', paymentStatus: 'paid', $or: [{ refundStatus: { $exists: false } }, { refundStatus: null }] },

        { $set: { refundRequired: true, refundStatus: 'pending' } },

        { session },

      );

      const settled = (await Order.findById(oid(orderId)).session(session).lean()) as Lean | null;

      return toOrder(settled ?? claimed);

    });

  },

  async recordOrderRefund({ orderId, ownerId, reference, note, now, expectedPaymentId, expectedAmountPaise }) {

    const doc = (await Order.findOneAndUpdate(

      { _id: oid(orderId), paymentStatus: 'paid', razorpayPaymentId: expectedPaymentId, totalPaise: expectedAmountPaise, $or: [

        { refundRequired: true, refundStatus: 'pending' },

        { refundRequired: true, refundStatus: { $exists: false } },

        { status: 'cancelled', refundRequired: { $ne: true }, refundStatus: { $exists: false } },

      ] },

      { $set: { refundRequired: false, refundStatus: 'refunded', refundRecordedAt: now, refundRecordedBy: oid(ownerId), refundReference: reference, refundNote: note } },

      { returnDocument: 'after' },

    ).lean()) as Lean | null;

    return doc ? toOrder(doc) : null;

  },

};
