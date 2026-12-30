'use server';

import { normalisePhone } from '@/lib/shop/schemas';
import { requireOwnerPage } from '@/server/admin/guard';
import { Order } from '@/server/models/order';
import { User } from '@/server/models/user';
import { Product } from '@/server/models/product';
import { LOW_STOCK_THRESHOLD } from '@/lib/catalogue/constants';
import { reportingWindow, summarizeSales, type Period, type SalesRows, type WindowDates } from '@/lib/admin/insights';

const limit = { maxTimeMS: 3000 };

const paid = {
  paymentStatus: 'paid', status: { $in: ['confirmed', 'processing', 'shipped', 'delivered'] },
  refundRequired: { $ne: true }, refundStatus: { $nin: ['pending', 'refunded'] },
};

async function quietProducts(w: WindowDates) {
  return Product.aggregate<{name:string; sku:string; stock:number}>([
    { $match: { status:'published', stock:{$gt:0}, createdAt:{$lte:w.start} } },
    { $sort: {stock:-1,_id:1} },
    { $lookup: {
      from:Order.collection.name, localField:'_id', foreignField:'items.productId',
      pipeline:[{$match:{...paid,createdAt:{$gte:w.start,$lte:w.now}}},{$limit:1},{$project:{_id:1}}],
      as:'sales',
    } },
    { $match: {'sales.0':{$exists:false}} }, { $limit:5 },
    { $project:{_id:0,name:1,sku:1,stock:1} },
  ]).option(limit);
}

async function exceptions(w:WindowDates) {
  const pending = {$and:[{$ne:['$refundStatus','refunded']},{$or:[
    {$eq:['$refundRequired',true]},{$eq:['$refundStatus','pending']},
  ]}]};
  const recorded = {$eq:['$refundStatus','refunded']};
  return Order.aggregate<import('@/lib/admin/insights').ExceptionDay>([
    {$match:{createdAt:{$gte:w.start,$lte:w.now},$or:[
      {status:'cancelled'},{refundRequired:true},{refundStatus:{$in:['pending','refunded']}},
    ]}},
    {$group:{
      _id:{$dateToString:{date:'$createdAt',format:'%Y-%m-%d',timezone:'Asia/Kolkata'}},
      cancelled:{$sum:{$cond:[{$eq:['$status','cancelled']},1,0]}},
      pending:{$sum:{$cond:[pending,1,0]}},
      recorded:{$sum:{$cond:[recorded,1,0]}},
      recordedPaise:{$sum:{$cond:[recorded,'$totalPaise',0]}},
    }},
  ]).option(limit);
}

async function paidSales(w: WindowDates) {
  const since = (start: Date) => ({ $sum: { $cond: [{ $gte: ['$createdAt', start] }, '$subtotalPaise', 0] } });
  const current = { $match: { createdAt: { $gte: w.start } } };
  // Group order totals before unwinding items. Each order contributes shipping only once.
  const [rows] = await Order.aggregate<SalesRows>([
    { $match: {
      createdAt: { $gte: new Date(Math.min(w.month.getTime(), w.previous.getTime())), $lte: w.now },
      ...paid,
    } },
    { $sort: { createdAt: -1 } },
    { $project: { createdAt: 1, shippingPaise: 1,
      subtotalPaise: { $subtract: ['$subtotalPaise', { $ifNull: ['$coupon.productOffPaise', 0] }] },
      'items.quantity': 1, 'items.productId': 1, 'items.sku': 1, 'items.name': 1, 'items.lineTotalPaise': 1 } },
    { $facet: {
      daily: [current, { $group: {
        _id: { $dateToString: { date: '$createdAt', format: '%Y-%m-%d', timezone: 'Asia/Kolkata' } },
        orders: { $sum: 1 }, units: { $sum: { $sum: '$items.quantity' } },
        salesPaise: { $sum: '$subtotalPaise' }, shippingPaise: { $sum: '$shippingPaise' },
      } }],
      previous: [
        { $match: { createdAt: { $gte: w.previous, $lte: w.previousEnd } } },
        { $group: { _id: null, salesPaise: { $sum: '$subtotalPaise' } } },
      ],
      calendar: [{ $group: { _id: null, today: since(w.today), week: since(w.week), month: since(w.month) } }],
      leaders: [current, { $unwind: '$items' },
        { $group: {
          _id: '$items.productId', name: { $first: '$items.name' }, sku: { $first: '$items.sku' },
          units: { $sum: '$items.quantity' }, salesPaise: { $sum: '$items.lineTotalPaise' },
        } },
        { $sort: { units: -1, salesPaise: -1, _id: 1 } }, { $limit: 5 }, { $project: { _id: 0 } },
      ],
    } },
  ]).option(limit);
  return summarizeSales(w, rows);
}

async function registrations(w: WindowDates) {
  // Count accounts by registration time. No customer names or contact details leave MongoDB.
  const [counts] = await User.aggregate<{ current: number; previous: number }>([
    { $match: { role: 'customer', createdAt: { $gte: w.previous, $lte: w.now } } },
    { $group: { _id: null,
      current: { $sum: { $cond: [{ $gte: ['$createdAt', w.start] }, 1, 0] } },
      previous: { $sum: { $cond: [{ $lte: ['$createdAt', w.previousEnd] }, 1, 0] } },
    } },
  ]).option(limit);
  return { current: counts?.current ?? 0, previous: counts?.previous ?? 0 };
}

async function queueCounts() {
  const rows = await Order.aggregate<{ _id: string; count: number }>([
    { $match: { status: { $in: ['confirmed', 'processing', 'shipped', 'delivered', 'pending_payment'] } } },
    { $group: { _id: '$status', count: { $sum: 1 } } },
  ]).option(limit);
  return Object.fromEntries(rows.map(row => [row._id, row.count])) as Record<string, number>;
}

async function restockList() {
  const products = await Product.find({ status: { $ne: 'archived' }, stock: { $lte: LOW_STOCK_THRESHOLD } })
    .select('name sku stock').sort({ stock: 1, _id: 1 }).limit(3).maxTimeMS(limit.maxTimeMS).lean();
  return products.map(p => ({ id: String(p._id), name: p.name, sku: p.sku, stock: p.stock }));
}

export async function ownerInsights(days: Period) {
  const owner = await requireOwnerPage();
  if (!owner.ok || ![7, 30, 90].includes(days)) return null;
  const w = reportingWindow(days, new Date());
  // Independent fallbacks distinguish a failed query from a confirmed zero.
  const [sales, customers, issues, quiet, queues, restock] = await Promise.all([
    paidSales(w).catch(() => null), registrations(w).catch(() => null),
    exceptions(w).catch(() => null), quietProducts(w).catch(() => null),
    queueCounts().catch(() => null), restockList().catch(() => null),
  ]);
  return { sales, customers, queues, restock, issues, quiet,
    asOf: w.now.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', dateStyle: 'medium', timeStyle: 'short' }) };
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
