import { MAX_UNPAID_RESERVATIONS } from '../../../src/lib/shop/constants';
/**
 * Test-only shop fixtures: an in-memory ShopRepo that implements the SAME atomic contract the MongoDB repo does
 * (each method body is one synchronous step after an optional interleaving point), a fake Razorpay HTTP API, and a
 * world with a clock, an owner and two customers. Everything here is fake: no network, no real payment.
 */
import { createHash } from 'node:crypto';
import { handleLogin } from '../../../src/lib/auth/handlers';
import { csrfTokenFor, hashSessionToken } from '../../../src/lib/auth/tokens';
import type { RazorpayConfig } from '../../../src/lib/shop/env';
import type {
  CartRecord, ConfirmResult, EventClaim, OrderQuery, OrderRecord, PaymentIssueRecord, ReleaseResult, ReserveResult, SaleProduct, ShopDeps, ShopRepo,
} from '../../../src/lib/shop/types';
import { StockRestoreError } from '../../../src/lib/shop/errors';
import { MAX_LINE_QTY, MAX_CART_LINES, type OrderStatus } from '../../../src/lib/shop/constants';
import { cookieFrom, fastHasher, makeDeps, ORIGIN, PASSWORD, SECRET, tokenFrom } from './auth-fixtures';

export const RZP: RazorpayConfig = { keyId: 'rzp_test_FixtureKey01', keySecret: 'fixture-razorpay-key-secret-0123', webhookSecret: 'fixture-razorpay-webhook-secret-01', mode: 'test' };
export const CRON_SECRET = 'fixture-cron-secret-0123456789-abcdefghij';
export const T0 = Date.UTC(2026, 5, 1, 10, 0, 0);

const tick = () => new Promise<void>((r) => setImmediate(r));
const hex24 = (n: number) => n.toString(16).padStart(24, '0');

export type Hooks = { afterFind?: () => void | Promise<void> };

