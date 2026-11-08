/** Customer cart rules. The cart stores product ids + quantities only; every read re-prices from live data. */
import { MAX_CART_LINES, MAX_LINE_QTY } from './constants';
import { priceLines, totalsOf, type PricedLine, type Totals } from './pricing';
import { parseAddToCart, parseSetQuantity } from './schemas';
import { conflict, done, invalid, notFound, type Result } from './result';
import type { ShopRepo } from './types';
import { normaliseOrderId } from './schemas';

export type CartView = Totals & { lines: PricedLine[]; canCheckout: boolean; version: number };
export type CartCtx = { repo: ShopRepo; shippingFeePaise: number };

export async function viewCart(ctx: CartCtx, userId: string): Promise<CartView> {
  const cart = await ctx.repo.getCart(userId);
  const items = cart?.items ?? [];
  const products = items.length ? await ctx.repo.findProducts(items.map((i) => i.productId)) : [];
  const lines = priceLines(items, products);
  const totals = totalsOf(lines, ctx.shippingFeePaise);
  return { lines, ...totals, canCheckout: lines.length > 0 && lines.every((l) => l.issue === null), version: cart?.version ?? 0 };
}

export async function addItem(ctx: CartCtx, userId: string, input: unknown): Promise<Result<CartView>> {
  const p = parseAddToCart(input);
  if (!p.ok) return invalid(p.problems);
  const { productId, quantity } = p.value;
  const [product] = await ctx.repo.findProducts([productId]);
  if (!product || !product.purchasable) return conflict('product_unavailable', 'This product is not available.');
  const cart = await ctx.repo.getCart(userId);
  const existing = cart?.items.find((i) => i.productId === productId)?.quantity ?? 0;
  if (!existing && (cart?.items.length ?? 0) >= MAX_CART_LINES) return conflict('cart_full', `A cart can hold at most ${MAX_CART_LINES} different products.`);
  const next = existing + quantity;
  if (next > MAX_LINE_QTY) return conflict('quantity_limit', `You can buy at most ${MAX_LINE_QTY} of one product per order.`);
  if (next > product.stock) return conflict('insufficient_stock', product.stock > 0 ? `Only ${product.stock} left in stock.` : 'This product is out of stock.');
  await ctx.repo.setCartLine(userId, productId, next);
  return done(await viewCart(ctx, userId));
}

export async function setQuantity(ctx: CartCtx, userId: string, rawProductId: string, input: unknown): Promise<Result<CartView>> {
  const productId = normaliseOrderId(rawProductId);
  if (!productId) return invalid([{ field: 'productId', reason: 'must be a valid id' }], 'invalid_identifier', 'The identifier is not valid.');
  const p = parseSetQuantity(input);
  if (!p.ok) return invalid(p.problems);
  const cart = await ctx.repo.getCart(userId);
  if (!cart?.items.some((i) => i.productId === productId)) return notFound('Cart item');
  const [product] = await ctx.repo.findProducts([productId]);
  if (!product || !product.purchasable) return conflict('product_unavailable', 'This product is not available.');
  if (p.value.quantity > product.stock) return conflict('insufficient_stock', product.stock > 0 ? `Only ${product.stock} left in stock.` : 'This product is out of stock.');
  await ctx.repo.setCartLine(userId, productId, p.value.quantity);
  return done(await viewCart(ctx, userId));
}

/** Removing is always allowed and idempotent (also for products that were archived since). */
export async function removeItem(ctx: CartCtx, userId: string, rawProductId: string): Promise<Result<CartView>> {
  const productId = normaliseOrderId(rawProductId);
  if (!productId) return invalid([{ field: 'productId', reason: 'must be a valid id' }], 'invalid_identifier', 'The identifier is not valid.');
  await ctx.repo.setCartLine(userId, productId, 0);
  return done(await viewCart(ctx, userId));
}
