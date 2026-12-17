/** Browser helpers for the shop pages. The CSRF token comes from the server page (or /api/auth/me); no secrets live here. */
import { CSRF_HEADER } from '@/lib/auth/constants';

export type ApiProblem = { field: string; reason: string };
export type ApiResult<T> = { ok: true; status: number; data: T } | { ok: false; status: number; code: string; message: string; problems: ApiProblem[] };

async function parse<T>(res: Response): Promise<ApiResult<T>> {
  const json: unknown = await res.json().catch(() => null);
  if (res.ok) return { ok: true, status: res.status, data: json as T };
  const e = (json as { error?: { code?: string; message?: string; problems?: ApiProblem[] } } | null)?.error;
  return { ok: false, status: res.status, code: e?.code ?? 'error', message: e?.message ?? 'Something went wrong. Please try again.', problems: e?.problems ?? [] };
}
const NETWORK: Extract<ApiResult<never>, { ok: false }> = { ok: false, status: 0, code: 'network', message: 'Network error. Check your connection and try again.', problems: [] };

export async function api<T>(method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, csrf: string | null, body?: unknown): Promise<ApiResult<T>> {
  try {
    const headers: Record<string, string> = {};
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (csrf) headers[CSRF_HEADER] = csrf;
    return await parse<T>(await fetch(url, { method, credentials: 'same-origin', cache: 'no-store', headers, body: body === undefined ? undefined : JSON.stringify(body) }));
  } catch {
    return NETWORK;
  }
}

/** The signed-in customer's CSRF token, or null when not signed in. */
export async function sessionCsrf(): Promise<string | null> {
  const r = await api<{ csrfToken: string }>('GET', '/api/auth/me', null);
  return r.ok ? r.data.csrfToken : null;
}

export const problemMap = (problems: ApiProblem[]): Record<string, string> => Object.fromEntries(problems.map((p) => [p.field, p.reason]).reverse());

// ---------------------------------------------------------------- Razorpay Checkout (browser SDK from Razorpay's own host)
type RzpHandlerResponse = { razorpay_order_id: string; razorpay_payment_id: string; razorpay_signature: string };
type RzpInstance = { open(): void; on(event: string, cb: () => void): void };
type RzpCtor = new (opts: Record<string, unknown>) => RzpInstance;
declare global { interface Window { Razorpay?: RzpCtor } }

function loadRazorpay(): Promise<RzpCtor> {
  if (window.Razorpay) return Promise.resolve(window.Razorpay);
  return new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = 'https://checkout.razorpay.com/v1/checkout.js';
    s.async = true;
    s.onload = () => (window.Razorpay ? resolve(window.Razorpay) : reject(new Error('razorpay unavailable')));
    s.onerror = () => reject(new Error('razorpay unavailable'));
    document.head.appendChild(s);
  });
}

export type PaymentParams = { keyId: string; razorpayOrderId: string; amountPaise: number; currency: 'INR' };
export type PayOutcome = 'paid' | 'refund' | 'dismissed' | 'failed' | 'unavailable';

/**
 * Opens Razorpay Checkout. The browser's "success" callback is NOT trusted by the shop: it only forwards the three values to
 * /api/payments/verify, where the server checks the signature. The outcome below is just for the message shown to the customer.
 */
export async function pay(opts: { orderId: string; orderNumber: string; payment: PaymentParams; csrf: string; prefill: { name: string; contact: string; email: string } }): Promise<PayOutcome> {
  let Rzp: RzpCtor;
  try { Rzp = await loadRazorpay(); } catch { return 'unavailable'; }
  return new Promise<PayOutcome>((resolve) => {
    const rzp = new Rzp({
      key: opts.payment.keyId, amount: opts.payment.amountPaise, currency: opts.payment.currency, order_id: opts.payment.razorpayOrderId,
      name: 'Unbox Love', description: 'Order ' + opts.orderNumber, prefill: opts.prefill, theme: { color: '#8C2F4B' },
      handler: async (r: RzpHandlerResponse) => {
        const v = await api('POST', '/api/payments/verify', opts.csrf, { orderId: opts.orderId, razorpayOrderId: r.razorpay_order_id, razorpayPaymentId: r.razorpay_payment_id, razorpaySignature: r.razorpay_signature });
        resolve(v.ok ? 'paid' : v.code === 'paid_after_expiry' ? 'refund' : 'failed');
      },
      modal: { ondismiss: () => resolve('dismissed') },
    });
    rzp.open();
  });
}
