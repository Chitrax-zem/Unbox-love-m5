/** Customer cart rules. The cart stores product ids + quantities only; every read re-prices from live data. */
import { MAX_CART_LINES, MAX_LINE_QTY } from './constants';
import { priceLines, totalsOf, type PricedLine, type Totals } from './pricing';
import { parseAddToCart, parseSetQuantity } from './schemas';
import { conflict, done, invalid, notFound, type Result } from './result';
import type { CartLineRecord, SaleProduct, ShopRepo } from './types';
import { normaliseOrderId } from './schemas';

export type CartView = Totals & { lines: PricedLine[]; canCheckout: boolean; version: number };
export type CartCtx = { repo: ShopRepo; shippingFeePaise: number };

export async function viewCart(ctx: CartCtx, userId: string): Promise<CartView> {
  const cart = await ctx.repo.getCart(userId);
  const items = cart?.items ?? [];
  const products = items.length ? await ctx.repo.findProducts(items.map((i) => i.productId)) : [];
  return cartView(ctx, items, products, cart?.version ?? 0);
}

function cartView(ctx: CartCtx, items: CartLineRecord[], products: SaleProduct[], version: number): CartView {
  const lines = priceLines(items, products);
  const totals = totalsOf(lines, ctx.shippingFeePaise);
  return { lines, ...totals, canCheckout: lines.length > 0 && lines.every((l) => l.issue === null), version };
}

const CART_WRITE_ATTEMPTS = 24;

export async function addItem(ctx: CartCtx, userId: string, input: unknown): Promise<Result<CartView>> {
  const p = parseAddToCart(input);
  if (!p.ok) return invalid(p.problems);
  const { productId, quantity } = p.value;

  for (let attempt = 0; attempt < CART_WRITE_ATTEMPTS; attempt++) {
    const cart = await ctx.repo.getCart(userId);
    // Fetch each line once per attempt. A version conflict discards this snapshot.
    const ids = new Set(cart?.items.map(i => i.productId));
    ids.add(productId);
    const products = await ctx.repo.findProducts([...ids]);
    const product = products.find(item => item.id === productId);

    if (!product || !product.purchasable) {
      return conflict('product_unavailable', 'This product is not available.');
    }

    const items = (cart?.items ?? []).map(i => ({ ...i }));
    const existing = items.find(i => i.productId === productId);

    if (!existing && items.length >= MAX_CART_LINES) {
      return conflict('cart_full', `A cart can hold at most ${MAX_CART_LINES} different products.`);
    }

    const next = (existing?.quantity ?? 0) + quantity;

    if (next > MAX_LINE_QTY) {
      return conflict('quantity_limit', `You can buy at most ${MAX_LINE_QTY} of one product per order.`);
    }

    if (next > product.stock) {
      return conflict('insufficient_stock', product.stock > 0 ? `Only ${product.stock} left in stock.` : 'This product is out of stock.');
    }

    if (existing) {
      existing.quantity = next;
    } else {
      items.push({ productId, quantity: next });
    }

    if (await ctx.repo.compareAndSetCart(userId, cart?.version ?? null, items)) {
      return done(cartView(ctx, items, products, (cart?.version ?? 0) + 1));
    }
  }

  return conflict('cart_changed', 'Your cart changed. Please refresh and try again.');
}

export async function setQuantity(ctx: CartCtx, userId: string, rawProductId: string, input: unknown): Promise<Result<CartView>> {
  const productId = normaliseOrderId(rawProductId);
  if (!productId) return invalid([{ field: 'productId', reason: 'must be a valid id' }], 'invalid_identifier', 'The identifier is not valid.');

  const p = parseSetQuantity(input);
  if (!p.ok) return invalid(p.problems);

  for (let attempt = 0; attempt < CART_WRITE_ATTEMPTS; attempt++) {
    const cart = await ctx.repo.getCart(userId);

    if (!cart || !cart.items.some(i => i.productId === productId)) {
      return notFound('Cart item');
    }

    const products = await ctx.repo.findProducts(cart.items.map(i => i.productId));
    const product = products.find(item => item.id === productId);

    if (!product || !product.purchasable) {
      return conflict('product_unavailable', 'This product is not available.');
    }

    if (p.value.quantity > product.stock) {
      return conflict('insufficient_stock', product.stock > 0 ? `Only ${product.stock} left in stock.` : 'This product is out of stock.');
    }

    const items = cart.items.map(i =>
      i.productId === productId
        ? { ...i, quantity: p.value.quantity }
        : { ...i }
    );

    if (await ctx.repo.compareAndSetCart(userId, cart.version, items)) {
      return done(cartView(ctx, items, products, cart.version + 1));
    }
  }

  return conflict('cart_changed', 'Your cart changed. Please refresh and try again.');
}

/** Removing is always allowed and idempotent (also for products that were archived since). */
export async function removeItem(ctx: CartCtx, userId: string, rawProductId: string): Promise<Result<CartView>> {
  const productId = normaliseOrderId(rawProductId);
  if (!productId) return invalid([{ field: 'productId', reason: 'must be a valid id' }], 'invalid_identifier', 'The identifier is not valid.');
  await ctx.repo.setCartLine(userId, productId, 0);
  return done(await viewCart(ctx, userId));
}
