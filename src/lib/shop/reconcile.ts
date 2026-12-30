/**
 * Shared payment truth + reconciliation, used by BOTH the checkout callback and the webhook so they can never disagree.
 *
 * A signature (checkout HMAC or webhook HMAC) only proves who sent a message. Money is confirmed only when Razorpay's own API
 * says: this payment id exists, belongs to the Razorpay order we expect, is for exactly our amount in paise, in INR, and is CAPTURED.
 * Anything that does not add up is stored as a payment issue for the owner (never silently dropped, never marked paid).
 */
import type { RazorpayConfig } from './env';
import {
  fetchRazorpayOrder, fetchRazorpayPayment, listRazorpayOrdersByReceipt, listRazorpayOrderPaymentIds, type FetchLike, type PaymentFacts,
} from './razorpay';
import type { ConfirmResult, OrderRecord, PaymentIssueInput, PaymentIssueSource, ShopRepo } from './types';

export type PayCtx = { repo: ShopRepo; razorpay: RazorpayConfig; now: () => Date; fetchImpl?: FetchLike };

export type Verdict = { kind: 'ok' } | { kind: 'mismatch'; fields: string[] } | { kind: 'not_captured'; status: string };

/** Pure: does what Razorpay says match our order? */
export function judgePayment(order: Pick<OrderRecord, 'totalPaise'>, paymentId: string, razorpayOrderId: string, f: PaymentFacts): Verdict {
  const fields: string[] = [];
  if (f.id !== paymentId) fields.push('payment_id');
  if (f.orderId !== razorpayOrderId) fields.push('razorpay_order_id');
  if (f.amountPaise !== order.totalPaise) fields.push('amount');
  if (f.currency !== 'INR') fields.push('currency');
  if (fields.length) return { kind: 'mismatch', fields };
  if (f.status !== 'captured' || !f.captured) return { kind: 'not_captured', status: f.status };
  return { kind: 'ok' };
}

export const issueKey = (kind: string, ...parts: (string | null)[]) => [kind, ...parts.map((p) => p ?? '-')].join(':');

export function newIssue(o: Pick<PaymentIssueInput, 'kind' | 'detail' | 'source' | 'now'> & Partial<PaymentIssueInput>, key: string): PaymentIssueInput {
  return {
    orderId: null, orderNumber: null, razorpayOrderId: null, razorpayPaymentId: null, expectedAmountPaise: null, actualAmountPaise: null, currency: null,
    ...o, dedupeKey: key,
  };
}

export type VerifiedOutcome =
  | { kind: 'confirmed' | 'already_paid' | 'late_revived' | 'late_refund_required'; order: OrderRecord }
  | { kind: 'not_captured'; status: string }
  | { kind: 'mismatch' }
  | { kind: 'not_found' };

/**
 * Fetches the payment from Razorpay (throws RazorpayError when it cannot - the caller must then NOT mark anything paid and must
 * let the request be retried), judges it, and only then runs the one atomic `confirmPayment`.
 */
