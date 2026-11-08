import * as h from '@/lib/shop/handlers';
import { getShopDeps } from '@/server/shop';

export const dynamic = 'force-dynamic';

/** PATCH /api/admin/payment-issues/:id — { note }; owner only + CSRF; marks the issue resolved. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const r = await h.handleAdminResolveIssue(getShopDeps, request, id);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
