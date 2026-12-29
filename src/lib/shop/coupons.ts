import { z } from 'zod/v4';
import type { Totals } from './pricing';

export const couponCode = z.string().trim().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{2,23}$/).toUpperCase();
export const quoteInput = z.strictObject({ code: couponCode, reviewedQuote: z.unknown() });
export const createCoupon = z.strictObject({
  action: z.literal('create'), code: couponCode,
  kind: z.enum(['percent', 'fixed', 'delivery']),
  value: z.number().int().min(0).max(99999999999),
  minimumPaise: z.number().int().min(0).max(99999999999),
  through: z.iso.date(), firstOnly: z.boolean(), limit: z.number().int().min(1).max(100),
}).refine(c => c.kind === 'delivery' ? c.value === 0 :
  c.value > 0 && (c.kind !== 'percent' || c.value <= 100));
export const couponCommand = z.union([createCoupon, z.strictObject({
  action: z.literal('toggle'), code: couponCode, active: z.boolean(),
})]);
export type Command = z.infer<typeof couponCommand>;
export type Campaign = Omit<z.infer<typeof createCoupon>, 'action'> & { active: boolean };
export type Performance = Campaign & { orders: number; paidPaise: number; savingsPaise: number };
export type AppliedCoupon = Pick<Campaign, 'code' | 'firstOnly' | 'limit'> & {
  productOffPaise: number; shippingOffPaise: number;
};
export type Offer = { ok: false; message: string } | { ok: true; coupon: AppliedCoupon; totals: Totals };
export interface CouponRepo {
  quote(userId: string, code: string, totals: Totals, now: Date): Promise<Offer>;
  manage(input: Command, now: Date): Promise<boolean>;
}

// Inclusive calendar day in India. Persist the terms so a placed order never needs repricing.
export const expires = (day: string) => Date.parse(day + 'T00:00:00+05:30') + 86400000;

export function calculateOffer(c: Campaign | null, t: Totals, now: Date, uses: number): Offer {
  if (!c?.active || !(expires(c.through) > now.getTime())) return { ok: false, message: 'This code is unavailable or expired.' };
  if (uses >= (c.firstOnly ? 1 : c.limit)) return { ok: false, message: c.firstOnly
    ? 'This offer is for a first order only. Check any pending orders.'
    : 'You’ve reached the limit for this code, including pending orders.' };
  if (t.subtotalPaise < c.minimumPaise) return { ok: false, message: 'Spend at least ₹' + (c.minimumPaise / 100).toFixed(2) + ' before delivery to use this code.' };
  const productOffPaise = c.kind === 'percent' ? Number(BigInt(t.subtotalPaise) * BigInt(c.value) / 100n)
    : c.kind === 'fixed' ? Math.min(c.value, t.subtotalPaise) : 0;
  const shippingOffPaise = c.kind === 'delivery' ? t.shippingPaise : 0;
  const totalPaise = t.totalPaise - productOffPaise - shippingOffPaise;
  if (totalPaise === t.totalPaise) return { ok: false, message: c.kind === 'delivery' ? 'Delivery is already free.' : 'This code gives no savings on this cart.' };
  if (totalPaise < 100) return { ok: false, message: 'Choose another code or add items. The payable total must be at least ₹1.' };
  return { ok: true, coupon: { code: c.code, firstOnly: c.firstOnly, limit: c.limit, productOffPaise, shippingOffPaise },
    totals: { subtotalPaise: t.subtotalPaise, shippingPaise: t.shippingPaise - shippingOffPaise, totalPaise } };
}

export function couponFields(c: AppliedCoupon) {
  return { couponCode: c.code, productOffPaise: c.productOffPaise, shippingOffPaise: c.shippingOffPaise };
}
