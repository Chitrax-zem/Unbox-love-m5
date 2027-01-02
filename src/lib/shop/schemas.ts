/** Zod input schemas for the shop. All strict: unknown keys (a client-sent price, total, status...) are rejected, never ignored. */
import { couponCode } from './coupons';
import { carriers, waybillPattern } from './shipment';
import { z } from 'zod/v4';
import { isObjectIdString, problemsFrom, type Problem } from '../catalogue/schemas';
import { ADMIN_ORDERS_PAGE_SIZE, IDEMPOTENCY_KEY_RE, INDIAN_STATES, MAX_LINE_QTY, MAX_ORDERS_PAGE_SIZE, ORDER_STATUSES, ORDERS_PAGE_SIZE, PAYMENT_STATUSES, type OrderStatus, type PaymentStatus } from './constants';

type Parsed<T> = { ok: true; value: T } | { ok: false; problems: Problem[] };
const run = <T>(schema: z.ZodType<T>, data: unknown): Parsed<T> => {
  const r = schema.safeParse(data);
  return r.success ? { ok: true, value: r.data } : { ok: false, problems: problemsFrom(r.error) };
};

const objectId = z.string('must be text').regex(/^[0-9a-fA-F]{24}$/, 'must be a valid id').transform((s) => s.toLowerCase());
const text = (label: string, min: number, max: number) =>
  z.string(`${label} must be text`).trim().min(min, `must be at least ${min} characters`).max(max, `must be at most ${max} characters`)
    .refine((v) => !/[\u0000-\u001f<>]/.test(v), 'contains characters that are not allowed');

/** Indian mobile: accepts "98765 43210", "+91 98765-43210", "09876543210"; stores 10 digits. */
export function normalisePhone(raw: string): string {
  let d = raw.replace(/[\s-]/g, '');
  if (d.startsWith('+')) d = d.slice(1);
  if (d.length === 12 && d.startsWith('91')) d = d.slice(2);
  else if (d.length === 11 && d.startsWith('0')) d = d.slice(1);
  return d;
}
const phone = z.string('must be text').transform(normalisePhone).refine((v) => /^[6-9]\d{9}$/.test(v), 'must be a valid 10-digit Indian mobile number');

export const addressSchema = z.object({
  line1: text('line1', 5, 120).regex(/\p{L}/u, 'include a street, village or area name'),
  line2: text('line2', 0, 120).optional().default(''),
  city: text('city', 2, 60).regex(/\p{L}/u, 'include letters in the city or town'),
  state: z.enum(INDIAN_STATES, 'must be a valid Indian state or union territory'),
  pincode: z.string('must be text').trim().regex(/^[1-9]\d{5}$/, 'must be a valid 6-digit PIN code'),
}).strict();

// Card text may contain line breaks, never markup or invisible direction overrides.
const cardText = (max: number, multiline = false) => z.string().max(max * 2)
  .transform(s => s.replace(/\r\n?/g, '\n').trim())
  .pipe(z.string().max(max).refine(s =>
    !/[\u0000-\u0009\u000b-\u001f\u007f<>\u202a-\u202e\u2066-\u2069]/.test(s) &&
    (multiline ? s.split('\n').length <= 8 : !s.includes('\n')), 'use plain text with at most eight lines'));
const giftSchema = z.object({
  recipient: cardText(60).refine(s => s.length > 0, 'add a name for the card'),
  sender: cardText(60),
  message: cardText(240, true),
  wrap: z.enum(['standard', 'ribbon', 'kraft']),
  surprise: z.boolean(),
  hidePrices: z.boolean(),
}).strict().refine(g => !g.surprise || g.hidePrices, {
  path: ['hidePrices'], message: 'surprise gifts must omit prices',
});

export const checkoutSchema = z.object({
  idempotencyKey: z.string('must be text').regex(IDEMPOTENCY_KEY_RE, 'must be 16-64 letters, numbers, "-" or "_"'),
  name: text('name', 2, 80).regex(/\p{L}/u, 'include letters in the recipient name'),
  phone,
  address: addressSchema,
  gift: giftSchema.optional(),
  couponCode: couponCode.optional(),
  reviewedQuote: z.unknown().optional(),
}).strict();
export type CheckoutInput = z.infer<typeof checkoutSchema>;
export const parseCheckoutInput = (d: unknown) => run(checkoutSchema, d);

const quantity = z.number('must be a number').int('must be a whole number').min(1, 'must be at least 1').max(MAX_LINE_QTY, `must be at most ${MAX_LINE_QTY}`);
export const parseAddToCart = (d: unknown) => run(z.object({ productId: objectId, quantity }).strict(), d);
export const parseSetQuantity = (d: unknown) => run(z.object({ quantity }).strict(), d);

