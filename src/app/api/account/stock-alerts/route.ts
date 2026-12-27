import { getAuthDeps } from '@/server/auth';
import { handleStock } from '@/server/shop/stock-alerts';

export function GET(request: Request) {
  return handleStock(request, getAuthDeps);
}
export function POST(request: Request) {
  return handleStock(request, getAuthDeps);
}
