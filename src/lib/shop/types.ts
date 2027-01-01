import type { CouponRepo, AppliedCoupon } from './coupons';
/** Records, the repository contract and the dependency bundle for cart / checkout / orders / payments. */
import type { Shipment } from './shipment';
import type { AuthDeps } from '../auth/types';
import type { OrderStatus, PaymentStatus, StockState } from './constants';
import type { RazorpayConfig } from './env';
import type { FetchLike } from './razorpay';

export type Image = { url: string; alt: string };

/** What the shop needs to know about a product to sell it. `purchasable` = published AND in a visible category. */
export type SaleProduct = { id: string; name: string; slug: string; sku: string; pricePaise: number; stock: number; purchasable: boolean; image: Image | null };

export type CartLineRecord = { productId: string; quantity: number };
/** A cart stores ONLY product ids and quantities - never a price. `version` increases on every change. */
export type CartRecord = { userId: string; items: CartLineRecord[]; version: number };

/** Immutable snapshot of what was bought, taken at order time. Survives later product edits/archival. */
export type OrderItem = { productId: string; name: string; sku: string; image: Image | null; quantity: number; unitPricePaise: number; lineTotalPaise: number };
export type Gift = {
  recipient: string; sender: string; message: string;
  wrap: 'standard' | 'ribbon' | 'kraft'; surprise: boolean; hidePrices: boolean;
};
export type Address = { line1: string; line2: string; city: string; state: string; pincode: string };
export type HistoryBy = 'customer' | 'system' | 'payment' | 'owner';
export type HistoryEntry = { status: OrderStatus; at: Date; by: HistoryBy; note: string };

export type OrderRecord = {
  shipment?: Shipment | null;
  id: string;
  orderNumber: string;
  userId: string;
  idempotencyKey: string;
  items: OrderItem[];
  gift?: Gift;
  coupon?: AppliedCoupon;
  subtotalPaise: number;
  shippingPaise: number;
  totalPaise: number;
  customer: { name: string; phone: string; email: string };
  address: Address;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  stockState: StockState;
  reservationExpiresAt: Date;
  razorpayOrderId: string | null;
  razorpayPaymentId: string | null;
  /** Set while one request is creating the Razorpay order (an order is created holding this claim). Stale claims can be taken over. */
  paymentInitAt: Date | null;
  /**
   * A previous attempt to create the Razorpay order ended without a usable answer (timeout, network, 5xx): Razorpay MAY hold an order
   * for this receipt. While set (and no razorpayOrderId is stored) the stock is NOT released automatically; the order is reconciled first.
   */
  paymentInitAmbiguous: boolean;
  paidAt: Date | null;
  /** Money was received for an order that can no longer be fulfilled (paid after expiry, no stock left). Needs a manual refund. */
  refundRequired: boolean;
  /** Separate owner-controlled workflows; refund completion is never inferred from restocking. */
  restockStatus: 'not_required' | 'pending_approval' | 'restocked';
  refundStatus: 'not_required' | 'pending' | 'refunded';
  restockApprovedAt: Date | null;
  restockApprovedBy: string | null;
  restockNote: string;
  refundRecordedAt: Date | null;
  refundRecordedBy: string | null;
  refundReference: string | null;
  refundNote: string;
  history: HistoryEntry[];
  createdAt: Date;
  updatedAt: Date;
};

export type OrderDraft = {
  userId: string;
  orderNumber: string;
  idempotencyKey: string;
  items: OrderItem[];
  gift?: Gift;
  coupon?: AppliedCoupon;
  subtotalPaise: number;
  shippingPaise: number;
  totalPaise: number;
  customer: { name: string; phone: string; email: string };
  address: Address;
  /** The cart version the prices were computed from; the repo refuses if the cart changed meanwhile. */
  cartVersion: number;
  reservationExpiresAt: Date;
  now: Date;
};

export type ReserveResult =
  | { kind: 'coupon_changed' }
  | { kind: 'created'; order: OrderRecord }
  | { kind: 'existing'; order: OrderRecord }
  | { kind: 'insufficient'; productId: string }
  | { kind: 'unavailable'; productId: string }
  | { kind: 'cart_changed' }
  | { kind: 'reservation_limit' }
  | { kind: 'number_taken' };

