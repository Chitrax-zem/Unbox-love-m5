/**
 * Framework-free HTTP handlers for cart, checkout, orders, payments, the owner's order screens and the
 * expiry endpoint. Route files are thin wrappers. Every handler goes through exactly one guard:
 *
 *   `asUser`   : session -> user (401)                       -> CSRF on writes -> body -> service
 *   `asOwner`  : session -> owner role (401/403, from the DB)-> CSRF on writes -> body -> service
 *   `webhook`  : NO session; authenticated ONLY by the HMAC signature over the raw body
 *   `cron`     : NO session; authenticated ONLY by the CRON_SECRET bearer token (timing-safe)
 *
 * Customers only ever reach their own orders (the user id comes from the session, never the request).
 * Responses are `Cache-Control: no-store`. Error messages are fixed strings (no stack traces, DB errors, secrets).
 */
import { couponCommand, couponFields, expires, quoteInput } from './coupons';
import { matchesCheckoutQuote } from './checkout-quote';
import { timingSafeEqual } from 'node:crypto';
import { requireCsrf, requireOwner, requireUser, type AuthSuccess } from '../auth/authz';
import { readJsonBody, type ApiResult } from '../auth/handlers';
import { checkLimits } from '../auth/rate-limit';
import type { Problem } from '../catalogue/schemas';
import { addItem, removeItem, setQuantity, viewCart } from './cart';
import { checkout, paymentForOrder, type CheckoutCtx } from './checkout';
import { MAX_SHOP_BODY_BYTES, MAX_WEBHOOK_BODY_BYTES, SHOP_RATE_RULES } from './constants';
import { runExpiry } from './expiry';
import { listIssues, resolveIssue } from './issues';
import { expiryReconciler } from './reconcile';
import { getAnyOrder, getMyOrder, listAllOrders, listMyOrders, updateOrderStatus, approveOrderRestock, recordOrderRefund } from './orders';
import { processWebhook, verifyCheckoutPayment } from './payments';
import type { Result } from './result';
import type { ShopDeps } from './types';

export type ShopProvider = () => Promise<ShopDeps>;
export type { ApiResult };

const json = (status: number, body: unknown, extra: Record<string, string> = {}): ApiResult => ({ status, body, headers: { 'Cache-Control': 'no-store', ...extra } });
const fail = (status: number, code: string, message: string, problems?: Problem[], extra: Record<string, string> = {}): ApiResult =>
  json(status, { error: { code, message, ...(problems ? { problems } : {}) } }, extra);
const STATUS = { invalid: 400, not_found: 404, conflict: 409, upstream: 502, unavailable: 503 } as const;
function fromResult<T>(r: Result<T>, okStatus = 200): ApiResult {
  return r.ok ? json(okStatus, r.data) : fail(STATUS[r.kind], r.code, r.message, r.problems);
}
function logFailure(where: string, err: unknown) {
  const e = err as { name?: string; code?: string | number };
  console.error(`[shop] ${where} failed:`, e?.name ?? 'Error', e?.code ?? ''); // never the message: it can hold hosts/URIs
}
const isDbOutage = (err: unknown) => /^Mongo|^Mongoose/.test((err as { name?: string })?.name ?? '');
const UNAVAILABLE = () => fail(503, 'unavailable', 'This service is temporarily unavailable. Please try again shortly.');
const nowOf = (d: ShopDeps) => (d.now ?? (() => new Date()))();

async function guarded(getDeps: ShopProvider, request: Request, who: 'user' | 'owner', fn: (d: ShopDeps, a: AuthSuccess) => Promise<ApiResult>): Promise<ApiResult> {
  let deps: ShopDeps;
  try { deps = await getDeps(); } catch (err) { logFailure('configuration', err); return UNAVAILABLE(); }
  try {
    const auth = who === 'owner' ? await requireOwner(deps.auth, request) : await requireUser(deps.auth, request);
    if (!auth.ok) return auth.status === 403 ? fail(403, 'forbidden', 'You do not have permission to do this.') : fail(401, 'unauthenticated', 'Authentication required.');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase()) && requireCsrf(deps.auth, request, auth)) {
      return fail(403, 'csrf_failed', 'The request could not be verified.');
    }
    return await fn(deps, auth);
  } catch (err) {
    logFailure('request', err);
    return isDbOutage(err) ? fail(503, 'unavailable', 'The database is temporarily unavailable. Please try again shortly.') : fail(500, 'server_error', 'Something went wrong. Please try again.');
  }
}
const asUser = (g: ShopProvider, r: Request, fn: (d: ShopDeps, a: AuthSuccess) => Promise<ApiResult>) => guarded(g, r, 'user', fn);
const asOwner = (g: ShopProvider, r: Request, fn: (d: ShopDeps, a: AuthSuccess) => Promise<ApiResult>) => guarded(g, r, 'owner', fn);

