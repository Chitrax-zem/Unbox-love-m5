import { handleSetStock } from '@/lib/admin/handlers';
import { getAdminDeps } from '@/server/admin';

export const dynamic = 'force-dynamic';

/** PATCH /api/admin/inventory/:id — owner only + CSRF. Body: { "stock": <whole number 0..9999> } and nothing else. */
export async function PATCH(request: Request, context: { params: Promise<{ id: string }> }) {
  const { id } = await context.params;
  const r = await handleSetStock(getAdminDeps, request, id);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