export async function confirmVerifiedPayment(ctx: PayCtx, order: OrderRecord, paymentId: string, razorpayOrderId: string, source: PaymentIssueSource): Promise<VerifiedOutcome> {
  const facts = await fetchRazorpayPayment(ctx.razorpay, paymentId, ctx.fetchImpl);
  const now = ctx.now();
  const verdict = judgePayment(order, paymentId, razorpayOrderId, facts);
  if (verdict.kind === 'mismatch') {
    await ctx.repo.recordPaymentIssue(newIssue({
      kind: 'payment_mismatch', source, now, orderId: order.id, orderNumber: order.orderNumber, razorpayOrderId, razorpayPaymentId: paymentId,
      expectedAmountPaise: order.totalPaise, actualAmountPaise: facts.amountPaise, currency: facts.currency, detail: `does not match: ${verdict.fields.join(', ')}`,
    }, issueKey('payment_mismatch', order.id, paymentId)));
    return { kind: 'mismatch' };
  }
  if (verdict.kind === 'not_captured') return verdict;

  const c: ConfirmResult = await ctx.repo.confirmPayment({ orderId: order.id, paymentId, razorpayOrderId, amountPaise: facts.amountPaise, now });
  if (c.kind === 'not_found') return c;
  if (c.kind === 'association_mismatch') {
    await ctx.repo.recordPaymentIssue(newIssue({
      kind: 'payment_mismatch',
      source, now,
      orderId: order.id,
      orderNumber: order.orderNumber,
      razorpayOrderId,
      razorpayPaymentId: paymentId,
      expectedAmountPaise: order.totalPaise,
      actualAmountPaise: facts.amountPaise,
      currency: facts.currency,
      detail: 'Stored payment association changed before confirmation',
    }, issueKey('payment_mismatch', order.id, paymentId)));
    return { kind: 'mismatch' };
  }
  const base = { source, now, orderId: order.id, orderNumber: order.orderNumber, razorpayOrderId, razorpayPaymentId: paymentId, expectedAmountPaise: order.totalPaise, actualAmountPaise: facts.amountPaise, currency: 'INR' };
  if (c.order.razorpayPaymentId !== null && c.order.razorpayPaymentId !== paymentId) {
    await ctx.repo.recordPaymentIssue(newIssue({ ...base, kind: 'duplicate_payment', detail: 'an additional captured payment exists for an already-paid order: review this payment for refund' }, issueKey('duplicate_payment', order.id, paymentId)));
    return { kind: 'already_paid', order: c.order };
  }

  if (c.kind === 'late_refund_required') {
    // A paid cancellation also has a pending refund. A repeat of its original
    // capture must leave that refund alone, even if the owner already restocked.
    if (c.order.status === 'cancelled' && c.order.razorpayPaymentId === paymentId &&
        c.order.history.some(event => event.status === 'confirmed')) {
      return { kind: 'already_paid', order: c.order };
    }
    await ctx.repo.recordPaymentIssue(newIssue({ ...base, kind: 'refund_required', detail: 'paid after the reservation expired and the stock is gone: refund the customer' }, issueKey('refund_required', order.id)));
  }
  return { kind: c.kind, order: c.order };
}

export type Reconciled = { kind: 'attached'; razorpayOrderId: string } | { kind: 'none' } | { kind: 'conflict' };

/**
 * Looks at Razorpay for orders created with this order's stable receipt (its order number). Exactly one match with our amount is
 * attached; none means nothing was created; anything else is recorded as an issue and left for a human. Throws RazorpayError when
 * Razorpay cannot be asked (the caller then must NOT create another order and must NOT release stock).
 */
export async function reconcileRazorpayOrder(ctx: PayCtx, order: OrderRecord, source: PaymentIssueSource = 'reconcile'): Promise<Reconciled> {
  const found = (await listRazorpayOrdersByReceipt(ctx.razorpay, order.orderNumber, ctx.fetchImpl)).filter((o) => o.receipt === order.orderNumber);
  if (!found.length) return { kind: 'none' };
  const good = found.filter((o) => o.amountPaise === order.totalPaise && o.currency === 'INR');
  if (found.length === 1 && good.length === 1) {
    await ctx.repo.attachRazorpayOrder(order.id, good[0].id); // conditional; false when already attached (then the stored id wins)
    const stored = await ctx.repo.findOrder(order.id);
    if (
      !stored ||
      stored.razorpayOrderId !== good[0].id ||
      stored.totalPaise !== good[0].amountPaise ||
      stored.orderNumber !== good[0].receipt
    ) {
      await ctx.repo.recordPaymentIssue(newIssue({
        kind: 'payment_order_conflict',
        source,
        now: ctx.now(),
        orderId: order.id,
        orderNumber: order.orderNumber,
        razorpayOrderId: good[0].id,
        expectedAmountPaise: order.totalPaise,
        actualAmountPaise: good[0].amountPaise,
        currency: good[0].currency,
        detail: 'Provider order attachment could not be verified',
      }, issueKey('payment_order_conflict', order.id)));

      return { kind: 'conflict' };
    }

    return {
      kind: 'attached',
      razorpayOrderId: stored.razorpayOrderId,
    };
  }
  await ctx.repo.recordPaymentIssue(newIssue({
    kind: 'payment_order_conflict', source, now: ctx.now(), orderId: order.id, orderNumber: order.orderNumber,
    expectedAmountPaise: order.totalPaise, actualAmountPaise: found[0].amountPaise, currency: found[0].currency,
    detail: found.length > 1 ? `${found.length} Razorpay orders share this receipt` : 'a Razorpay order with this receipt has a different amount or currency',
  }, issueKey('payment_order_conflict', order.id)));
  return { kind: 'conflict' };
}

