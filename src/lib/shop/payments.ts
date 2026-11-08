/**
 * Payment confirmation. TWO entry points feed ONE shared verification (`confirmVerifiedPayment` in ./reconcile) and ONE atomic
 * repo operation (`confirmPayment`):
 *   - the checkout callback, authenticated with the key secret signature (`verifyCheckoutPayment`), and
 *   - Razorpay's webhook, authenticated with the webhook secret over the RAW body (`processWebhook`).
 * A signature only proves who is talking. Before anything is marked paid the server FETCHES the payment from Razorpay and checks
 * payment id, Razorpay order id, amount in paise, INR and captured status. A browser "success" message alone never marks anything paid.
 * Webhook events are processed under an atomic lease and marked processed only after the business operation succeeded. Replays are no-ops.
 *
 * Races with the expiry worker are decided inside the repo by a single conditional update on
 * (status = pending_payment AND stockState = reserved): exactly one of {payment, expiry} wins.
 */
import { createHash } from 'node:crypto';
import type { RazorpayConfig } from './env';
import { toCustomerOrder, type CustomerOrder } from './orders';
import { fetchRazorpayOrder, RazorpayError, verifyPaymentSignature, verifyWebhookSignature, type FetchLike } from './razorpay';
import { confirmVerifiedPayment, issueKey, newIssue } from './reconcile';
import { WEBHOOK_LEASE_MS } from './constants';
import { conflict, done, invalid, notFound, unavailable, upstream, type Result } from './result';
import { parseVerifyPayment } from './schemas';
import type { OrderRecord, ShopRepo } from './types';

export type PaymentsCtx = { repo: ShopRepo; razorpay: RazorpayConfig | null; now: () => Date; fetchImpl?: FetchLike };

const NOT_CONFIGURED = unavailable('payments_not_configured', 'Online payment is not available right now. Please try again later.');
const BAD_SIGNATURE = invalid([{ field: 'razorpaySignature', reason: 'could not be verified' }], 'invalid_signature', 'The payment could not be verified.');
const UNCONFIRMED = upstream('payment_unconfirmed', 'We could not confirm your payment with our payment provider yet. If you were charged, please do not pay again: your order will update automatically.');

type Paid = { order: CustomerOrder; outcome: 'confirmed' | 'already_paid' | 'late_revived' };

export async function verifyCheckoutPayment(ctx: PaymentsCtx, userId: string, input: unknown): Promise<Result<Paid>> {
  const cfg = ctx.razorpay;
  if (!cfg) return NOT_CONFIGURED;
  const p = parseVerifyPayment(input);
  if (!p.ok) return invalid(p.problems);
  const { orderId, razorpayOrderId, razorpayPaymentId, razorpaySignature } = p.value;
  const order = await ctx.repo.findOrderForUser(orderId, userId); // ownership: someone else's order is a plain 404
  if (!order) return notFound();
  // The signature must be valid AND be for the payment order WE created for this order.
  if (order.razorpayOrderId === null || order.razorpayOrderId !== razorpayOrderId || !verifyPaymentSignature(cfg, razorpayOrderId, razorpayPaymentId, razorpaySignature)) return BAD_SIGNATURE;
  const now = ctx.now();
  // Replay of the very payment that already confirmed this order: it was verified with Razorpay then.
  if (order.paymentStatus === 'paid' && order.razorpayPaymentId === razorpayPaymentId && !order.refundRequired) return done({ order: toCustomerOrder(order, now), outcome: 'already_paid' });

  let out;
  try {
    out = await confirmVerifiedPayment({ repo: ctx.repo, razorpay: cfg, now: ctx.now, fetchImpl: ctx.fetchImpl }, order, razorpayPaymentId, razorpayOrderId, 'checkout');
  } catch (err) {
    if (err instanceof RazorpayError) return UNCONFIRMED; // nothing was marked paid; the webhook (or a retry) completes it
    throw err;
  }
  switch (out.kind) {
    case 'confirmed': case 'already_paid': case 'late_revived':
      return done({ order: toCustomerOrder(out.order, now), outcome: out.kind });
    case 'late_refund_required':
      return conflict('paid_after_expiry', 'Your payment arrived after the reservation expired and the items are no longer in stock. The payment has been flagged for a refund.');
    case 'mismatch':
      return conflict('payment_mismatch', 'The payment does not match this order. It has been flagged for review; please contact us before paying again.');
    case 'not_captured':
      return conflict('payment_pending', 'Your payment has not been completed yet. If you were charged, your order will update automatically.');
    default:
      return notFound();
  }
}

type Entity = { id?: unknown; order_id?: unknown; amount?: unknown; currency?: unknown };
type WebhookBody = { event?: unknown; payload?: { payment?: { entity?: Entity } } };

export type WebhookOutcome =
  | 'invalid_signature' | 'duplicate' | 'in_progress' | 'ignored' | 'confirmed' | 'already_paid' | 'late_revived' | 'late_refund_required'
  | 'failed_recorded' | 'amount_mismatch' | 'unknown_order' | 'bad_payload';

const PAY_RE = /^pay_[A-Za-z0-9]{6,40}$/;
const RZP_ORDER_RE = /^order_[A-Za-z0-9]{6,40}$/;

