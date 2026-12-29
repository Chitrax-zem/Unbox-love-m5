import { shipmentInfo } from './shipment';
import { checkRefundEvidence, type RefundEvidenceReader } from './refund-evidence';
/** Order reads (customer and owner), DTOs, and the owner's status transitions. */
import { ADMIN_TRANSITIONS, type OrderStatus } from './constants';
import { buildPagination, type Pagination } from '../admin/pagination';
import { StockRestoreError } from './errors';
import { conflict, done, invalid, notFound, type Result } from './result';
import { normaliseOrderId, parseOrderListQuery, parseStatusUpdate, parseRestockApproval, parseRefundRecord } from './schemas';
import type { OrderItem, OrderRecord, ShopRepo } from './types';

export type CustomerRefund = {
  status: 'not_required' | 'pending' | 'recorded' | 'review_required';
  recordedAt: string | null;
};

export type CustomerOrder = {
  shipment?: ReturnType<typeof shipmentInfo>;
  refund: CustomerRefund;
  id: string; orderNumber: string; status: OrderStatus; paymentStatus: OrderRecord['paymentStatus'];
  gift?: OrderRecord['gift'];
  coupon?: OrderRecord['coupon'];
  items: OrderItem[]; subtotalPaise: number; shippingPaise: number; totalPaise: number;
  customer: { name: string; phone: string }; address: OrderRecord['address'];
  history: { status: OrderStatus; at: string }[]; createdAt: string; paidAt: string | null;
  /** Only while unpaid: when the held stock is released. */
  reservationExpiresAt: string | null; canPay: boolean; canResumePayment: boolean;
};
export type AdminOrder = Omit<CustomerOrder, 'history'> & {
  userId: string; customer: { name: string; phone: string; email: string };
  stockState: OrderRecord['stockState']; refundRequired: boolean; restockStatus: OrderRecord['restockStatus']; refundStatus: OrderRecord['refundStatus'];
  restockApprovedAt: string | null; restockApprovedBy: string | null; restockNote: string;
  refundRecordedAt: string | null; refundRecordedBy: string | null; refundReference: string | null; refundNote: string;
  razorpayOrderId: string | null; razorpayPaymentId: string | null;
  history: { status: OrderStatus; at: string; by: string; note: string }[]; allowedTransitions: OrderStatus[];
};

const iso = (d: Date | null) => (d ? d.toISOString() : null);
export const canResumePayment = (o: OrderRecord, now: Date) =>
  o.status === 'pending_payment' &&
  o.stockState === 'reserved' &&
  o.paymentStatus !== 'paid' &&
  o.reservationExpiresAt.getTime() > now.getTime();

export const isPayable = (o: OrderRecord, now: Date) =>
  o.status === 'pending_payment' && o.stockState === 'reserved' && o.paymentStatus !== 'paid' && o.razorpayOrderId !== null && o.reservationExpiresAt.getTime() > now.getTime();

function customerRefund(o: OrderRecord): CustomerRefund {
  const review: CustomerRefund = {
    status: 'review_required', recordedAt: null,
  };

  const hasRecord = o.refundRecordedAt != null ||
    o.refundReference != null ||
    o.refundRecordedBy != null;

  if (o.refundStatus === 'refunded') {
    if (o.paymentStatus !== 'paid' ||
        o.refundRequired !== false ||
        !(o.refundRecordedAt instanceof Date) ||
        !Number.isFinite(o.refundRecordedAt.getTime())) {
      return review;
    }

    return {
      status: 'recorded',
      recordedAt: o.refundRecordedAt.toISOString(),
    };
  }

  if (hasRecord) return review;

  if (o.refundRequired === true) {
    if (o.paymentStatus !== 'paid') return review;

    if (o.refundStatus === 'pending' ||
        o.refundStatus === 'not_required' ||
        o.refundStatus == null) {
      return { status: 'pending', recordedAt: null };
    }

    return review;
  }

  if (o.refundStatus === 'pending') return review;

  if (o.refundRequired === false &&
      (o.refundStatus === 'not_required' ||
       o.refundStatus == null)) {
    return { status: 'not_required', recordedAt: null };
  }

  return review;
}