const uid = (a: AuthSuccess) => a.ctx.user.id;
const cartCtx = (d: ShopDeps) => ({ repo: d.repo, shippingFeePaise: d.shippingFeePaise });
const ordersCtx = (d: ShopDeps) => ({ repo: d.repo, now: () => nowOf(d), refundEvidenceReader: d.refundEvidenceReader });
const checkoutCtx = (d: ShopDeps): CheckoutCtx => ({
  repo: d.repo, razorpay: d.checkoutPaused || d.razorpay?.mode !== 'test' ? null : d.razorpay, shippingFeePaise: d.shippingFeePaise, now: () => nowOf(d), fetchImpl: d.fetchImpl,
  newOrderNumber: d.newOrderNumber ?? defaultOrderNumber,
});

const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no 0/O/1/I
export function defaultOrderNumber(): string {
  const bytes = new Uint8Array(8);
  globalThis.crypto.getRandomValues(bytes);
  return 'UL-' + Array.from(bytes, (b) => ALPHABET[b % ALPHABET.length]).join('');
}

async function throttled(d: ShopDeps, rule: { name: string; limit: number; windowMs: number }, userId: string): Promise<ApiResult | null> {
  const dec = await checkLimits(d.auth.limiter, [{ rule, value: userId }], nowOf(d).getTime());
  return dec.allowed ? null : fail(429, 'rate_limited', 'Too many attempts. Please try again later.', undefined, { 'Retry-After': String(dec.retryAfterSec) });
}

// ------------------------------------------------------------------ cart
export const handleGetCart = (g: ShopProvider, r: Request) => asUser(g, r, async (d, a) => json(200, await viewCart(cartCtx(d), uid(a))));
export async function handleAddToCart(g: ShopProvider, r: Request): Promise<ApiResult> {
  const start = performance.now();
  let ready = start;
  const timedProvider = async () => {
    const deps = await g();
    ready = performance.now();
    return deps;
  };
  return asUser(timedProvider, r, async (d, a) => {
    const checked = performance.now();
    const body = await readJsonBody(r, MAX_SHOP_BODY_BYTES);
    if (!body.ok) return body.result;
    const result = fromResult(await addItem(cartCtx(d), uid(a), body.data));
    // Only durations, only for successful adds. No request or customer identifiers.
    if (result.status === 200) {
      const end = performance.now();
      result.headers['Server-Timing'] = [
        'setup;dur=' + Math.round(ready - start),
        'session;dur=' + Math.round(checked - ready),
        'cart;dur=' + Math.round(end - checked),
      ].join(', ');
    }
    return result;
  });
}
export const handleSetCartQuantity = (g: ShopProvider, r: Request, productId: string) => asUser(g, r, async (d, a) => {
  const body = await readJsonBody(r, MAX_SHOP_BODY_BYTES);
  return body.ok ? fromResult(await setQuantity(cartCtx(d), uid(a), productId, body.data)) : body.result;
});
export const handleRemoveFromCart = (g: ShopProvider, r: Request, productId: string) => asUser(g, r, async (d, a) => fromResult(await removeItem(cartCtx(d), uid(a), productId)));

// ------------------------------------------------------------------ checkout + payment
export const handleQuoteCoupon = (g: ShopProvider, r: Request) => asUser(g, r, async (d, a) => {
  const limit = await throttled(d, { name: 'coupon-user', limit: 30, windowMs: 600000 }, uid(a));
  if (limit) return limit;
  const body = await readJsonBody(r, MAX_SHOP_BODY_BYTES);
  if (!body.ok) return body.result;
  const parsed = quoteInput.safeParse(body.data);
  if (!parsed.success) return fail(400, 'invalid_input', 'Enter a valid coupon code.');
  const cart = await viewCart(cartCtx(d), uid(a));
  const items = cart.lines.map(({ productId, quantity, unitPricePaise }) => ({ productId, quantity, unitPricePaise }));
  if (!cart.canCheckout || !matchesCheckoutQuote(parsed.data.reviewedQuote, { items, shippingPaise: cart.shippingPaise, totalPaise: cart.totalPaise })) {
    return fail(409, 'checkout_quote_changed', 'Your cart changed. Review your cart before applying this offer.');
  }
  if (!d.repo.coupons) return fail(503, 'unavailable', 'Coupons are temporarily unavailable.');
  const offer = await d.repo.coupons.quote(uid(a), parsed.data.code, cart, nowOf(d));
  if (!offer.ok) return fail(409, 'coupon_changed', offer.message);
  return json(200, { items, ...couponFields(offer.coupon), shippingPaise: offer.totals.shippingPaise, totalPaise: offer.totals.totalPaise });
});

