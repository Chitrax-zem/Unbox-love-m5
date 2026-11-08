/**
 * Checkout: validate -> recompute everything from live data -> atomically reserve stock and create the order
 * -> create the Razorpay payment order (amount = OUR total). Nothing price-related is ever read from the client.
 *
 * Idempotency: the client sends a per-attempt key; the same key (same user) always returns the SAME order, so a
 * double click, a retry or two tabs can never create two orders. A concurrent attempt with a different key
 * against the same cart loses on the cart-version check inside `reserveAndCreateOrder`.
 */
import type { Problem } from '../catalogue/schemas';
import { PAYMENT_INIT_STALE_MS, RESERVATION_MS } from './constants';
import type { RazorpayConfig } from './env';
import { runExpiry } from './expiry';
import { isPayable, toCustomerOrder, type CustomerOrder } from './orders';
import { priceLines, toOrderItem, totalsOf } from './pricing';
import { createRazorpayOrder, RazorpayError, type FetchLike } from './razorpay';
import { expiryReconciler, reconcileRazorpayOrder } from './reconcile';
import { conflict, done, invalid, unavailable, upstream, type Result } from './result';
import { parseCheckoutInput } from './schemas';
import type { OrderRecord, ShopRepo } from './types';

export type CheckoutCtx = {
  repo: ShopRepo; razorpay: RazorpayConfig | null; shippingFeePaise: number;
  now: () => Date; newOrderNumber: () => string; fetchImpl?: FetchLike;
};
export type PaymentParams = { keyId: string; razorpayOrderId: string; amountPaise: number; currency: 'INR' };
export type CheckoutOutput = { created: boolean; order: CustomerOrder; payment: PaymentParams | null };

const NOT_CONFIGURED = unavailable('payments_not_configured', 'Online payment is not available right now. Please try again later.');
const PAY_SETUP_PENDING = upstream('payment_setup_pending', 'We are still setting up your payment with our payment provider. Your items are held for you. Please try again in a minute - you will not be charged twice.');
const PAY_DOWN = upstream('payment_unavailable', 'We could not start the payment. Nothing was charged and your cart is unchanged. Please try again.');

function paymentParams(cfg: RazorpayConfig, o: OrderRecord): PaymentParams | null {
  return o.razorpayOrderId ? { keyId: cfg.keyId, razorpayOrderId: o.razorpayOrderId, amountPaise: o.totalPaise, currency: 'INR' } : null;
}

/**
 * Creates (once) the Razorpay order for a reserved, unpaid order.
 *  - DEFINITE refusal (4xx): Razorpay did nothing, so the reservation is released at once.
 *  - AMBIGUOUS outcome (timeout, network, 5xx, unreadable reply): Razorpay MAY hold an order for this receipt. The stock is NOT
 *    released; the order is flagged and the next attempt first LOOKS for an order with our receipt (our order number) and adopts it
 *    instead of creating a second one.
 */
async function startPayment(ctx: CheckoutCtx, cfg: RazorpayConfig, order: OrderRecord): Promise<Result<OrderRecord>> {
  const pctx = { repo: ctx.repo, razorpay: cfg, now: ctx.now, fetchImpl: ctx.fetchImpl };
  if (order.paymentInitAmbiguous) {
    try {
      const rec = await reconcileRazorpayOrder(pctx, order, 'checkout');
      if (rec.kind === 'conflict') return PAY_SETUP_PENDING;
      if (rec.kind === 'attached') { const fresh = await ctx.repo.findOrder(order.id); return fresh ? done(fresh) : PAY_SETUP_PENDING; }
      // 'none': Razorpay has no order for this receipt (and the last attempt ended >= PAYMENT_INIT_STALE_MS ago): safe to create one.
    } catch (err) {
      if (!(err instanceof RazorpayError)) throw err;
      return PAY_SETUP_PENDING; // cannot ask Razorpay right now: create nothing, release nothing
    }
  }
  try {
    const rp = await createRazorpayOrder(cfg, { amountPaise: order.totalPaise, receipt: order.orderNumber }, ctx.fetchImpl);
    const attached = await ctx.repo.attachRazorpayOrder(order.id, rp.id);
    const fresh = await ctx.repo.findOrder(order.id);
    if (!fresh) return PAY_SETUP_PENDING;
    // `attached` is false when another request attached first (or the order stopped being payable): the stored state wins.
    return attached || fresh.razorpayOrderId ? done(fresh) : PAY_SETUP_PENDING;
  } catch (err) {
    if (!(err instanceof RazorpayError)) throw err;
    if (err.ambiguous) {
      await ctx.repo.markPaymentInitAmbiguous(order.id);
      return PAY_SETUP_PENDING;
    }
    await ctx.repo.releaseReservation({ orderId: order.id, reason: 'payment_init_failed', now: ctx.now(), allowAmbiguous: order.paymentInitAmbiguous });
    return PAY_DOWN;
  }
}

