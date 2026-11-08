import { handleCreateCategory, handleListCategories } from '@/lib/admin/handlers';
import { getAdminDeps } from '@/server/admin';

export const dynamic = 'force-dynamic';

/** GET /api/admin/categories — owner only. Includes hidden categories and product counts. */
export async function GET(request: Request) {
  const r = await handleListCategories(getAdminDeps, request);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}

/** POST /api/admin/categories — owner only + CSRF. */
export async function POST(request: Request) {
  const r = await handleCreateCategory(getAdminDeps, request);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
