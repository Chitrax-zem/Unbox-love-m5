import { getAuthDeps } from '@/server/auth';
import { handleSupport } from '@/server/shop/support';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return handleSupport(request, getAuthDeps, true);
}
export const POST = GET;