export function memoryShopRepo(opts: { jitter?: boolean } = {}) {
  const products = new Map<string, SaleProduct>();
  const carts = new Map<string, CartRecord>();
  const orders = new Map<string, OrderRecord>();
  const events = new Map<string, { type: string; processed: boolean; leaseUntil: number | null; token: string | null; attempts: number }>();
  const issues = new Map<string, PaymentIssueRecord & { key: string }>();
  let tokenSeq = 0;
  const calls = { release: 0, restoredUnits: 0, confirm: 0, reserve: 0 };
  let seq = 0;
  const hooks: Hooks = {};
  const jitter = async () => { if (opts.jitter) { await tick(); if (Math.random() < 0.5) await tick(); } };
  const clone = <T>(o: T): T => structuredClone(o);

  const addProduct = (over: Partial<SaleProduct> = {}): SaleProduct => {
    seq += 1;
    const p: SaleProduct = { id: hex24(0xa000 + seq), name: `Fixture Gift ${seq}`, slug: `fixture-gift-${seq}`, sku: `FIX-${seq}`, pricePaise: 49900, stock: 5, purchasable: true, image: { url: 'https://res.cloudinary.com/demo/image/upload/unbox-love/products/x.jpg', alt: 'x' }, ...over };
    products.set(p.id, p);
    return p;
  };

  const repo: ShopRepo = {
    async getCart(userId) { const c = carts.get(userId); return c ? clone(c) : null; },
    async setCartLine(userId, productId, quantity) {
      await jitter();
      const c = carts.get(userId) ?? { userId, items: [], version: 0 };
      c.items = c.items.filter((i) => i.productId !== productId);
      if (quantity > 0) c.items.push({ productId, quantity });
      c.version += 1;
      carts.set(userId, c);
    },
    async compareAndSetCart(userId, expectedVersion, items) {
      await jitter();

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

      const current = carts.get(userId);

      if ((current?.version ?? null) !== expectedVersion) {
        return false;
      }

      carts.set(userId, {
        userId,
        items: clone(items),
        version: (current?.version ?? 0) + 1,
      });

      return true;
    },
    async findProducts(ids) { return ids.map((id) => products.get(id)).filter((p): p is SaleProduct => !!p).map(clone); },

    async reserveAndCreateOrder(d): Promise<ReserveResult> {
      calls.reserve += 1;
      await jitter();
      // ---- from here to the end of this method there is no `await`: one atomic step, like a transaction
      const dup = [...orders.values()].find((o) => o.userId === d.userId && o.idempotencyKey === d.idempotencyKey);
      if (dup) return { kind: 'existing', order: clone(dup) };
      if ([...orders.values()].some((o) => o.orderNumber === d.orderNumber)) return { kind: 'number_taken' };
      const cart = carts.get(d.userId);
      if (!cart || cart.version !== d.cartVersion) return { kind: 'cart_changed' };

      const held = [...orders.values()].filter(
        (o) =>
          o.userId === d.userId &&
          o.stockState === 'reserved' &&
          o.paymentStatus !== 'paid'
      ).length;

      if (held >= MAX_UNPAID_RESERVATIONS) {
        return { kind: 'reservation_limit' };
      }
      for (const it of d.items) {
        const p = products.get(it.productId);
        if (!p || !p.purchasable || p.pricePaise !== it.unitPricePaise) return { kind: 'unavailable', productId: it.productId };
        if (p.stock < it.quantity) return { kind: 'insufficient', productId: it.productId };
      }
      for (const it of d.items) products.get(it.productId)!.stock -= it.quantity;
      carts.set(d.userId, { userId: d.userId, items: [], version: cart.version + 1 });
      seq += 1;
      const o: OrderRecord = {
        id: hex24(0xb000 + seq), orderNumber: d.orderNumber, userId: d.userId, idempotencyKey: d.idempotencyKey, items: clone(d.items),
        ...(d.gift && { gift: clone(d.gift) }),
        ...(d.coupon && { coupon: d.coupon }), subtotalPaise: d.subtotalPaise, shippingPaise: d.shippingPaise, totalPaise: d.totalPaise, customer: { ...d.customer }, address: { ...d.address },
        status: 'pending_payment', paymentStatus: 'pending', stockState: 'reserved', reservationExpiresAt: d.reservationExpiresAt,
        razorpayOrderId: null, razorpayPaymentId: null, paymentInitAt: d.now, paymentInitAmbiguous: false, paidAt: null, refundRequired: false, restockStatus: 'not_required', refundStatus: 'not_required',
        restockApprovedAt: null, restockApprovedBy: null, restockNote: '', refundRecordedAt: null, refundRecordedBy: null, refundReference: null, refundNote: '',
        history: [{ status: 'pending_payment', at: d.now, by: 'customer', note: 'Order placed' }], createdAt: d.now, updatedAt: d.now,
      };
      orders.set(o.id, o);
      return { kind: 'created', order: clone(o) };
    },
    async findOrderByIdempotency(userId, key) { const o = [...orders.values()].find((x) => x.userId === userId && x.idempotencyKey === key); return o ? clone(o) : null; },
    async attachRazorpayOrder(orderId, rid) {
      await jitter();
      const o = orders.get(orderId);
      if (!o || o.status !== 'pending_payment' || o.razorpayOrderId) return false;
      o.razorpayOrderId = rid; o.paymentInitAmbiguous = false;
      return true;
    },
    async findOrderByOrderNumber(n) { const o = [...orders.values()].find((x) => x.orderNumber === n); return o ? clone(o) : null; },
    async markPaymentInitAmbiguous(orderId) {
      await jitter();
      const o = orders.get(orderId);
      if (!o || o.status !== 'pending_payment' || o.razorpayOrderId) return false;
      o.paymentInitAmbiguous = true;
      return true;
    },

    async claimPaymentStart({ orderId, now, staleMs }) {
      await jitter();
      const o = orders.get(orderId);
      if (!o || o.status !== 'pending_payment' || o.razorpayOrderId) return false;
      if (
        o.stockState !== 'reserved' ||
        o.paymentStatus === 'paid' ||
        o.reservationExpiresAt.getTime() <= now.getTime()
      ) return false;

      if (o.paymentInitAt && now.getTime() - o.paymentInitAt.getTime() < staleMs) return false;
      o.paymentInitAt = now;
      return true;
    },

    async findOrder(id) { const o = orders.get(id); return o ? clone(o) : null; },
    async findOrderForUser(id, userId) { const o = orders.get(id); return o && o.userId === userId ? clone(o) : null; },
    async findOrderByRazorpayOrderId(rid) { const o = [...orders.values()].find((x) => x.razorpayOrderId === rid); return o ? clone(o) : null; },
    async listOrders(q: OrderQuery) {
      let all = [...orders.values()].filter((o) => (!q.userId || o.userId === q.userId) && (!q.status || o.status === q.status) && (!q.paymentStatus || o.paymentStatus === q.paymentStatus)
        && (!q.orderNumber || o.orderNumber === q.orderNumber)
        && (!q.restockStatus || o.restockStatus === q.restockStatus)
        && (!q.refundRequired || o.refundRequired) && (!q.search || o.orderNumber.startsWith(q.search)));
      all = all.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || b.id.localeCompare(a.id));
      return { items: all.slice(q.skip, q.skip + q.limit).map(clone), total: all.length };
    },

    async confirmPayment({ orderId, paymentId, razorpayOrderId, amountPaise, now }): Promise<ConfirmResult> {
      calls.confirm += 1;
      await jitter();
      const o = orders.get(orderId);
      if (!o) return { kind: 'not_found' };
      if (
        !razorpayOrderId ||
        !Number.isSafeInteger(amountPaise) ||
        amountPaise <= 0 ||
        o.razorpayOrderId !== razorpayOrderId ||
        o.totalPaise !== amountPaise
      ) {
        return { kind: 'association_mismatch' };
      }
      if (o.status === 'pending_payment' && o.stockState === 'reserved' && o.paymentStatus !== 'paid') {
        o.status = 'confirmed'; o.paymentStatus = 'paid'; o.stockState = 'committed'; o.razorpayPaymentId = paymentId; o.paidAt = now; o.updatedAt = now;
        o.history.push({ status: 'confirmed', at: now, by: 'payment', note: 'Payment received' });
        return { kind: 'confirmed', order: clone(o) };
      }
      if (o.paymentStatus === 'paid') return { kind: o.refundRequired && o.razorpayPaymentId === paymentId ? 'late_refund_required' : 'already_paid', order: clone(o) };
      if (o.status === 'expired' && o.stockState === 'released') {
        const enough = o.items.every((it) => (products.get(it.productId)?.stock ?? -1) >= it.quantity);
        if (enough) {
          for (const it of o.items) products.get(it.productId)!.stock -= it.quantity;
          o.status = 'confirmed'; o.paymentStatus = 'paid'; o.stockState = 'committed'; o.razorpayPaymentId = paymentId; o.paidAt = now; o.updatedAt = now;
          o.history.push({ status: 'confirmed', at: now, by: 'payment', note: 'Payment received after the hold expired; stock re-reserved' });
          return { kind: 'late_revived', order: clone(o) };
        }
      }
      o.paymentStatus = 'paid'; o.razorpayPaymentId = paymentId; o.paidAt = now; o.refundRequired = true; o.refundStatus = 'pending'; o.updatedAt = now;
      o.history.push({ status: o.status, at: now, by: 'payment', note: 'Payment received but the order cannot be fulfilled: refund required' });
      return { kind: 'late_refund_required', order: clone(o) };
    },
    async markPaymentFailed(orderId, now) {
      await jitter();
      const o = orders.get(orderId);
      if (!o || o.status !== 'pending_payment' || o.stockState !== 'reserved' || o.paymentStatus === 'paid') return false;
      o.paymentStatus = 'failed'; o.updatedAt = now;
      return true;
    },
    async claimPaymentEvent({ eventId, type, now, leaseMs }): Promise<EventClaim> {
      await jitter();
      // ---- one atomic step (no await below), like the Mongo upsert + conditional takeover
      const e = events.get(eventId);
      const token = `tok-${(tokenSeq += 1)}`;
      if (!e) { events.set(eventId, { type, processed: false, leaseUntil: now.getTime() + leaseMs, token, attempts: 1 }); return { kind: 'claimed', token }; }
      if (e.processed) return { kind: 'processed' };
      if (e.leaseUntil !== null && e.leaseUntil > now.getTime()) return { kind: 'in_progress' };
      e.leaseUntil = now.getTime() + leaseMs; e.token = token; e.attempts += 1;
      return { kind: 'claimed', token };
    },
    async completePaymentEvent(eventId, token) {
      await jitter();
      const e = events.get(eventId);
      if (!e || e.token !== token || e.processed) return false;
      e.processed = true; e.leaseUntil = null;
      return true;
    },
    async releasePaymentEvent(eventId, token) { const e = events.get(eventId); if (e && e.token === token && !e.processed) e.leaseUntil = null; },

    async recordPaymentIssue(i) {
      await jitter();
      const cur = issues.get(i.dedupeKey);
      if (cur) { cur.occurrences += 1; cur.lastSeenAt = i.now; cur.status = 'open'; cur.resolvedAt = null; cur.resolvedNote = ''; return; } // a recurrence reopens
      seq += 1;
      issues.set(i.dedupeKey, {
        key: i.dedupeKey, id: hex24(0xc000 + seq), kind: i.kind, status: 'open', source: i.source, orderId: i.orderId, orderNumber: i.orderNumber, razorpayOrderId: i.razorpayOrderId,
        razorpayPaymentId: i.razorpayPaymentId, expectedAmountPaise: i.expectedAmountPaise, actualAmountPaise: i.actualAmountPaise, currency: i.currency, detail: i.detail,
        occurrences: 1, createdAt: i.now, lastSeenAt: i.now, resolvedAt: null, resolvedNote: '',
      });
    },
    async listPaymentIssues(q) {
      const all = [...issues.values()].filter((x) => !q.status || x.status === q.status).sort((a, b) => b.lastSeenAt.getTime() - a.lastSeenAt.getTime());
      return { items: all.slice(q.skip, q.skip + q.limit).map((x) => clone(x)), total: all.length };
    },
    async resolvePaymentIssue({ id, note, now }) {
      const x = [...issues.values()].find((i) => i.id === id);
      if (!x) return null;
      if (x.status === 'open') { x.status = 'resolved'; x.resolvedAt = now; x.resolvedNote = note; }
      return clone(x);
    },

    async findExpiredOrderIds(now, limit) {
      await jitter();
      return [...orders.values()].filter((o) => o.status === 'pending_payment' && o.stockState === 'reserved' && o.paymentStatus !== 'paid' && o.reservationExpiresAt.getTime() <= now.getTime())
        .sort((a, b) => a.reservationExpiresAt.getTime() - b.reservationExpiresAt.getTime()).slice(0, limit).map((o) => o.id);
    },
    async releaseReservation({ orderId, reason, now, allowAmbiguous, expectedPaymentInitAt, expirySnapshot }): Promise<ReleaseResult> {
      calls.release += 1;
      await jitter();
      const o = orders.get(orderId);
      if (!o) return 'not_found';
      if (!(o.status === 'pending_payment' && o.stockState === 'reserved' && o.paymentStatus !== 'paid')) return 'not_pending';
      if (reason === 'expired' && o.reservationExpiresAt.getTime() > now.getTime()) return 'not_due';
      const snapshotMatches =
        reason === 'expired' &&
        expirySnapshot &&
        expirySnapshot.id === orderId &&
        !!expirySnapshot.razorpayOrderId &&
        !expirySnapshot.paymentInitAmbiguous &&
        expirySnapshot.paymentStatus !== 'paid' &&
        o.razorpayOrderId === expirySnapshot.razorpayOrderId &&
        o.paymentStatus === expirySnapshot.paymentStatus &&
        !o.paymentInitAmbiguous &&
        (o.paymentInitAt?.getTime() ?? null) ===
          (expirySnapshot.paymentInitAt?.getTime() ?? null);

      if (!snapshotMatches && (
        o.razorpayOrderId ||
        o.paymentInitAmbiguous ||
        (reason === 'expired' && o.paymentInitAt) ||
        (reason === 'payment_init_failed' &&
          (o.paymentInitAt?.getTime() ?? null) !==
          (expectedPaymentInitAt?.getTime() ?? null))
      )) return 'ambiguous';
      // all-or-nothing, like the Mongo transaction: every product must exist BEFORE anything changes
      for (const it of o.items) if (!products.has(it.productId)) throw new StockRestoreError(orderId, it.productId);
      for (const it of o.items) { products.get(it.productId)!.stock += it.quantity; calls.restoredUnits += it.quantity; }
      o.status = reason === 'expired' ? 'expired' : 'cancelled'; o.stockState = 'released'; o.updatedAt = now;
      o.history.push({ status: o.status, at: now, by: 'system', note: reason === 'expired' ? 'Reservation expired; stock released' : 'Payment could not be started; stock released' });
      if (reason === 'payment_init_failed') {
        const cart = carts.get(o.userId) ?? {
          userId: o.userId, items: [], version: 0,
        };

        let omitted = 0;

        for (const item of o.items) {
          const existing = cart.items.find(
            line => line.productId === item.productId,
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
              productId: item.productId,
              quantity: restored,
            });
            omitted += item.quantity - restored;
          } else {
            omitted += item.quantity;
          }
        }

        cart.version += 1;
        carts.set(o.userId, cart);

        o.history.push({
          status: o.status,
          at: now,
          by: 'system',
          note: omitted > 0
            ? `Cart partially restored; ${omitted} units exceeded cart limits. Review original order.`
            : 'Original checkout items restored to cart',
        });
      }

      return 'released';
    },

    async transitionOrder({ orderId, from, to, shipment, note, now }) {
      await jitter();
      const o = orders.get(orderId);
      if (!o || !from.includes(o.status)) return null;
      if (to === 'shipped' && shipment) o.shipment = shipment;
      o.status = to as OrderStatus; o.updatedAt = now;
      if (to === 'cancelled' && o.paymentStatus === 'paid') { o.refundRequired = true; o.refundStatus = 'pending'; o.restockStatus = 'pending_approval'; }
      o.history.push({ status: to, at: now, by: 'owner', note });
      return clone(o);
    },
    async approveOrderRestock({ orderId, ownerId, note, now }) {
      await jitter();
      const o = orders.get(orderId);
      if (!o || o.status !== 'cancelled' || o.paymentStatus !== 'paid' || o.stockState !== 'committed' || o.restockStatus !== 'pending_approval') return null;
      for (const it of o.items) if (!products.has(it.productId)) throw new StockRestoreError(orderId, it.productId);
      for (const it of o.items) { products.get(it.productId)!.stock += it.quantity; calls.restoredUnits += it.quantity; }
      o.stockState = 'released'; o.restockStatus = 'restocked'; o.restockApprovedAt = now; o.restockApprovedBy = ownerId; o.restockNote = note; o.updatedAt = now;
      return clone(o);
    },
    async recordOrderRefund({ orderId, ownerId, reference, note, now, expectedPaymentId, expectedAmountPaise }) {
      await jitter();
      const o = orders.get(orderId);
      if (!o || o.paymentStatus !== 'paid' || !o.refundRequired || o.refundStatus !== 'pending' || !o.razorpayPaymentId || o.razorpayPaymentId !== expectedPaymentId || o.totalPaise !== expectedAmountPaise) return null;
      o.refundRequired = false; o.refundStatus = 'refunded'; o.refundRecordedAt = now; o.refundRecordedBy = ownerId; o.refundReference = reference; o.refundNote = note; o.updatedAt = now;
      return clone(o);
    },
  };
  return { repo, products, carts, orders, events, issues, calls, hooks, addProduct, stockOf: (id: string) => products.get(id)!.stock };
}

