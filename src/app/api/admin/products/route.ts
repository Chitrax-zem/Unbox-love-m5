import { handleCreateProduct, handleListProducts } from '@/lib/admin/handlers';
import { getAdminDeps } from '@/server/admin';

export const dynamic = 'force-dynamic';

/** GET /api/admin/products — owner only. Search, filters and pagination (all statuses). */
export async function GET(request: Request) {
  const r = await handleListProducts(getAdminDeps, request);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}

/** POST /api/admin/products — owner only + CSRF. Creates a product (strict schema). */
export async function POST(request: Request) {
  const r = await handleCreateProduct(getAdminDeps, request);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
