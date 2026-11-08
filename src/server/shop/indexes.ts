/**
 * Verifies the indexes the shop's guarantees depend on exist AND are defined correctly (the app runs with autoIndex off in
 * production). The definitions live in `@/lib/shop/index-spec` (pure, unit-tested): key fields and directions, uniqueness,
 * the Razorpay partial filter, the 90-day webhook TTL, the expiry-scan and recent-orders indexes.
 * Create them with:  npm run db:indexes
 *
 * STATUS: not yet type-checked or run against a real MongoDB in the build workspace.
 */
import { checkCollection, type IndexInfo } from '@/lib/shop/index-spec';
import { Cart } from '../models/cart';
import { Order } from '../models/order';
import { PaymentEvent } from '../models/payment-event';
import { PaymentIssue } from '../models/payment-issue';

/** Returns one readable problem per missing or wrongly defined index (empty = all good). The name is kept for existing callers. */
export async function findMissingShopIndexes(): Promise<string[]> {
  const [orders, carts, events, issues] = await Promise.all([
    Order.collection.indexes() as Promise<IndexInfo[]>,
    Cart.collection.indexes() as Promise<IndexInfo[]>,
    PaymentEvent.collection.indexes() as Promise<IndexInfo[]>,
    PaymentIssue.collection.indexes() as Promise<IndexInfo[]>,
  ]);
  return [...checkCollection('orders', orders), ...checkCollection('carts', carts), ...checkCollection('paymentevents', events), ...checkCollection('paymentissues', issues)];
}