export type ConfirmResult =
  | { kind: 'association_mismatch' }
  | { kind: 'confirmed'; order: OrderRecord }
  | { kind: 'already_paid'; order: OrderRecord }
  | { kind: 'late_revived'; order: OrderRecord }
  | { kind: 'late_refund_required'; order: OrderRecord }
  | { kind: 'not_found' };

export type ReleaseReason = 'expired' | 'payment_init_failed';
export type ReleaseResult = 'released' | 'not_due' | 'not_pending' | 'not_found' | 'ambiguous';

/** Problems that need a human. They are never dropped: each is stored with the ids and amounts needed to investigate it. */
export const PAYMENT_ISSUE_KINDS = ['payment_mismatch', 'unknown_order', 'refund_required', 'duplicate_payment', 'stock_restore_failed', 'payment_order_conflict', 'reservation_deferred'] as const;
export type PaymentIssueKind = (typeof PAYMENT_ISSUE_KINDS)[number];
export type PaymentIssueSource = 'checkout' | 'webhook' | 'reconcile' | 'expiry';
export type PaymentIssueInput = {
  kind: PaymentIssueKind;
  /** Same problem => same key: repeats only bump `occurrences`. */
  dedupeKey: string;
  orderId: string | null; orderNumber: string | null; razorpayOrderId: string | null; razorpayPaymentId: string | null;
  expectedAmountPaise: number | null; actualAmountPaise: number | null; currency: string | null;
  source: PaymentIssueSource;
  /** Short fixed-vocabulary description. Never a raw error message or secret. */
  detail: string;
  now: Date;
};
export type PaymentIssueRecord = Omit<PaymentIssueInput, 'now' | 'dedupeKey'> & {
  id: string; status: 'open' | 'resolved'; occurrences: number; createdAt: Date; lastSeenAt: Date; resolvedAt: Date | null; resolvedNote: string;
};

export type EventClaim = { kind: 'claimed'; token: string } | { kind: 'processed' } | { kind: 'in_progress' };

export type OrderQuery = { userId?: string; orderNumber?: string; status?: OrderStatus; paymentStatus?: PaymentStatus; refundRequired?: boolean; restockStatus?: 'pending_approval' | 'restocked'; search?: string; skip: number; limit: number };

