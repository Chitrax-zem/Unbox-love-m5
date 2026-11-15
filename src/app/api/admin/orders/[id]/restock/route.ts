import * as h from '@/lib/shop/handlers';
import { getShopDeps } from '@/server/shop';

export const dynamic = 'force-dynamic';

/** POST /api/admin/orders/:id/restock — owner-only, CSRF-protected, atomic and idempotent. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const r = await h.handleAdminApproveRestock(getShopDeps, request, id);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
