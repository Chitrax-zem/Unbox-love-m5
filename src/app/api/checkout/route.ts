import * as h from '@/lib/shop/handlers';
import { getShopDeps } from '@/server/shop';

export const dynamic = 'force-dynamic';

/** POST /api/checkout — { idempotencyKey, name, phone, address }. Prices are recomputed on the server. */
export async function POST(request: Request) {
  const r = await h.handleCheckout(getShopDeps, request);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
