/** Shared helpers for the shop suites: place orders through the REAL checkout service, sign payments independently. */
import { createHmac } from 'node:crypto';
import { checkout, type CheckoutCtx } from '../../../src/lib/shop/checkout';
import { RZP, checkoutBody, type shopWorld } from './shop-fixtures';
import type { OrderRecord } from '../../../src/lib/shop/types';

export type World = Awaited<ReturnType<typeof shopWorld>>;
export const hmac = (secret: string, data: string) => createHmac('sha256', secret).update(data).digest('hex');
let orderSeq = 0; // module-wide: order numbers must be unique across every ctx a test builds
export const checkoutCtx = (w: World): CheckoutCtx =>
  ({ repo: w.mem.repo, razorpay: w.deps.razorpay, shippingFeePaise: 0, now: w.now, newOrderNumber: () => `UL-FLOW${String(++orderSeq).padStart(6, '0')}`, fetchImpl: w.rzp.fetchImpl });

/** Puts `qty` of a product in a (fake) user's cart and checks out through the real service. Returns the stored order. */
export async function placeOrder(w: World, userId: string, productId: string, qty = 1, key?: string): Promise<OrderRecord> {
  await w.mem.repo.setCartLine(userId, productId, qty);
  const r = await checkout(checkoutCtx(w), { id: userId, name: 'Buyer', email: 'buyer@example.com' }, checkoutBody({ idempotencyKey: key ?? `flow-${userId}-${Math.random().toString(36).slice(2)}`.slice(0, 40).padEnd(20, 'x') }));
  if (!r.ok) throw new Error('placeOrder failed: ' + r.code);
  return (await w.mem.repo.findOrder(r.data.order.id))!;
}

/** The browser-callback body for `o`. With the world, the payment ALSO exists (captured, right amount) at the fake Razorpay, as it would for a real payment. */
export function signedCheckout(o: OrderRecord, paymentId = 'pay_FixturePay0001', w?: World) {
  if (w && !w.rzp.payments.has(paymentId)) w.rzp.addPayment({ id: paymentId, orderId: o.razorpayOrderId, amount: o.totalPaise });
  return {
    orderId: o.id, razorpayOrderId: o.razorpayOrderId!, razorpayPaymentId: paymentId, razorpaySignature: hmac(RZP.keySecret, `${o.razorpayOrderId}|${paymentId}`),
  };
}

export function webhookRequest(w: World, o: { event: string; paymentId?: string; rzpOrderId: string | null; amount: number; currency?: string }, opt: { eventId?: string | null; secret?: string; tamper?: boolean; register?: boolean; status?: string } = {}) {
  const paymentId = o.paymentId ?? 'pay_FixturePay0001';
  // The payment exists at the fake Razorpay exactly as the webhook describes it, unless the test registered it differently first.
  if (opt.register !== false && o.rzpOrderId && !w.rzp.payments.has(paymentId)) w.rzp.addPayment({ id: paymentId, orderId: o.rzpOrderId, amount: o.amount, currency: o.currency, status: opt.status });
  const raw = JSON.stringify({ event: o.event, payload: { payment: { entity: { id: o.paymentId ?? 'pay_FixturePay0001', order_id: o.rzpOrderId, amount: o.amount, currency: o.currency ?? 'INR' } } } });
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-razorpay-signature': hmac(opt.secret ?? RZP.webhookSecret, raw) };
  if (opt.eventId !== null) headers['x-razorpay-event-id'] = opt.eventId ?? 'evt_Fixture0001';
  return { raw, request: new Request('https://shop.example/api/payments/webhook', { method: 'POST', headers, body: opt.tamper ? raw.replace('"INR"', '"USD"') : raw }) };
}
