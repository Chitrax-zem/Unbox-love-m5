import { handleGetProduct } from '@/lib/catalogue/handlers';
import { getCatalogueRepo } from '@/server/catalogue';

export const dynamic = 'force-dynamic';

/** GET /api/products/:idOrSlug — a published product by 24-hex id or slug (same slug as #/product/:slug). */
export async function GET(_request: Request, context: { params: Promise<{ idOrSlug: string }> }) {
  const { idOrSlug } = await context.params;
  const r = await handleGetProduct(getCatalogueRepo, idOrSlug);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