/**
 * For the expiry worker: before an order with an ambiguous Razorpay order creation may be released, ask Razorpay what exists for its
 * receipt. Resolves when it is now safe to release; THROWS (RazorpayError) when Razorpay cannot be asked, and then the order is kept.
 */
export type ExpiryDecision =
  | { kind: 'release'; snapshot: OrderRecord }
  | { kind: 'retain' };

async function reconcileAttachedPayment(
  ctx: PayCtx,
  order: OrderRecord,
): Promise<ExpiryDecision> {
  const snapshot: OrderRecord = {
    ...order,
    paymentInitAt: order.paymentInitAt
      ? new Date(order.paymentInitAt.getTime())
      : null,
  };

  const providerOrderId = snapshot.razorpayOrderId;

  if (!providerOrderId) {
    return { kind: 'retain' };
  }

  const facts = await fetchRazorpayOrder(
    ctx.razorpay,
    providerOrderId,
    ctx.fetchImpl,
  );

  if (
    facts.id !== providerOrderId ||
    facts.amountPaise !== order.totalPaise ||
    facts.currency !== 'INR' ||
    facts.receipt !== order.orderNumber
  ) {
    await ctx.repo.recordPaymentIssue(newIssue({
      kind: 'payment_order_conflict',
      source: 'expiry',
      now: ctx.now(),
      orderId: order.id,
      orderNumber: order.orderNumber,
      razorpayOrderId: providerOrderId,
      expectedAmountPaise: order.totalPaise,
      actualAmountPaise: facts.amountPaise,
      currency: facts.currency,
      detail: 'Provider order association failed expiry validation',
    }, issueKey('payment_order_conflict', order.id)));

    return { kind: 'retain' };
  }

  const paymentIds = await listRazorpayOrderPaymentIds(
    ctx.razorpay,
    providerOrderId,
    ctx.fetchImpl,
  );

  let retain = false;

  for (const paymentId of paymentIds) {
    const result = await confirmVerifiedPayment(
      ctx,
      order,
      paymentId,
      providerOrderId,
      'expiry',
    );

    if (
      result.kind !== 'not_captured' ||
      result.status !== 'failed'
    ) {
      retain = true;
    }
  }

  if (retain) return { kind: 'retain' };

  return { kind: 'release', snapshot };
}

export function expiryReconciler(ctx: PayCtx) {
  return async (order: OrderRecord): Promise<ExpiryDecision> => {
    if (order.razorpayOrderId) {
      return reconcileAttachedPayment(ctx, order);
    }

    const result = await reconcileRazorpayOrder(
      ctx, order, 'expiry',
    );

    if (result.kind === 'attached') {
      const stored = await ctx.repo.findOrder(order.id);

      if (
        !stored ||
        stored.razorpayOrderId !== result.razorpayOrderId
      ) {
        return { kind: 'retain' };
      }

      return reconcileAttachedPayment(ctx, stored);
    }

    if (
      result.kind === 'none' &&
      !order.paymentInitAt &&
      !order.paymentInitAmbiguous
    ) {
      return { kind: 'release', snapshot: order };
    }

    return { kind: 'retain' };
  };
}
