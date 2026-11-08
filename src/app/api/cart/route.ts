import * as h from '@/lib/shop/handlers';
import { getShopDeps } from '@/server/shop';

export const dynamic = 'force-dynamic';

/** GET /api/cart — the signed-in customer's cart, re-priced from live products. */
export async function GET(request: Request) {
  const r = await h.handleGetCart(getShopDeps, request);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
