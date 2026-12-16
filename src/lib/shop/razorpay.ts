/**
 * Razorpay, server side only, no SDK: HMAC signature checks (Node crypto) and one REST call that
 * creates a payment order. The key secret never leaves the server; tests inject `fetchImpl`, so no
 * real payment or network call ever happens in tests.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { RazorpayConfig } from './env';

export const RAZORPAY_API = 'https://api.razorpay.com/v1/orders';
export const RAZORPAY_PAYMENTS_API = 'https://api.razorpay.com/v1/payments';
const TIMEOUT_MS = 10_000;

/**
 * rejected     = Razorpay answered with a definite 4xx refusal (not 408/429): the request was NOT carried out.
 * network      = no answer at all (connection error, DNS, timeout): Razorpay MAY have carried it out.
 * server       = 5xx / 408 / 429 / other non-2xx: Razorpay MAY have carried it out.
 * bad_response = a 2xx whose body we cannot trust or parse: Razorpay HAS probably carried it out.
 */
export type RazorpayFailure = 'network' | 'server' | 'not_found' | 'auth' | 'rejected' | 'bad_response';
/**
 * Definite refusals are split by what they MEAN:
 *   not_found = HTTP 404: the thing genuinely does not exist at Razorpay (the only answer that may be read as "unknown").
 *   auth      = HTTP 401/403: OUR keys / account / permissions are wrong. Says nothing about the object; it is a configuration problem.
 *   rejected  = any other 4xx (e.g. 400).
 * None of the three means the request was carried out, but only `not_found` may ever be interpreted as "no such order/payment".
 */
export class RazorpayError extends Error {
  constructor(readonly reason: RazorpayFailure, readonly httpStatus: number | null = null) {
    super(`razorpay ${reason}`);
    this.name = 'RazorpayError';
  }
  /** True when the outcome is unknown, so the caller must NOT assume nothing happened (never release stock on this alone). */
  get ambiguous(): boolean { return this.reason === 'network' || this.reason === 'server' || this.reason === 'bad_response'; }
}

const hmacHex = (secret: string, data: string) => createHmac('sha256', secret).update(data).digest('hex');

/** Constant-time comparison of two hex digests (different lengths just fail). */
export function hexEqual(a: string, b: string): boolean {
  if (!/^[0-9a-f]{64}$/i.test(a) || !/^[0-9a-f]{64}$/i.test(b)) return false;
  return timingSafeEqual(Buffer.from(a.toLowerCase(), 'hex'), Buffer.from(b.toLowerCase(), 'hex'));
}

/** Checkout signature: HMAC_SHA256(razorpay_order_id + "|" + razorpay_payment_id, key_secret). */
export function paymentSignature(cfg: Pick<RazorpayConfig, 'keySecret'>, razorpayOrderId: string, paymentId: string): string {
  return hmacHex(cfg.keySecret, `${razorpayOrderId}|${paymentId}`);
}
export function verifyPaymentSignature(cfg: Pick<RazorpayConfig, 'keySecret'>, razorpayOrderId: string, paymentId: string, signature: string): boolean {
  return hexEqual(paymentSignature(cfg, razorpayOrderId, paymentId), signature);
}

/** Webhook signature: HMAC_SHA256(raw request body, webhook secret). Must be given the EXACT raw body text. */
export function webhookSignature(cfg: Pick<RazorpayConfig, 'webhookSecret'>, rawBody: string): string {
  return hmacHex(cfg.webhookSecret, rawBody);
}
export function verifyWebhookSignature(cfg: Pick<RazorpayConfig, 'webhookSecret'>, rawBody: string, signature: string): boolean {
  return hexEqual(webhookSignature(cfg, rawBody), signature);
}

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

const basic = (cfg: Pick<RazorpayConfig, 'keyId' | 'keySecret'>) => 'Basic ' + Buffer.from(`${cfg.keyId}:${cfg.keySecret}`).toString('base64');
const ORDER_ID_RE = /^order_[A-Za-z0-9]{6,40}$/;
export const PAYMENT_ID_RE = /^pay_[A-Za-z0-9]{6,40}$/;

/** One REST call. Throws RazorpayError with the right ambiguity class; never leaks response bodies or secrets. */
async function call(cfg: Pick<RazorpayConfig, 'keyId' | 'keySecret'>, method: 'GET' | 'POST', url: string, payload: unknown, fetchImpl: FetchLike): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, {
      method,
      headers: { 'content-type': 'application/json', authorization: basic(cfg) },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new RazorpayError('network');
  }
  if (!res.ok) {
    const st = res.status;
    if (st === 404) throw new RazorpayError('not_found', st);
    if (st === 401 || st === 403) throw new RazorpayError('auth', st);
    throw new RazorpayError(st >= 400 && st < 500 && st !== 408 && st !== 429 ? 'rejected' : 'server', st);
  }
  try { return await res.json(); } catch { throw new RazorpayError('bad_response'); }
}

