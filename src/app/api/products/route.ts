import { handleListProducts } from '@/lib/catalogue/handlers';
import { getCatalogueRepo } from '@/server/catalogue';

export const dynamic = 'force-dynamic';

/** GET /api/products — published products only. See docs/API.md for parameters. */
export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const r = await handleListProducts(getCatalogueRepo, searchParams);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
