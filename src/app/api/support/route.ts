import { getAuthDeps } from '@/server/auth';
import { handleSupport } from '@/server/shop/support';

export function GET(request: Request) {
  return handleSupport(request, getAuthDeps, false);
}
export const POST = GET;