async function resume(ctx: CheckoutCtx, cfg: RazorpayConfig, order: OrderRecord): Promise<Result<CheckoutOutput>> {
  const now = ctx.now();
  let current = order;
  if (current.status === 'pending_payment' && current.stockState === 'reserved' && !current.razorpayOrderId && current.reservationExpiresAt.getTime() > now.getTime()) {
    // Only ONE concurrent request may create the Razorpay order; the others report "payment is being set up" (payment: null).
    if (await ctx.repo.claimPaymentStart({ orderId: current.id, now, staleMs: PAYMENT_INIT_STALE_MS })) {
      const started = await startPayment(ctx, cfg, current);
      if (!started.ok) return started;
      current = started.data;
    } else {
      const fresh = await ctx.repo.findOrder(current.id);
      if (fresh) current = fresh;
    }
  }
  return done({ created: false, order: toCustomerOrder(current, now), payment: isPayable(current, now) ? paymentParams(cfg, current) : null });
}

export async function checkout(ctx: CheckoutCtx, user: { id: string; name: string; email: string }, input: unknown): Promise<Result<CheckoutOutput>> {
  const cfg = ctx.razorpay;
  if (!cfg) return NOT_CONFIGURED;
  const p = parseCheckoutInput(input);
  if (!p.ok) return invalid(p.problems);
  const { idempotencyKey, name, phone, address } = p.value;

  // Free stock from abandoned reservations first (best effort; the scheduled worker is the reliable path).
  await runExpiry(ctx.repo, ctx.now(), { batch: 20, maxBatches: 1, reconcile: expiryReconciler({ repo: ctx.repo, razorpay: cfg, now: ctx.now, fetchImpl: ctx.fetchImpl }) }).catch(() => undefined);

  const existing = await ctx.repo.findOrderByIdempotency(user.id, idempotencyKey);
  if (existing) return resume(ctx, cfg, existing);

  const cart = await ctx.repo.getCart(user.id);
  if (!cart || !cart.items.length) return conflict('cart_empty', 'Your cart is empty.');
  const products = await ctx.repo.findProducts(cart.items.map((i) => i.productId));
  const lines = priceLines(cart.items, products);
  const bad = lines.filter((l) => l.issue !== null);
  if (bad.length) {
    const problems: Problem[] = bad.map((l) => ({ field: l.productId, reason: l.issue === 'unavailable' ? 'is no longer available' : l.issue === 'quantity_limit' ? 'quantity is above the per-order limit' : `only ${l.stock} in stock` }));
    return conflict('cart_has_issues', 'Some items in your cart are no longer available in the quantity you chose. Please review your cart.', problems);
  }
  const totals = totalsOf(lines, ctx.shippingFeePaise);
  const now = ctx.now();

  for (let attempt = 0; attempt < 3; attempt += 1) {
    const r = await ctx.repo.reserveAndCreateOrder({
      userId: user.id, orderNumber: ctx.newOrderNumber(), idempotencyKey, items: lines.map(toOrderItem), ...totals,
      customer: { name, phone, email: user.email }, address, cartVersion: cart.version,
      reservationExpiresAt: new Date(now.getTime() + RESERVATION_MS), now,
    });
    if (r.kind === 'number_taken') continue;
    if (r.kind === 'existing') return resume(ctx, cfg, r.order);
    if (r.kind === 'insufficient') return conflict('insufficient_stock', 'Some items just sold out. Please review your cart.', [{ field: r.productId, reason: 'is no longer available in that quantity' }]);
    if (r.kind === 'unavailable') return conflict('product_unavailable', 'A product in your cart changed or is no longer available. Please review your cart.', [{ field: r.productId, reason: 'changed or is unavailable' }]);
    if (r.kind === 'cart_changed') return conflict('cart_changed', 'Your cart changed while you were checking out. Please review it and try again.');
    const started = await startPayment(ctx, cfg, r.order);
    if (!started.ok) return started;
    return done({ created: true, order: toCustomerOrder(started.data, now), payment: paymentParams(cfg, started.data) });
  }
  return conflict('order_number_busy', 'Please try again.');
}

/** Lets a customer re-open payment for their own unpaid, unexpired order (e.g. after closing the tab, or when payment setup was still pending). */
export async function paymentForOrder(ctx: CheckoutCtx, userId: string, orderId: string): Promise<Result<{ order: CustomerOrder; payment: PaymentParams }>> {
  const cfg = ctx.razorpay;
  if (!cfg) return NOT_CONFIGURED;
  const order = await ctx.repo.findOrderForUser(orderId, userId);
  if (!order) return { ok: false, kind: 'not_found', code: 'not_found', message: 'Order not found.' };
  const now = ctx.now();
  let current = order;
  if (current.status === 'pending_payment' && current.stockState === 'reserved' && !current.razorpayOrderId && current.reservationExpiresAt.getTime() > now.getTime()) {
    const r = await resume(ctx, cfg, current); // same claim / reconcile / create path as checkout
    if (!r.ok) return r;
    if (!r.data.payment) return PAY_SETUP_PENDING;
    current = (await ctx.repo.findOrder(current.id)) ?? current;
  }
  if (!isPayable(current, now)) return conflict('order_not_payable', 'This order can no longer be paid. It may already be paid or may have expired.');
  return done({ order: toCustomerOrder(current, now), payment: paymentParams(cfg, current)! });
}