/** Creates the payment order. The amount comes from OUR recomputed order total, never from the client. `receipt` is our stable reference (the order number). */
export async function createRazorpayOrder(
  cfg: Pick<RazorpayConfig, 'keyId' | 'keySecret'>,
  input: { amountPaise: number; receipt: string },
  fetchImpl: FetchLike = fetch,
): Promise<{ id: string }> {
  const o = (await call(cfg, 'POST', RAZORPAY_API, { amount: input.amountPaise, currency: 'INR', receipt: input.receipt }, fetchImpl)) as { id?: unknown; amount?: unknown; currency?: unknown; receipt?: unknown };
  if (typeof o?.id !== 'string' || !ORDER_ID_RE.test(o.id) || o.amount !== input.amountPaise || o.currency !== 'INR') throw new RazorpayError('bad_response');
  if (o.receipt !== undefined && o.receipt !== null && o.receipt !== input.receipt) throw new RazorpayError('bad_response');
  return { id: o.id };
}

/** What Razorpay itself says about a payment (the source of truth - not the browser, not even the webhook body). */
export type PaymentFacts = { id: string; orderId: string | null; amountPaise: number; currency: string; status: string; captured: boolean };

export async function fetchRazorpayPayment(cfg: Pick<RazorpayConfig, 'keyId' | 'keySecret'>, paymentId: string, fetchImpl: FetchLike = fetch): Promise<PaymentFacts> {
  if (!PAYMENT_ID_RE.test(paymentId)) throw new RazorpayError('rejected'); // never put an unchecked id in a URL (not a 404: we never asked)
  const p = (await call(cfg, 'GET', `${RAZORPAY_PAYMENTS_API}/${paymentId}`, undefined, fetchImpl)) as { id?: unknown; order_id?: unknown; amount?: unknown; currency?: unknown; status?: unknown; captured?: unknown };
  if (typeof p?.id !== 'string' || typeof p.amount !== 'number' || !Number.isInteger(p.amount) || typeof p.currency !== 'string' || typeof p.status !== 'string') throw new RazorpayError('bad_response');
  const orderId = typeof p.order_id === 'string' ? p.order_id : null;
  return { id: p.id, orderId, amountPaise: p.amount, currency: p.currency, status: p.status, captured: p.captured === true };
}

export type RazorpayOrderFacts = { id: string; amountPaise: number; currency: string; receipt: string | null };
const parseOrder = (o: { id?: unknown; amount?: unknown; currency?: unknown; receipt?: unknown }): RazorpayOrderFacts => {
  if (typeof o?.id !== 'string' || !ORDER_ID_RE.test(o.id) || typeof o.amount !== 'number' || typeof o.currency !== 'string') throw new RazorpayError('bad_response');
  return { id: o.id, amountPaise: o.amount, currency: o.currency, receipt: typeof o.receipt === 'string' ? o.receipt : null };
};

export async function fetchRazorpayOrder(cfg: Pick<RazorpayConfig, 'keyId' | 'keySecret'>, razorpayOrderId: string, fetchImpl: FetchLike = fetch): Promise<RazorpayOrderFacts> {
  if (!ORDER_ID_RE.test(razorpayOrderId)) throw new RazorpayError('rejected');
  return parseOrder((await call(cfg, 'GET', `${RAZORPAY_API}/${razorpayOrderId}`, undefined, fetchImpl)) as Record<string, unknown>);
}

/** Reconciliation lookup: every Razorpay order we created with this receipt (our order number). */
export async function listRazorpayOrdersByReceipt(cfg: Pick<RazorpayConfig, 'keyId' | 'keySecret'>, receipt: string, fetchImpl: FetchLike = fetch): Promise<RazorpayOrderFacts[]> {
  const r = (await call(cfg, 'GET', `${RAZORPAY_API}?receipt=${encodeURIComponent(receipt)}&count=10`, undefined, fetchImpl)) as { items?: unknown };
  if (!Array.isArray(r?.items)) throw new RazorpayError('bad_response');
  if (r.items.length >= 10) {
    throw new RazorpayError('bad_response');
  }
  return r.items.map((i) => parseOrder(i as Record<string, unknown>));
}

export async function listRazorpayOrderPaymentIds(
  cfg: Pick<RazorpayConfig, 'keyId' | 'keySecret'>,
  orderId: string,
  fetchImpl: FetchLike = fetch,
): Promise<string[]> {
  if (!ORDER_ID_RE.test(orderId)) {
    throw new RazorpayError('rejected');
  }

  const response = await call(
    cfg,
    'GET',
    `${RAZORPAY_API}/${orderId}/payments?count=100`,
    undefined,
    fetchImpl,
  ) as { items?: unknown };

  if (
    !Array.isArray(response?.items) ||
    response.items.length >= 100
  ) {
    throw new RazorpayError('bad_response');
  }

  const ids: string[] = [];

  for (const item of response.items) {
    if (
      !item ||
      typeof item.id !== 'string' ||
      !PAYMENT_ID_RE.test(item.id) ||
      item.order_id !== orderId
    ) {
      throw new RazorpayError('bad_response');
    }

    ids.push(item.id);
  }

  if (new Set(ids).size !== ids.length) {
    throw new RazorpayError('bad_response');
  }

  return ids;
}