// ---------------------------------------------------------------- fake Razorpay REST API
type FakeMode = 'ok' | 'network' | 'rejected' | 'bad_amount' | 'timeout_after_create' | 'server_error' | 'server_error_after_create';
type FakePayment = { id: string; order_id: string | null; amount: number; currency: string; status: string; captured: boolean };
/**
 * Fake Razorpay REST API (no network). `mode` scripts how ORDER CREATION behaves and can be switched at any time (`setMode`):
 * `timeout_after_create` / `server_error_after_create` = Razorpay really created the order but the answer was lost.
 * `readFailure` makes every GET fail (network); payments are registered with `addPayment`.
 */
export function fakeRazorpay(initial: FakeMode = 'ok') {
  let mode: FakeMode = initial;
  const calls: { url: string; auth: string; body: { amount: number; currency: string; receipt: string } }[] = []; // order CREATIONS only
  const reads: string[] = [];
  const orders = new Map<string, { id: string; amount: number; currency: string; receipt: string }>();
  const payments = new Map<string, FakePayment>();
  const state = { readFailure: false as false | 'network' | 'server', readStatus: null as number | null, n: 0 };
  const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status });

  const fetchImpl = async (url: string, init?: RequestInit): Promise<Response> => {
    const method = (init?.method ?? 'GET').toUpperCase();
    if (method === 'GET') {
      reads.push(url);
      if (state.readFailure === 'network') throw new TypeError('network down');
      if (state.readFailure === 'server') return json(503, {});
      if (state.readStatus !== null) return json(state.readStatus, { error: { code: 'SCRIPTED' } }); // e.g. 401 / 403 / 400 on every GET
      const u = new URL(url);
      const path = u.pathname.replace(/^\/v1/, '');
      if (path === '/orders') {
        const receipt = u.searchParams.get('receipt');
        return json(200, { entity: 'collection', items: [...orders.values()].filter((o) => !receipt || o.receipt === receipt) });
      }
      const orderPayments = /^\/orders\/([^/]+)\/payments$/.exec(path);

      if (orderPayments) {
        const orderId = orderPayments[1];

        if (!orders.has(orderId)) {
          return json(404, {});
        }

        const items = [...payments.values()].filter(
          payment => payment.order_id === orderId,
        );

        return json(200, {
          entity: 'collection',
          count: items.length,
          items,
        });
      }

      const mo = /^\/orders\/([^/]+)$/.exec(path);
      if (mo) { const o = orders.get(mo[1]); return o ? json(200, o) : json(404, { error: { code: 'BAD_REQUEST_ERROR' } }); }
      const mp = /^\/payments\/([^/]+)$/.exec(path);
      if (mp) { const p = payments.get(mp[1]); return p ? json(200, p) : json(404, { error: { code: 'BAD_REQUEST_ERROR' } }); }
      return json(404, {});
    }
    const body = JSON.parse(String(init?.body)) as { amount: number; currency: string; receipt: string };
    calls.push({ url, auth: String((init?.headers as Record<string, string>)?.authorization ?? ''), body });
    if (mode === 'network') throw new TypeError('network down');
    if (mode === 'rejected') return json(400, { error: {} });
    if (mode === 'server_error') return json(500, {});
    state.n += 1;
    const id = `order_Fixture${String(state.n).padStart(6, '0')}`;
    orders.set(id, { id, amount: mode === 'bad_amount' ? body.amount + 1 : body.amount, currency: 'INR', receipt: body.receipt }); // Razorpay HAS created it
    if (mode === 'timeout_after_create') throw new TypeError('timeout');
    if (mode === 'server_error_after_create') return json(502, {});
    return json(200, orders.get(id));
  };
  return {
    fetchImpl, calls, reads, orders, payments, state,
    setMode: (m: FakeMode) => { mode = m; },
    addPayment: (p: { id: string; orderId: string | null; amount: number; currency?: string; status?: string }) => {
      const status = p.status ?? 'captured';
      payments.set(p.id, { id: p.id, order_id: p.orderId, amount: p.amount, currency: p.currency ?? 'INR', status, captured: status === 'captured' });
    },
  };
}

