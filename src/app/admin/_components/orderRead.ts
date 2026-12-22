'use server';

import { normalisePhone } from '@/lib/shop/schemas';
import { requireOwnerPage } from '@/server/admin/guard';
import { Order } from '@/server/models/order';

type Sales = { orders: number; units: number; salesPaise: number; shippingPaise: number };

export async function recentSales(): Promise<Sales | null> {
  const owner = await requireOwnerPage();
  if (!owner.ok) return null;
  const now = Date.now();
  try {
    const [row] = await Order.aggregate<Sales>([
      { $match: {
        createdAt: { $gte: new Date(now - 30 * 86400000), $lte: new Date(now) },
        paymentStatus: 'paid', status: { $in: ['confirmed', 'processing', 'shipped', 'delivered'] },
        refundRequired: { $ne: true }, refundStatus: { $nin: ['pending', 'refunded'] },
      } },
      { $group: {
        _id: null, orders: { $sum: 1 }, units: { $sum: { $sum: '$items.quantity' } },
        salesPaise: { $sum: '$subtotalPaise' }, shippingPaise: { $sum: '$shippingPaise' },
      } },
    ]).option({ maxTimeMS: 3000 });
    return row ?? { orders: 0, units: 0, salesPaise: 0, shippingPaise: 0 };
  } catch {
    return null;
  }
}

type Match = { id: string; number: string; name: string; status: string; date: string };
type Results = { error: string } | { items: Match[]; more: boolean };

// Customer details travel in the action body only. Return just enough to choose an order.
export async function findCustomerOrders(input: string): Promise<Results> {
  const owner = await requireOwnerPage();
  if (!owner.ok) return { error: 'Owner access required.' };
  const term = typeof input === 'string' ? input.trim() : '';
  if (term.length < 3 || term.length > 100) return { error: 'Enter 3 to 100 characters.' };
  const phone = normalisePhone(term.replace(/[()]/g, ''));
  const escaped = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const match = /^\d+$/.test(phone)
    ? { 'customer.phone': phone }
    : term.includes('@')
      ? { 'customer.email': { $regex: '^' + escaped + '$', $options: 'i' } }
      : { 'customer.name': { $regex: '^' + escaped, $options: 'i' } };
  try {
    const rows = await Order.find(match)
      .select('orderNumber customer.name status createdAt')
      .sort({ createdAt: -1, _id: -1 }).limit(11).maxTimeMS(3000).lean();
    return {
      items: rows.slice(0, 10).map(row => ({
        id: String(row._id), number: row.orderNumber, name: row.customer?.name ?? '',
        status: row.status.replace(/_/g, ' '),
        date: row.createdAt.toLocaleDateString('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' }),
      })),
      more: rows.length > 10,
    };
  } catch {
    return { error: 'Customer search is unavailable. Please try again.' };
  }
}
