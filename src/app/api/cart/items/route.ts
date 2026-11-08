import * as h from '@/lib/shop/handlers';
import { getShopDeps } from '@/server/shop';

export const dynamic = 'force-dynamic';

/** POST /api/cart/items — { productId, quantity }. Customer session + CSRF. */
export async function POST(request: Request) {
  const r = await h.handleAddToCart(getShopDeps, request);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
