/**
 * Shared payment truth + reconciliation, used by BOTH the checkout callback and the webhook so they can never disagree.
 *
 * A signature (checkout HMAC or webhook HMAC) only proves who sent a message. Money is confirmed only when Razorpay's own API
 * says: this payment id exists, belongs to the Razorpay order we expect, is for exactly our amount in paise, in INR, and is CAPTURED.
 * Anything that does not add up is stored as a payment issue for the owner (never silently dropped, never marked paid).
 */
import type { RazorpayConfig } from './env';
import {
  fetchRazorpayPayment, listRazorpayOrdersByReceipt, type FetchLike, type PaymentFacts,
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

  const c: ConfirmResult = await ctx.repo.confirmPayment({ orderId: order.id, paymentId, now });
  if (c.kind === 'not_found') return c;
  const base = { source, now, orderId: order.id, orderNumber: order.orderNumber, razorpayOrderId, razorpayPaymentId: paymentId, expectedAmountPaise: order.totalPaise, actualAmountPaise: facts.amountPaise, currency: 'INR' };
  if (c.kind === 'late_refund_required') {
    await ctx.repo.recordPaymentIssue(newIssue({ ...base, kind: 'refund_required', detail: 'paid after the reservation expired and the stock is gone: refund the customer' }, issueKey('refund_required', order.id)));
  } else if (c.kind === 'already_paid' && c.order.razorpayPaymentId !== null && c.order.razorpayPaymentId !== paymentId) {
    // The order was paid by a DIFFERENT payment already: this money is a second payment for one order.
    await ctx.repo.recordPaymentIssue(newIssue({ ...base, kind: 'duplicate_payment', detail: 'a second captured payment exists for an order that is already paid: refund one' }, issueKey('duplicate_payment', order.id, paymentId)));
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
    return { kind: 'attached', razorpayOrderId: stored?.razorpayOrderId ?? good[0].id };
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
export function expiryReconciler(ctx: PayCtx) {
  return async (order: OrderRecord): Promise<void> => { await reconcileRazorpayOrder(ctx, order, 'expiry'); };
}
