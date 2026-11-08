import { handleDeleteProduct, handleGetProduct, handleUpdateProduct } from '@/lib/admin/handlers';
import { getAdminDeps } from '@/server/admin';

export const dynamic = 'force-dynamic';
type Ctx = { params: Promise<{ id: string }> };

/** GET /api/admin/products/:id — owner only. */
export async function GET(request: Request, context: Ctx) {
  const { id } = await context.params;
  const r = await handleGetProduct(getAdminDeps, request, id);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}

/** PATCH /api/admin/products/:id — owner only + CSRF. Partial update, re-validated with the full product schema. */
export async function PATCH(request: Request, context: Ctx) {
  const { id } = await context.params;
  const r = await handleUpdateProduct(getAdminDeps, request, id);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}

/** DELETE /api/admin/products/:id — owner only + CSRF. Published products must be archived first. */
export async function DELETE(request: Request, context: Ctx) {
  const { id } = await context.params;
  const r = await handleDeleteProduct(getAdminDeps, request, id);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