export type Who = 'owner' | 'a' | 'b' | 'anon' | 'forged';
type Opts = { who?: Who; method?: string; body?: unknown; rawBody?: string; csrf?: boolean | string; origin?: string | null; headers?: Record<string, string>; contentType?: string | null };

export async function shopWorld(o: { jitter?: boolean; razorpay?: RazorpayConfig | null; rzpMode?: Parameters<typeof fakeRazorpay>[0]; cronSecret?: string | null; shippingFeePaise?: number } = {}) {
  const a = makeDeps();
  const clock = { ms: T0 };
  const mem = memoryShopRepo({ jitter: o.jitter });
  const rzp = fakeRazorpay(o.rzpMode);
  let orderSeq = 0;
  const deps: ShopDeps = {
    auth: a.deps, repo: mem.repo, razorpay: o.razorpay === undefined ? RZP : o.razorpay, cronSecret: o.cronSecret === undefined ? CRON_SECRET : o.cronSecret,
    shippingFeePaise: o.shippingFeePaise ?? 0, fetchImpl: rzp.fetchImpl, now: () => new Date(clock.ms),
    newOrderNumber: () => `UL-TEST${String(++orderSeq).padStart(4, '0')}`,
  };
  const provider = async () => deps;

  const makeUser = async (role: 'owner' | 'customer', email: string) => {
    const passwordHash = await fastHasher.hash(PASSWORD);
    const r = role === 'owner' ? await a.deps.repo.createOwner({ name: 'Fixture owner', email, passwordHash }) : await a.deps.repo.createCustomer({ name: 'Fixture ' + email.split('@')[0], email, passwordHash });
    if (!r.ok) throw new Error('fixture user not created');
    // Existing shop-flow fixtures model legacy customers unless a test explicitly opts them into the new gate.
    if (role === 'customer') { const stored = a.store.users.get(r.user.id); if (stored) stored.contactVerificationRequired = false; }
    // These fixtures model callers with a valid, already authenticated customer session.
    if (role === 'customer') a.store.users.get(r.user.id)!.emailVerified = true;
    const login = await handleLogin(a.provider, new Request(ORIGIN + '/api/auth/login', { method: 'POST', headers: { origin: ORIGIN, 'content-type': 'application/json' }, body: JSON.stringify({ email, password: PASSWORD }) }));
    if (login.status !== 200) throw new Error('fixture login failed');
    return { cookie: cookieFrom(login.headers), csrf: csrfTokenFor(hashSessionToken(tokenFrom(login.headers)), SECRET), id: r.user.id };
  };
  const owner = await makeUser('owner', 'owner@example.com');
  const userA = await makeUser('customer', 'alice@example.com');
  const userB = await makeUser('customer', 'bob@example.com');
  const who = { owner, a: userA, b: userB } as const;

  const request = (path: string, opt: Opts = {}): Request => {
    const w = opt.who ?? 'a';
    const headers: Record<string, string> = { ...(opt.headers ?? {}) };
    if (w === 'forged') headers.cookie = '__Host-ul_session=' + 'A'.repeat(43);
    else if (w !== 'anon') headers.cookie = who[w].cookie;
    const method = opt.method ?? (opt.body !== undefined || opt.rawBody !== undefined ? 'POST' : 'GET');
    if (opt.origin !== null) headers.origin = opt.origin ?? ORIGIN;
    const csrf = opt.csrf ?? true;
    if (csrf === true) { if (w === 'owner' || w === 'a' || w === 'b') headers['x-csrf-token'] = who[w].csrf; } else if (typeof csrf === 'string') headers['x-csrf-token'] = csrf;
    const hasBody = opt.body !== undefined || opt.rawBody !== undefined;
    if (hasBody && opt.contentType !== null) headers['content-type'] = opt.contentType ?? 'application/json';
    return new Request(ORIGIN + path, { method, headers, body: hasBody ? (opt.rawBody ?? JSON.stringify(opt.body)) : undefined });
  };
  const advance = (ms: number) => { clock.ms += ms; };
  return { provider, deps, mem, rzp, request, clock, advance, owner, userA, userB, auth: a, now: () => new Date(clock.ms) };
}

/** The user object checkout() requires. Defaults to an ordinary legacy customer (not enrolled in email verification), matching makeUser() above; pass overrides to model enrolled / unverified / owner cases. */
export const checkoutUser = (id: string, name: string, email: string, over: Partial<{ role: 'customer' | 'owner'; contactVerificationRequired: boolean; emailVerified: boolean }> = {}) =>
  ({ id, name, email, role: 'customer' as 'customer' | 'owner', contactVerificationRequired: false, emailVerified: false, ...over });

export const ADDRESS = { line1: '12 Rose Garden Lane', line2: '', city: 'Pune', state: 'Maharashtra', pincode: '411001' };
export const checkoutBody = (over: Record<string, unknown> = {}) => ({ idempotencyKey: 'idem-key-0123456789abcdef', name: 'Asha Fixture', phone: '9876543210', address: ADDRESS, ...over });
export const sha256hex = (s: string) => createHash('sha256').update(s).digest('hex');
