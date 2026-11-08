import * as h from '@/lib/shop/handlers';
import { getShopDeps } from '@/server/shop';

export const dynamic = 'force-dynamic';

/** GET /api/orders — the signed-in customer's own orders. */
export async function GET(request: Request) {
  const r = await h.handleListMyOrders(getShopDeps, request, new URL(request.url).searchParams);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
