import * as h from '@/lib/shop/handlers';
import { getShopDeps } from '@/server/shop';

export const dynamic = 'force-dynamic';

/** POST /api/orders/:id/payment — re-open payment for the customer's own unpaid, unexpired order. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const r = await h.handleOrderPayment(getShopDeps, request, id);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
