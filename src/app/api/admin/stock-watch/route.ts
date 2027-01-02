import { getAuthDeps } from '@/server/auth';
import { handleStock } from '@/server/shop/stock-alerts';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return handleStock(request, getAuthDeps, true);
}
