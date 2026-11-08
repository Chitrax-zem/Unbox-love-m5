import { handleAccessCheck } from '@/lib/auth/handlers';
import { getAuthDeps } from '@/server/auth';

export const dynamic = 'force-dynamic';

/** Authorization probe (Milestone 3): 401 anonymous, 403 customer, 200 owner. Replaced by real admin routes in Milestone 4. */
export async function GET(request: Request) {
  const r = await handleAccessCheck(getAuthDeps, request, 'owner');
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