export interface ShopRepo {
  coupons?: CouponRepo;
  // ---- cart
  getCart(userId: string): Promise<CartRecord | null>;
  /** quantity 0 removes the line. Creates the cart if needed and bumps `version`. */
  setCartLine(userId: string, productId: string, quantity: number): Promise<void>;
  /** Replace cart contents only if the expected version still matches.
   * Success commits version (expectedVersion ?? 0) + 1.
   * null means the cart must not exist. False means retry from a fresh read.
   */
  compareAndSetCart(
    userId: string,
    expectedVersion: number | null,
    items: CartLineRecord[]
  ): Promise<boolean>;
  findProducts(ids: string[]): Promise<SaleProduct[]>;
  // ---- checkout
  /**
   * ATOMIC, all-or-nothing: (same idempotency key => the existing order) else verify the cart version, verify
   * every product is purchasable at the snapshot price, deduct stock with a `stock >= qty` guard, create the
   * order (pending_payment, stockState reserved) and empty the cart.
   */
  reserveAndCreateOrder(draft: OrderDraft): Promise<ReserveResult>;
  findOrderByIdempotency(userId: string, key: string): Promise<OrderRecord | null>;
  attachRazorpayOrder(orderId: string, razorpayOrderId: string): Promise<boolean>;
  findOrderByOrderNumber(orderNumber: string): Promise<OrderRecord | null>;
  /** Marks that creating the Razorpay order ended ambiguously (see OrderRecord.paymentInitAmbiguous). Keeps the claim. */
  markPaymentInitAmbiguous(orderId: string): Promise<boolean>;
  /** ATOMIC: true for exactly one caller while no Razorpay order exists and no fresh claim is held. Prevents duplicate Razorpay orders. */
  claimPaymentStart(input: { orderId: string; now: Date; staleMs: number }): Promise<boolean>;
  // ---- reads
  findOrder(id: string): Promise<OrderRecord | null>;
  findOrderForUser(id: string, userId: string): Promise<OrderRecord | null>;
  findOrderByRazorpayOrderId(razorpayOrderId: string): Promise<OrderRecord | null>;
  listOrders(q: OrderQuery): Promise<{ items: OrderRecord[]; total: number }>;
  // ---- payments (each one atomic + idempotent)
  confirmPayment(input: { orderId: string; paymentId: string; razorpayOrderId: string; amountPaise: number; now: Date }): Promise<ConfirmResult>;
  markPaymentFailed(orderId: string, now: Date): Promise<boolean>;
  /**
   * ATOMIC lease on a webhook event: exactly one caller gets `claimed` while the event is unprocessed and no live lease exists.
   * An already-processed event is `processed`; one another delivery is working on right now is `in_progress`; a lease that
   * expired (its worker died) can be taken over (`claimed` again).
   */
  claimPaymentEvent(input: { eventId: string; type: string; now: Date; leaseMs: number }): Promise<EventClaim>;
  /** Marks the event processed - only for the holder of the CURRENT claim token. Returns false if the lease was lost. */
  completePaymentEvent(eventId: string, token: string, now: Date): Promise<boolean>;
  /** Gives the lease back after a failure so the next delivery can take over immediately. */
  releasePaymentEvent(eventId: string, token: string): Promise<void>;
  // ---- issues for the owner
  recordPaymentIssue(input: PaymentIssueInput): Promise<void>;
  listPaymentIssues(q: { status?: 'open' | 'resolved'; skip: number; limit: number }): Promise<{ items: PaymentIssueRecord[]; total: number }>;
  resolvePaymentIssue(input: { id: string; note: string; now: Date }): Promise<PaymentIssueRecord | null>;
  // ---- expiry
  findExpiredOrderIds(now: Date, limit: number): Promise<string[]>;
  /**
   * ATOMIC + IDEMPOTENT: only an unpaid order whose stock is still `reserved` is released - the order flips and the
   * stock is returned in ONE atomic step, so running it twice, or concurrently, returns each unit once. Never touches paid orders.
   * ALL-OR-NOTHING: if any product of the order cannot be updated (missing), nothing changes and it throws.
   * An order whose Razorpay order creation was ambiguous is NOT released (`ambiguous`) unless `allowAmbiguous` (set only after reconciliation).
   */
  releaseReservation(input: { orderId: string; reason: ReleaseReason; now: Date; allowAmbiguous?: boolean; expectedPaymentInitAt?: Date; expirySnapshot?: Pick<OrderRecord, 'id' | 'razorpayOrderId' | 'paymentInitAt' | 'paymentInitAmbiguous' | 'paymentStatus'> }): Promise<ReleaseResult>;
  // ---- owner
  transitionOrder(input: { orderId: string; from: OrderStatus[]; to: OrderStatus; shipment?: Shipment; note: string; now: Date }): Promise<OrderRecord | null>;
  approveOrderRestock(input: { orderId: string; ownerId: string; note: string; now: Date }): Promise<OrderRecord | null>;
  recordOrderRefund(input: { orderId: string; ownerId: string; reference: string; note: string; now: Date; expectedPaymentId: string; expectedAmountPaise: number }): Promise<OrderRecord | null>;
}

export type ShopDeps = {
  checkoutPaused?: boolean;
  refundEvidenceReader?: import('./refund-evidence').RefundEvidenceReader;
  auth: AuthDeps;
  repo: ShopRepo;
  /** null when Razorpay is not (fully) configured. */
  razorpay: RazorpayConfig | null;
  /** null when CRON_SECRET is not configured: the expiry endpoint then refuses everything. */
  cronSecret: string | null;
  shippingFeePaise: number;
  fetchImpl?: FetchLike;
  now?: () => Date;
  newOrderNumber?: () => string;
};
