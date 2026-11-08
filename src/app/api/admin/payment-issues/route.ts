import * as h from '@/lib/shop/handlers';
import { getShopDeps } from '@/server/shop';

export const dynamic = 'force-dynamic';

/** GET /api/admin/payment-issues?status=open|resolved — owner only. */
export async function GET(request: Request) {
  const r = await h.handleAdminListIssues(getShopDeps, request, new URL(request.url).searchParams);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