const razorpayId = (prefix: string) => z.string('must be text').regex(new RegExp(`^${prefix}_[A-Za-z0-9]{6,40}$`), 'is not valid');
export const parseVerifyPayment = (d: unknown) => run(z.object({
  orderId: objectId,
  razorpayOrderId: razorpayId('order'),
  razorpayPaymentId: razorpayId('pay'),
  razorpaySignature: z.string('must be text').regex(/^[0-9a-fA-F]{64}$/, 'is not valid'),
}).strict(), d);

export const parseStatusUpdate = (d: unknown) => run(z.object({
  status: z.enum(ORDER_STATUSES, 'is not a valid status'),
  shipment: z.object({
    carrier: z.enum(carriers),
    waybill: z.string().trim().regex(waybillPattern, 'Use 4–40 letters, numbers or hyphens.'),
  }).strict().optional(),
  note: text('note', 0, 200).optional().default(''),
}).strict().refine(v => !v.shipment || v.status === 'shipped',
  { path: ['shipment'], message: 'Tracking can only be added when shipping an order.' }), d);

const intParam = (v: string | null, def: number, min: number, max: number): number | null => {
  if (v === null) return def;
  if (!/^\d{1,6}$/.test(v)) return null;
  const n = Number(v);
  return n >= min && n <= max ? n : null;
};
export type OrderListParams = { orderNumber?: string; page: number; limit: number; status?: OrderStatus; paymentStatus?: PaymentStatus; refundRequired?: boolean; restockStatus?: 'pending_approval' | 'restocked'; search?: string };

export function parseOrderListQuery(params: URLSearchParams, admin: boolean): Parsed<OrderListParams> {
  const problems: Problem[] = [];
  const page = intParam(params.get('page'), 1, 1, 1000);
  const limit = intParam(params.get('limit'), admin ? ADMIN_ORDERS_PAGE_SIZE : ORDERS_PAGE_SIZE, 1, MAX_ORDERS_PAGE_SIZE);
  if (page === null) problems.push({ field: 'page', reason: 'must be a whole number from 1 to 1000' });
  if (limit === null) problems.push({ field: 'limit', reason: `must be a whole number from 1 to ${MAX_ORDERS_PAGE_SIZE}` });
  const out: OrderListParams = { page: page ?? 1, limit: limit ?? ORDERS_PAGE_SIZE };
  if (!admin && params.has('orderNumber')) {
    const numbers = params.getAll('orderNumber');
    const number = numbers[0].trim().toUpperCase();
    if (numbers.length !== 1 || !/^UL-[A-Z0-9]{4,12}$/.test(number)) {
      problems.push({ field: 'orderNumber', reason: 'must be a single complete order number' });
    } else out.orderNumber = number;
  }
  if (admin) {
    const status = params.get('status');
    if (status !== null && status !== '') (ORDER_STATUSES as readonly string[]).includes(status) ? (out.status = status as OrderStatus) : problems.push({ field: 'status', reason: 'is not a valid status' });
    const pay = params.get('paymentStatus');
    if (pay !== null && pay !== '') (PAYMENT_STATUSES as readonly string[]).includes(pay) ? (out.paymentStatus = pay as PaymentStatus) : problems.push({ field: 'paymentStatus', reason: 'is not a valid payment status' });
    const restock = params.get('restockStatus');
    if (restock === 'pending_approval' || restock === 'restocked') out.restockStatus = restock;
    else if (restock) problems.push({ field: 'restockStatus', reason: 'must be pending_approval or restocked' });
    const refund = params.get('refundRequired');
    if (refund === 'true') out.refundRequired = true;
    else if (refund !== null && refund !== '' && refund !== 'false') problems.push({ field: 'refundRequired', reason: 'must be true or false' });
    const q = (params.get('q') ?? '').trim();
    if (q.length > 40) problems.push({ field: 'q', reason: 'must be at most 40 characters' });
    else if (q) out.search = q.toUpperCase();
  }
  return problems.length ? { ok: false, problems } : { ok: true, value: out };
}

export const normaliseOrderId = (id: string): string | null => (isObjectIdString(id) ? id.toLowerCase() : null);

export const parseRestockApproval = (d: unknown) => run(z.object({
  note: text('note', 0, 200).optional().default(''),
}).strict(), d);

export const parseRefundRecord = (d: unknown) => run(z.object({
  reference: text('reference', 1, 100),
  note: text('note', 0, 200).optional().default(''),
}).strict(), d);

export const parseIssueResolution = (d: unknown) => run(z.object({
  note: text('note', 1, 300),
}).strict(), d);
