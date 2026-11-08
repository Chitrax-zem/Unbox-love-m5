import * as h from '@/lib/shop/handlers';
import { getShopDeps } from '@/server/shop';

export const dynamic = 'force-dynamic';

/** GET /api/admin/orders/:id — owner only. */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const r = await h.handleAdminGetOrder(getShopDeps, request, id);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}

/** PATCH /api/admin/orders/:id — { status, note? }; owner only + CSRF; only permitted transitions. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const r = await h.handleAdminUpdateOrder(getShopDeps, request, id);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