/** An event for a Razorpay order we have not stored: find our order by the stable receipt, or (only on a genuine 404 / no receipt match) record it for a human. */
async function resolveUnknownOrder(ctx: PaymentsCtx, cfg: RazorpayConfig, paymentId: string, rzpOrderId: string, pay: Entity, now: Date): Promise<OrderRecord | null> {
  let receipt: string | null = null;
  try {
    receipt = (await fetchRazorpayOrder(cfg, rzpOrderId, ctx.fetchImpl)).receipt;
  } catch (err) {
    // ONLY a genuine HTTP 404 means "Razorpay has no such order". Authentication/permission failures (401/403), other 4xx,
    // network errors, 5xx and unreadable replies say nothing about the order: rethrow so the webhook answers 500, the event stays
    // unprocessed and Razorpay delivers it again once the configuration or the outage is fixed. Never acknowledge it as handled.
    if (!(err instanceof RazorpayError) || err.reason !== 'not_found') throw err;
  }
  const order = receipt ? await ctx.repo.findOrderByOrderNumber(receipt) : null;
  if (!order) {
    await ctx.repo.recordPaymentIssue(newIssue({
      kind: 'unknown_order', source: 'webhook', now, razorpayOrderId: rzpOrderId, razorpayPaymentId: paymentId,
      actualAmountPaise: typeof pay.amount === 'number' ? pay.amount : null, currency: typeof pay.currency === 'string' ? pay.currency : null,
      detail: 'a payment arrived for a Razorpay order that matches none of our orders',
    }, issueKey('unknown_order', rzpOrderId, paymentId)));
    return null;
  }
  if (order.razorpayOrderId === null) await ctx.repo.attachRazorpayOrder(order.id, rzpOrderId); // recovers an order whose creation response was lost
  return (await ctx.repo.findOrder(order.id)) ?? order;
}

async function applyEvent(ctx: PaymentsCtx, cfg: RazorpayConfig, type: string, body: WebhookBody, now: Date): Promise<WebhookOutcome> {
  const pay = body.payload?.payment?.entity;
  if (!(type === 'payment.captured' || type === 'order.paid' || type === 'payment.failed') || !pay) return 'ignored';
  const paymentId = typeof pay.id === 'string' && PAY_RE.test(pay.id) ? pay.id : null;
  const rzpOrderId = typeof pay.order_id === 'string' && RZP_ORDER_RE.test(pay.order_id) ? pay.order_id : null;
  if (!paymentId || !rzpOrderId) return 'bad_payload';
  let order = await ctx.repo.findOrderByRazorpayOrderId(rzpOrderId);

  if (type === 'payment.failed') {
    if (!order) return 'ignored'; // a failed payment moved no money
    return (await ctx.repo.markPaymentFailed(order.id, now)) ? 'failed_recorded' : 'ignored';
  }
  if (!order) {
    order = await resolveUnknownOrder(ctx, cfg, paymentId, rzpOrderId, pay, now);
    if (!order) return 'unknown_order';
  }
  const out = await confirmVerifiedPayment({ repo: ctx.repo, razorpay: cfg, now: ctx.now, fetchImpl: ctx.fetchImpl }, order, paymentId, rzpOrderId, 'webhook');
  if (out.kind === 'mismatch') return 'amount_mismatch'; // stored as an issue; nothing confirmed
  if (out.kind === 'not_captured') throw new Error('payment not captured yet'); // retry: Razorpay will deliver again
  return out.kind === 'not_found' ? 'ignored' : out.kind;
}

export async function processWebhook(ctx: PaymentsCtx, rawBody: string, signature: string | null, eventIdHeader: string | null): Promise<WebhookOutcome> {
  const cfg = ctx.razorpay;
  if (!cfg) throw new Error('webhook secret not configured'); // handler answers 503 before calling this
  if (!signature || !verifyWebhookSignature(cfg, rawBody, signature)) return 'invalid_signature';

  let body: WebhookBody;
  try { body = JSON.parse(rawBody) as WebhookBody; } catch { return 'bad_payload'; }
  if (typeof body?.event !== 'string') return 'bad_payload';
  const type = body.event;
  // Razorpay sends a unique event id header; if it is absent, an identical replay still dedupes via the body hash.
  const eventId = eventIdHeader && /^[A-Za-z0-9_.:-]{1,100}$/.test(eventIdHeader) ? eventIdHeader : 'sha256:' + createHash('sha256').update(rawBody).digest('hex');
  const now = ctx.now();

  // Atomic lease: of several simultaneous deliveries exactly one does the work; a delivery whose worker died is taken over once its lease ends.
  const claim = await ctx.repo.claimPaymentEvent({ eventId, type, now, leaseMs: WEBHOOK_LEASE_MS });
  if (claim.kind === 'processed') return 'duplicate';
  if (claim.kind === 'in_progress') return 'in_progress';

  let outcome: WebhookOutcome;
  try {
    outcome = await applyEvent(ctx, cfg, type, body, now);
  } catch (err) {
    await ctx.repo.releasePaymentEvent(eventId, claim.token).catch(() => undefined); // let the next delivery retry at once
    throw err;
  }
  // Only now - after the business operation (or its issue record) succeeded - is the event marked processed.
  await ctx.repo.completePaymentEvent(eventId, claim.token, ctx.now());
  return outcome;
}
