/**
 * The exact indexes the shop's guarantees depend on, and a pure checker. It validates the DEFINITION, not just the name:
 * key fields in order with their directions, uniqueness, the partial filter and the TTL. (The app runs with autoIndex off in
 * production, so a missing or wrongly-defined index must stop the shop rather than silently weaken a guarantee.)
 */
export type IndexInfo = {
  name?: string; key?: Record<string, unknown>; unique?: boolean; sparse?: boolean;
  partialFilterExpression?: unknown; expireAfterSeconds?: number;
};
export type IndexSpec = {
  collection: 'orders' | 'carts' | 'paymentevents' | 'paymentissues';
  name: string;
  key: readonly (readonly [string, 1 | -1])[];
  unique: boolean;
  partialFilterExpression?: Record<string, unknown>;
  expireAfterSeconds?: number;
  why: string;
};

export const PAYMENT_EVENT_TTL_SECONDS = 90 * 24 * 60 * 60;

export const SHOP_INDEX_SPECS: readonly IndexSpec[] = [
  { collection: 'orders', name: 'order_number_unique', key: [['orderNumber', 1]], unique: true, why: 'order numbers never collide' },
  { collection: 'orders', name: 'order_idempotency_unique', key: [['userId', 1], ['idempotencyKey', 1]], unique: true, why: 'one checkout attempt can never create two orders' },
  { collection: 'orders', name: 'order_razorpay_unique', key: [['razorpayOrderId', 1]], unique: true, partialFilterExpression: { razorpayOrderId: { $type: 'string' } }, why: 'a Razorpay order belongs to one order (unset ids are allowed many times)' },
  { collection: 'orders', name: 'order_items_product', key: [['items.productId', 1]], unique: false, why: 'the product-deletion guard' },
  { collection: 'orders', name: 'order_expiry_scan', key: [['status', 1], ['stockState', 1], ['reservationExpiresAt', 1]], unique: false, why: 'the expiry worker scan' },
  { collection: 'orders', name: 'order_user_recent', key: [['userId', 1], ['createdAt', -1]], unique: false, why: 'a customer\'s order list (performance)' },
  { collection: 'carts', name: 'cart_user_unique', key: [['userId', 1]], unique: true, why: 'one cart per user; cart creation is race-safe' },
  { collection: 'paymentevents', name: 'payment_event_unique', key: [['eventId', 1]], unique: true, why: 'webhook de-duplication and leases' },
  { collection: 'paymentevents', name: 'payment_event_ttl', key: [['receivedAt', 1]], unique: false, expireAfterSeconds: PAYMENT_EVENT_TTL_SECONDS, why: 'old webhook records expire after 90 days' },
  { collection: 'paymentissues', name: 'payment_issue_unique', key: [['dedupeKey', 1]], unique: true, why: 'the same payment problem is stored once' },
  { collection: 'paymentissues', name: 'payment_issue_status', key: [['status', 1], ['lastSeenAt', -1]], unique: false, why: 'the owner\'s list of open issues' },
];

const sameKey = (actual: Record<string, unknown> | undefined, want: IndexSpec['key']) => {
  const entries = Object.entries(actual ?? {});
  return entries.length === want.length && entries.every(([k, v], i) => k === want[i][0] && Number(v) === want[i][1] && typeof v !== 'string');
};
const deepEqual = (a: unknown, b: unknown): boolean => {
  if (a === b) return true;
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false;
  const ka = Object.keys(a), kb = Object.keys(b);
  return ka.length === kb.length && ka.every((k) => deepEqual((a as Record<string, unknown>)[k], (b as Record<string, unknown>)[k]));
};

/** Human-readable problems for one index spec against the indexes that really exist on its collection (empty = fine). */
export function checkIndex(spec: IndexSpec, actual: readonly IndexInfo[]): string[] {
  const label = `${spec.collection}.${spec.name}`;
  const found = actual.find((i) => i.name === spec.name);
  if (!found) return [`${label} is missing`];
  const bad: string[] = [];
  if (!sameKey(found.key, spec.key)) bad.push('wrong key (expected ' + spec.key.map(([k, d]) => `${k}:${d}`).join(', ') + ')');
  if (!!found.unique !== spec.unique) bad.push(spec.unique ? 'must be unique' : 'must not be unique');
  if (spec.partialFilterExpression) { if (!deepEqual(found.partialFilterExpression, spec.partialFilterExpression)) bad.push('wrong or missing partialFilterExpression'); }
  else if (found.partialFilterExpression !== undefined) bad.push('must not be partial');
  if (found.sparse) bad.push('must not be sparse');
  if (spec.expireAfterSeconds !== undefined) { if (found.expireAfterSeconds !== spec.expireAfterSeconds) bad.push(`expireAfterSeconds must be ${spec.expireAfterSeconds}`); }
  else if (found.expireAfterSeconds !== undefined) bad.push('must not expire documents');
  return bad.length ? [`${label} is defined wrongly: ${bad.join('; ')}`] : [];
}

export function checkCollection(collection: IndexSpec['collection'], actual: readonly IndexInfo[]): string[] {
  return SHOP_INDEX_SPECS.filter((s) => s.collection === collection).flatMap((s) => checkIndex(s, actual));
}
