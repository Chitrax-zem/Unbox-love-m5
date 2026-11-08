import { handleDashboard } from '@/lib/admin/handlers';
import { getAdminDeps } from '@/server/admin';

export const dynamic = 'force-dynamic';

/** GET /api/admin/dashboard — owner only. Real counts from MongoDB. */
export async function GET(request: Request) {
  const r = await handleDashboard(getAdminDeps, request);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
