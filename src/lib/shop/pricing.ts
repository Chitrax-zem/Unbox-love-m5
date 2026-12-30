/** Server-side pricing from LIVE product data. Nothing here ever reads a price from a client. */
import type { CartLineRecord, Image, OrderItem, SaleProduct } from './types';
import { MAX_LINE_QTY, FREE_SHIPPING_MIN_PAISE } from './constants';

export type LineIssue = 'unavailable' | 'insufficient_stock' | 'quantity_limit';
export type PricedLine = {
  productId: string; name: string; slug: string; sku: string; image: Image | null;
  unitPricePaise: number; quantity: number; lineTotalPaise: number; stock: number; issue: LineIssue | null;
};
export type Totals = { subtotalPaise: number; shippingPaise: number; totalPaise: number };

export function priceLines(items: CartLineRecord[], products: SaleProduct[]): PricedLine[] {
  const byId = new Map(products.map((p) => [p.id, p]));
  return items.map((it) => {
    const p = byId.get(it.productId);
    if (!p) return { productId: it.productId, name: 'Product no longer available', slug: '', sku: '', image: null, unitPricePaise: 0, quantity: it.quantity, lineTotalPaise: 0, stock: 0, issue: 'unavailable' as const };
    const issue: LineIssue | null = !p.purchasable ? 'unavailable' : it.quantity > MAX_LINE_QTY ? 'quantity_limit' : it.quantity > p.stock ? 'insufficient_stock' : null;
    return { productId: p.id, name: p.name, slug: p.slug, sku: p.sku, image: p.image, unitPricePaise: p.pricePaise, quantity: it.quantity, lineTotalPaise: p.pricePaise * it.quantity, stock: p.stock, issue };
  });
}

/** Integer paise only. Throws (=> a generic 500) if a total ever leaves the safe-integer range. */
export function totalsOf(lines: PricedLine[], shippingFeePaise: number): Totals {
  const payable = lines.filter((l) => l.issue === null);
  const subtotalPaise = payable.reduce((s, l) => s + l.lineTotalPaise, 0);
  const shippingPaise = payable.length && subtotalPaise < FREE_SHIPPING_MIN_PAISE ? shippingFeePaise : 0;
  const totalPaise = subtotalPaise + shippingPaise;
  if (![subtotalPaise, shippingPaise, totalPaise].every((n) => Number.isSafeInteger(n) && n >= 0)) throw new Error('total out of range');
  return { subtotalPaise, shippingPaise, totalPaise };
}

export const toOrderItem = (l: PricedLine): OrderItem => ({
  productId: l.productId, name: l.name, sku: l.sku, image: l.image, quantity: l.quantity, unitPricePaise: l.unitPricePaise, lineTotalPaise: l.lineTotalPaise,
});
