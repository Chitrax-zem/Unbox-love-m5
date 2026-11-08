import { handleDeleteCategory, handleUpdateCategory } from '@/lib/admin/handlers';
import { getAdminDeps } from '@/server/admin';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

/** PATCH /api/admin/categories/:id — owner only + CSRF. Name, slug, description, order, visibility. */
export async function PATCH(request: Request, context: Ctx) {
  const { id } = await context.params;
  const r = await handleUpdateCategory(getAdminDeps, request, id);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}

/** DELETE /api/admin/categories/:id — owner only + CSRF. 409 while products still use the category. */
export async function DELETE(request: Request, context: Ctx) {
  const { id } = await context.params;
  const r = await handleDeleteCategory(getAdminDeps, request, id);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
