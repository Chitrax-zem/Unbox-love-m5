import * as h from '@/lib/shop/handlers';
import { getShopDeps } from '@/server/shop';

export const dynamic = 'force-dynamic';

/** GET /api/orders/:id — one of the customer's OWN orders (anyone else's is a 404). */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const r = await h.handleGetMyOrder(getShopDeps, request, id);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