export const handleManageCoupon = (g: ShopProvider, r: Request) => asOwner(g, r, async d => {
  const body = await readJsonBody(r, MAX_SHOP_BODY_BYTES);
  if (!body.ok) return body.result;
  const parsed = couponCommand.safeParse(body.data);
  if (!parsed.success) return fail(400, 'invalid_input', 'Check the code, discount, date and usage limit.');
  const now = nowOf(d);
  const input = parsed.data;
  if (input.action === 'create' && !(expires(input.through) > now.getTime())) {
    return fail(400, 'invalid_input', 'Choose today or a future date in India.');
  }
  if (!d.repo.coupons) return fail(503, 'unavailable', 'Coupons are temporarily unavailable.');
  if (!(await d.repo.coupons.manage(input, now))) return fail(409, 'coupon_changed',
    input.action === 'create' ? 'This code already exists.' : 'Code missing or expired. Refresh the page.');
  return json(input.action === 'create' ? 201 : 200, { code: input.code });
});

export const handleCheckout = (g: ShopProvider, r: Request) => asUser(g, r, async (d, a) => {
  const limit = await throttled(d, SHOP_RATE_RULES.checkoutUser, uid(a));
  if (limit) return limit;
  const body = await readJsonBody(r, MAX_SHOP_BODY_BYTES);
  if (!body.ok) return body.result;
  const res = await checkout(checkoutCtx(d), { id: uid(a), name: a.ctx.user.name, email: a.ctx.user.email, role: a.ctx.user.role, contactVerificationRequired: a.ctx.user.contactVerificationRequired, emailVerified: a.ctx.user.emailVerified }, body.data);
  return res.ok ? json(res.data.created ? 201 : 200, { order: res.data.order, payment: res.data.payment }) : fromResult(res);
});
export const handleOrderPayment = (g: ShopProvider, r: Request, orderId: string) => asUser(g, r, async (d, a) => {
  const limit = await throttled(d, SHOP_RATE_RULES.verifyUser, uid(a));
  if (limit) return limit;
  return fromResult(await paymentForOrder(checkoutCtx(d), uid(a), orderId));
});
export const handleVerifyPayment = (g: ShopProvider, r: Request) => asUser(g, r, async (d, a) => {
  const limit = await throttled(d, SHOP_RATE_RULES.verifyUser, uid(a));
  if (limit) return limit;
  const body = await readJsonBody(r, MAX_SHOP_BODY_BYTES);
  if (!body.ok) return body.result;
  const res = await verifyCheckoutPayment({ repo: d.repo, razorpay: d.razorpay, now: () => nowOf(d), fetchImpl: d.fetchImpl }, uid(a), body.data);
  return res.ok ? json(200, { order: res.data.order, outcome: res.data.outcome }) : fromResult(res);
});

// ------------------------------------------------------------------ customer orders
export const handleListMyOrders = (g: ShopProvider, r: Request, params: URLSearchParams) => asUser(g, r, async (d, a) => fromResult(await listMyOrders(ordersCtx(d), uid(a), params)));
export const handleGetMyOrder = (g: ShopProvider, r: Request, id: string) => asUser(g, r, async (d, a) => fromResult(await getMyOrder(ordersCtx(d), uid(a), id)));

