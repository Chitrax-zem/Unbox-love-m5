import * as h from '@/lib/shop/handlers';
import { getShopDeps } from '@/server/shop';

export const dynamic = 'force-dynamic';

/** POST /api/admin/orders/:id/refund — records a refund already completed manually in Razorpay. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const r = await h.handleAdminRecordRefund(getShopDeps, request, id);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