export function toCustomerOrder(o: OrderRecord, now: Date): CustomerOrder {
  return {
    ...(o.status === 'shipped' || o.status === 'delivered' ? { shipment: shipmentInfo(o.shipment) } : {}),
    refund: customerRefund(o), id: o.id, orderNumber: o.orderNumber, status: o.status, paymentStatus: o.paymentStatus, items: o.items,
    ...(o.coupon && { coupon: o.coupon }), subtotalPaise: o.subtotalPaise, shippingPaise: o.shippingPaise, totalPaise: o.totalPaise,
    ...(o.gift && { gift: { ...o.gift } }),
    customer: { name: o.customer.name, phone: o.customer.phone }, address: o.address,
    history: o.history.map((h) => ({ status: h.status, at: h.at.toISOString() })), createdAt: o.createdAt.toISOString(), paidAt: iso(o.paidAt),
    reservationExpiresAt: o.status === 'pending_payment' ? o.reservationExpiresAt.toISOString() : null, canPay: isPayable(o, now), canResumePayment: canResumePayment(o, now),
  };
}
export function toAdminOrder(o: OrderRecord, now: Date): AdminOrder {
  const c = toCustomerOrder(o, now);
  return {
    ...c, userId: o.userId, customer: o.customer, stockState: o.stockState, refundRequired: o.refundRequired,
    restockStatus: o.restockStatus, refundStatus: o.refundStatus, restockApprovedAt: iso(o.restockApprovedAt), restockApprovedBy: o.restockApprovedBy, restockNote: o.restockNote,
    refundRecordedAt: iso(o.refundRecordedAt), refundRecordedBy: o.refundRecordedBy, refundReference: o.refundReference, refundNote: o.refundNote,
    razorpayOrderId: o.razorpayOrderId, razorpayPaymentId: o.razorpayPaymentId,
    history: o.history.map((h) => ({ status: h.status, at: h.at.toISOString(), by: h.by, note: h.note })),
    allowedTransitions: [...ADMIN_TRANSITIONS[o.status]],
  };
}

export type OrdersCtx = { repo: ShopRepo; now: () => Date; refundEvidenceReader?: RefundEvidenceReader };

/** Customers only ever query with their OWN user id; another customer's order is a plain 404 (no existence leak). */
export async function listMyOrders(ctx: OrdersCtx, userId: string, params: URLSearchParams): Promise<Result<{ items: CustomerOrder[]; pagination: Pagination }>> {
  const q = parseOrderListQuery(params, false);
  if (!q.ok) return invalid(q.problems, 'invalid_query', 'One or more query parameters are invalid.');
  const { items, total } = await ctx.repo.listOrders({ userId, orderNumber: q.value.orderNumber, skip: (q.value.page - 1) * q.value.limit, limit: q.value.limit });
  const now = ctx.now();
  return done({ items: items.map((o) => toCustomerOrder(o, now)), pagination: buildPagination(q.value.page, q.value.limit, total) });
}
export async function getMyOrder(ctx: OrdersCtx, userId: string, rawId: string): Promise<Result<{ order: CustomerOrder }>> {
  const id = normaliseOrderId(rawId);
  if (!id) return notFound();
  const o = await ctx.repo.findOrderForUser(id, userId);
  return o ? done({ order: toCustomerOrder(o, ctx.now()) }) : notFound();
}

export async function listAllOrders(ctx: OrdersCtx, params: URLSearchParams): Promise<Result<{ items: AdminOrder[]; pagination: Pagination }>> {
  const q = parseOrderListQuery(params, true);
  if (!q.ok) return invalid(q.problems, 'invalid_query', 'One or more query parameters are invalid.');
  const { page, limit, ...filters } = q.value;
  const { items, total } = await ctx.repo.listOrders({ ...filters, skip: (page - 1) * limit, limit });
  const now = ctx.now();
  return done({ items: items.map((o) => toAdminOrder(o, now)), pagination: buildPagination(page, limit, total) });
}
export async function getAnyOrder(ctx: OrdersCtx, rawId: string): Promise<Result<{ order: AdminOrder }>> {
  const id = normaliseOrderId(rawId);
  if (!id) return notFound();
  const o = await ctx.repo.findOrder(id);
  return o ? done({ order: toAdminOrder(o, ctx.now()) }) : notFound();
}

