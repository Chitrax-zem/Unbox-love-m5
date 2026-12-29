import { handleQuoteCoupon } from '@/lib/shop/handlers';
import { getShopDeps } from '@/server/shop';

export const runtime = 'nodejs';

export async function POST(request: Request) {
  const result = await handleQuoteCoupon(getShopDeps, request);
  return Response.json(result.body, { status: result.status, headers: result.headers });
}
