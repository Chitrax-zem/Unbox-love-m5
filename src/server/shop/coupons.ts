import mongoose, { type ClientSession, Types } from 'mongoose';
import { Order } from '../models/order';
import { calculateOffer, expires, type AppliedCoupon, type Campaign, type CouponRepo, type Performance } from '@/lib/shop/coupons';
import type { OrderDraft } from '@/lib/shop/types';

type Doc = Campaign & { _id: string; createdAt: Date; expiresAt: Date; reservations?: number };
const campaigns = () => mongoose.connection.db!.collection<Doc>('coupons');

// Count paid orders and active stock holds. Releasing an unpaid hold restores eligibility.
export async function usage(userId: string, c: Pick<Campaign, 'firstOnly' | 'code'>, session?: ClientSession) {
  const query = Order.countDocuments({
    userId: new Types.ObjectId(userId),
    $or: [{ stockState: 'reserved' }, { paymentStatus: 'paid' }],
    ...(!c.firstOnly ? { 'coupon.code': c.code } : {}),
  });
  if (session) query.session(session);
  return query.exec();
}

export const coupons: CouponRepo = {
  async quote(userId, code, totals, now) {
    const c = await campaigns().findOne({ _id: code, active: true });
    return calculateOffer(c, totals, now, c ? await usage(userId, c) : 0);
  },
  async manage(input, now) {
    if (input.action === 'toggle') {
      const result = await campaigns().updateOne({ _id: input.code, expiresAt: { $gt: now } }, { $set: { active: input.active } });
      return result.matchedCount === 1;
    }
    const { action, ...terms } = input;
    try {
      await campaigns().insertOne({ ...terms, _id: input.code, active: true, createdAt: now, expiresAt: new Date(expires(input.through)) });
      return true;
    } catch (e) {
      if ((e as { code?: number }).code === 11000) return false;
      throw e;
    }
  },
};

export async function stillEligible(userId: string, c: AppliedCoupon, session: ClientSession) {
  return (await usage(userId, c, session)) < (c.firstOnly ? 1 : c.limit);
}

// The same transaction consumes the versioned cart. Writing the campaign serializes a concurrent pause.
export async function reserveCoupon(d: OrderDraft, session: ClientSession) {
  if (!d.coupon) return true;
  const now = new Date();
  const c = await campaigns().findOneAndUpdate(
    { _id: d.coupon.code, active: true, expiresAt: { $gt: now } },
    { $inc: { reservations: 1 } }, { session, includeResultMetadata: false },
  );
  if (!c) return false;
  const shippingPaise = d.shippingPaise + d.coupon.shippingOffPaise;
  const t = { subtotalPaise: d.subtotalPaise, shippingPaise, totalPaise: d.subtotalPaise + shippingPaise };
  const offer = calculateOffer(c, t, now, await usage(d.userId, c, session));
  return offer.ok && offer.coupon.productOffPaise === d.coupon.productOffPaise &&
    offer.coupon.shippingOffPaise === d.coupon.shippingOffPaise && offer.totals.totalPaise === d.totalPaise;
}

export async function performanceRows(): Promise<Performance[]> {
  const docs = await campaigns().find().sort({ createdAt: -1 }).toArray();
  if (!docs.length) return [];
  const stats = await Order.aggregate<{ _id: string; orders: number; paidPaise: number; savingsPaise: number }>([
    { $match: { 'coupon.code': { $exists: true }, paymentStatus: 'paid',
      status: { $in: ['confirmed','processing','shipped','delivered'] },
      refundRequired: { $ne: true }, refundStatus: { $nin: ['pending','refunded'] } } },
    { $group: { _id: '$coupon.code', orders: { $sum: 1 }, paidPaise: { $sum: '$totalPaise' },
      savingsPaise: { $sum: { $add: ['$coupon.productOffPaise', '$coupon.shippingOffPaise'] } } } },
  ]);
  const byCode = new Map(stats.map(s => [s._id, s]));
  return docs.map(({ code, kind, value, minimumPaise, through, firstOnly, limit, active }) => {
    const s = byCode.get(code);
    return { code, kind, value, minimumPaise, through, firstOnly, limit, active, orders: s?.orders ?? 0,
      paidPaise: s?.paidPaise ?? 0, savingsPaise: s?.savingsPaise ?? 0 };
  });
}
