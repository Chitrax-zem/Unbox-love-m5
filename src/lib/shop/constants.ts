/** Milestone 5 constants (cart, checkout, orders, payments, reservation expiry). Pure: no framework imports. */

/** How long unpaid stock stays reserved. After this the expiry worker releases it. */
export const RESERVATION_MINUTES = 30;
export const RESERVATION_MS = RESERVATION_MINUTES * 60_000;

/** A claim to create the Razorpay order older than this is considered abandoned (the creating request died). */
export const PAYMENT_INIT_STALE_MS = 60_000;

export const MAX_LINE_QTY = 10;
export const MAX_CART_LINES = 20;
export const MAX_UNPAID_RESERVATIONS = 3;

export const ORDER_STATUSES = ['pending_payment', 'confirmed', 'processing', 'shipped', 'delivered', 'cancelled', 'expired'] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];
export const PAYMENT_STATUSES = ['pending', 'paid', 'failed'] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];
/** reserved = counted out of stock but unpaid; committed = paid, stock stays deducted; released = given back. */
export const STOCK_STATES = ['reserved', 'committed', 'released'] as const;
export type StockState = (typeof STOCK_STATES)[number];

/**
 * Statuses the OWNER may move an order to. `pending_payment` and `expired` are system-managed (payment
 * and the expiry worker); the owner can never touch them. Cancelling a PAID order does NOT return stock
 * automatically and does NOT refund (refunds are not part of this milestone) - see docs/ORDERS.md.
 */
export const ADMIN_TRANSITIONS: Readonly<Record<OrderStatus, readonly OrderStatus[]>> = {
  pending_payment: [],
  confirmed: ['processing', 'cancelled'],
  processing: ['shipped', 'cancelled'],
  shipped: ['delivered'],
  delivered: [],
  cancelled: [],
  expired: [],
};

export const IDEMPOTENCY_KEY_RE = /^[A-Za-z0-9_-]{16,64}$/;
export const MAX_SHOP_BODY_BYTES = 16 * 1024;
export const MAX_WEBHOOK_BODY_BYTES = 256 * 1024;
export const ORDERS_PAGE_SIZE = 10;
export const ADMIN_ORDERS_PAGE_SIZE = 20;
export const MAX_ORDERS_PAGE_SIZE = 50;
export const STANDARD_SHIPPING_PAISE = 25000;
export const FREE_SHIPPING_MIN_PAISE = 59900;
export const MAX_SHIPPING_PAISE = 1_000_000;

/** Expiry worker: orders handled per pass, and passes per run. */
export const EXPIRY_BATCH = 50;
export const EXPIRY_MAX_BATCHES = 20;

export const INDIAN_STATES = [
  'Andhra Pradesh', 'Arunachal Pradesh', 'Assam', 'Bihar', 'Chhattisgarh', 'Goa', 'Gujarat', 'Haryana', 'Himachal Pradesh',
  'Jharkhand', 'Karnataka', 'Kerala', 'Madhya Pradesh', 'Maharashtra', 'Manipur', 'Meghalaya', 'Mizoram', 'Nagaland', 'Odisha',
  'Punjab', 'Rajasthan', 'Sikkim', 'Tamil Nadu', 'Telangana', 'Tripura', 'Uttar Pradesh', 'Uttarakhand', 'West Bengal',
  'Andaman and Nicobar Islands', 'Chandigarh', 'Dadra and Nagar Haveli and Daman and Diu', 'Delhi', 'Jammu and Kashmir',
  'Ladakh', 'Lakshadweep', 'Puducherry',
] as const;

/** Per-user abuse limits for the two money-touching endpoints (shared MongoDB limiter, like login). */
export const SHOP_RATE_RULES = {
  checkoutUser: { name: 'checkout-user', limit: 15, windowMs: 10 * 60 * 1000 },
  verifyUser: { name: 'verify-user', limit: 40, windowMs: 10 * 60 * 1000 },
} as const;

/** How long one webhook delivery may hold the processing lease before another delivery may take it over. */
export const WEBHOOK_LEASE_MS = 120_000;
export const ADMIN_ISSUES_PAGE_SIZE = 20;