// ------------------------------------------------------------------ owner orders
export const handleAdminListOrders = (g: ShopProvider, r: Request, params: URLSearchParams) => asOwner(g, r, async (d) => fromResult(await listAllOrders(ordersCtx(d), params)));
export const handleAdminGetOrder = (g: ShopProvider, r: Request, id: string) => asOwner(g, r, async (d) => fromResult(await getAnyOrder(ordersCtx(d), id)));
export const handleAdminUpdateOrder = (g: ShopProvider, r: Request, id: string) => asOwner(g, r, async (d) => {
  const body = await readJsonBody(r, MAX_SHOP_BODY_BYTES);
  return body.ok ? fromResult(await updateOrderStatus(ordersCtx(d), id, body.data)) : body.result;
});
export const handleAdminApproveRestock = (g: ShopProvider, r: Request, id: string) => asOwner(g, r, async (d, a) => {
  const body = await readJsonBody(r, MAX_SHOP_BODY_BYTES);
  return body.ok ? fromResult(await approveOrderRestock(ordersCtx(d), id, a.ctx.user.id, body.data)) : body.result;
});
export const handleAdminRecordRefund = (g: ShopProvider, r: Request, id: string) => asOwner(g, r, async (d, a) => {
  const body = await readJsonBody(r, MAX_SHOP_BODY_BYTES);
  return body.ok ? fromResult(await recordOrderRefund(ordersCtx(d), id, a.ctx.user.id, body.data)) : body.result;
});

// ------------------------------------------------------------------ owner: payment issues
export const handleAdminListIssues = (g: ShopProvider, r: Request, params: URLSearchParams) => asOwner(g, r, async (d) => fromResult(await listIssues(ordersCtx(d), params)));
export const handleAdminResolveIssue = (g: ShopProvider, r: Request, id: string) => asOwner(g, r, async (d) => {
  const body = await readJsonBody(r, MAX_SHOP_BODY_BYTES);
  return body.ok ? fromResult(await resolveIssue(ordersCtx(d), id, body.data)) : body.result;
});

// ------------------------------------------------------------------ webhook (signature-authenticated, no session)
async function readRawBody(request: Request, maxBytes: number): Promise<string | null> {
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (Number.isFinite(declared) && declared > maxBytes) return null;
  const reader = request.body?.getReader();
  if (!reader) return null;
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > maxBytes) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  return new TextDecoder().decode(Buffer.concat(chunks));
}

export async function handleWebhook(getDeps: ShopProvider, request: Request): Promise<ApiResult> {
  let deps: ShopDeps;
  try { deps = await getDeps(); } catch (err) { logFailure('configuration', err); return UNAVAILABLE(); }
  if (!deps.razorpay) return fail(503, 'payments_not_configured', 'Online payment is not available right now.');
  try {
    const raw = await readRawBody(request, MAX_WEBHOOK_BODY_BYTES); // the EXACT bytes the signature covers
    if (raw === null) return fail(413, 'payload_too_large', 'The request body is missing or too large.');
    const outcome = await processWebhook({ repo: deps.repo, razorpay: deps.razorpay, now: () => nowOf(deps), fetchImpl: deps.fetchImpl }, raw, request.headers.get('x-razorpay-signature'), request.headers.get('x-razorpay-event-id'));
    if (outcome === 'invalid_signature') return fail(400, 'invalid_signature', 'The request could not be verified.');
    if (outcome === 'bad_payload') return fail(400, 'bad_payload', 'The request could not be understood.');
    if (outcome === 'in_progress') return fail(409, 'event_in_progress', 'This event is being processed. It will be retried.', undefined, { 'Retry-After': '30' }); // non-2xx: Razorpay delivers again
    return json(200, { received: true, outcome });
  } catch (err) {
    logFailure('webhook', err);
    return fail(500, 'server_error', 'Something went wrong.'); // non-2xx => Razorpay retries; processing is idempotent
  }
}

// ------------------------------------------------------------------ expiry endpoint (CRON_SECRET-authenticated)
function bearerMatches(header: string | null, secret: string): boolean {
  const m = /^Bearer (.+)$/.exec(header ?? '');
  if (!m) return false;
  const a = Buffer.from(m[1]), b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
}
export async function handleExpireReservations(getDeps: ShopProvider, request: Request): Promise<ApiResult> {
  let deps: ShopDeps;
  try { deps = await getDeps(); } catch (err) { logFailure('configuration', err); return UNAVAILABLE(); }
  if (!deps.cronSecret) return fail(503, 'cron_not_configured', 'The scheduled job is not configured.'); // never "open by default"
  if (!bearerMatches(request.headers.get('authorization'), deps.cronSecret)) return fail(401, 'unauthenticated', 'Authentication required.');
  try {
    const reconcile = deps.razorpay ? expiryReconciler({ repo: deps.repo, razorpay: deps.razorpay, now: () => nowOf(deps), fetchImpl: deps.fetchImpl }) : undefined;
    const report = await runExpiry(deps.repo, nowOf(deps), { reconcile });
    return json(report.errors > 0 ? 503 : 200, { report });
  } catch (err) {
    logFailure('expiry', err);
    return fail(500, 'server_error', 'Something went wrong.');
  }
}