/** Owner status change: only the permitted transition table, applied conditionally on the status we validated against. */
export async function updateOrderStatus(ctx: OrdersCtx, rawId: string, input: unknown): Promise<Result<{ order: AdminOrder }>> {
  const id = normaliseOrderId(rawId);
  if (!id) return notFound();
  const p = parseStatusUpdate(input);
  if (!p.ok) return invalid(p.problems);
  const current = await ctx.repo.findOrder(id);
  if (!current) return notFound();
  if (!ADMIN_TRANSITIONS[current.status].includes(p.value.status)) {
    return conflict('invalid_transition', `An order that is "${current.status}" cannot be changed to "${p.value.status}".`);
  }
  const now = ctx.now();
  if (p.value.status === 'cancelled' && current.paymentStatus !== 'paid') {
    return conflict('paid_order_required', 'Only a paid order can be cancelled through this owner workflow.');
  }
  const updated = await ctx.repo.transitionOrder({ orderId: id, from: [current.status], to: p.value.status, shipment: p.value.shipment, note: p.value.note, now });
  if (!updated) return conflict('order_changed', 'This order was changed by someone else. Reload and try again.');
  return done({ order: toAdminOrder(updated, now) });
}


/** Owner approves stock restoration separately from cancellation; repository guarantees atomicity and idempotency. */
export async function approveOrderRestock(ctx: OrdersCtx, rawId: string, ownerId: string, input: unknown): Promise<Result<{ order: AdminOrder }>> {
  const id = normaliseOrderId(rawId);
  if (!id) return notFound();
  const p = parseRestockApproval(input);
  if (!p.ok) return invalid(p.problems);
  const current = await ctx.repo.findOrder(id);
  if (!current) return notFound();
  if (current.status !== 'cancelled' || current.paymentStatus !== 'paid' || current.stockState !== 'committed' || current.restockStatus !== 'pending_approval') {
    return conflict('restock_not_pending', 'This order is not waiting for restock approval.');
  }
  const now = ctx.now();
  let updated: OrderRecord | null;
  try {
    updated = await ctx.repo.approveOrderRestock({ orderId: id, ownerId, note: p.value.note, now });
  } catch (err) {
    // The repository rolled the whole approval back (order unchanged, no unit credited). Say so instead of a generic 500.
    if (err instanceof StockRestoreError) return conflict('restock_product_missing', 'A product in this order no longer exists, so its stock cannot be restored. Nothing was changed.');
    throw err;
  }
  if (!updated) return conflict('order_changed', 'This order was changed by someone else. Reload and try again.');
  return done({ order: toAdminOrder(updated, now) });
}

/** Records a refund only after the owner has actually completed it in Razorpay. */
export async function recordOrderRefund(ctx: OrdersCtx, rawId: string, ownerId: string, input: unknown): Promise<Result<{ order: AdminOrder }>> {
  const id = normaliseOrderId(rawId);
  if (!id) return notFound();
  const p = parseRefundRecord(input);
  if (!p.ok) return invalid(p.problems);
  const current = await ctx.repo.findOrder(id);
  if (!current) return notFound();
  if (current.paymentStatus !== 'paid' || !current.refundRequired || current.refundStatus !== 'pending' || !current.razorpayPaymentId) {
    return conflict('refund_not_pending', 'This order is not waiting for a refund to be recorded.');
  }
  const now = ctx.now();
  const evidence = await checkRefundEvidence(
    {
      refundId: p.value.reference,
      paymentId: current.razorpayPaymentId,
      amountPaise: current.totalPaise,
    },
    ctx.refundEvidenceReader,
  );

  if (!evidence.ok) {
    return conflict(
      evidence.code,
      'Refund completion could not be verified. The refund remains pending.',
    );
  }

  const latest = await ctx.repo.findOrder(id);

  if (
    !latest ||
    latest.paymentStatus !== 'paid' ||
    !latest.refundRequired ||
    latest.refundStatus !== 'pending' ||
    latest.razorpayPaymentId !== current.razorpayPaymentId ||
    latest.totalPaise !== current.totalPaise
  ) {
    return conflict(
      'order_changed',
      'The order changed during refund verification. Reload and try again.',
    );
  }

  const updated = await ctx.repo.recordOrderRefund({ orderId: id, ownerId, reference: evidence.refundId, note: p.value.note, now: ctx.now(), expectedPaymentId: current.razorpayPaymentId, expectedAmountPaise: evidence.amountPaise });
  if (!updated) return conflict('order_changed', 'This order was changed by someone else. Reload and try again.');
  return done({ order: toAdminOrder(updated, now) });
}
