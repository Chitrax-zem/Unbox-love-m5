import { handleListCategories } from '@/lib/catalogue/handlers';
import { getCatalogueRepo } from '@/server/catalogue';

export const dynamic = 'force-dynamic';

/** GET /api/categories — visible categories only. */
export async function GET() {
  const r = await handleListCategories(getCatalogueRepo);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
