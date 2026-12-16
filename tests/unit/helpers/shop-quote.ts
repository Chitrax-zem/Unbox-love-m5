import { checkout, type CheckoutCtx } from '../../../src/lib/shop/checkout';
import { viewCart } from '../../../src/lib/shop/cart';
import type { CartCtx } from '../../../src/lib/shop/cart';
import type { CheckoutQuote } from '../../../src/lib/shop/checkout-quote';

export async function reviewedQuoteFor(
  ctx: CartCtx,
  userId: string,
): Promise<CheckoutQuote> {
  const cart = await viewCart(ctx, userId);

  return {
    items: cart.lines.map(l => ({
      productId: l.productId,
      quantity: l.quantity,
      unitPricePaise: l.unitPricePaise,
    })),
    shippingPaise: cart.shippingPaise,
    totalPaise: cart.totalPaise,
  };
}

export async function withReviewedQuote(
  ctx: CartCtx,
  userId: string,
  body: unknown,
): Promise<unknown> {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return body;
  }

  if (Object.prototype.hasOwnProperty.call(body, 'reviewedQuote')) {
    return body;
  }

  return {
    ...body,
    reviewedQuote: await reviewedQuoteFor(ctx, userId),
  };
}

/** Test-only adapter for legacy successful checkout scenarios. */
export async function checkoutWithQuote(
  ctx: CheckoutCtx,
  user: Parameters<typeof checkout>[1],
  body: unknown,
): ReturnType<typeof checkout> {
  return checkout(
    ctx,
    user,
    await withReviewedQuote(ctx, user.id, body),
  );
}