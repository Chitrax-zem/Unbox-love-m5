import { handleAccessCheck } from '@/lib/auth/handlers';
import { getAuthDeps } from '@/server/auth';

export const dynamic = 'force-dynamic';

/** Authorization probe (Milestone 3): 401 anonymous, 200 any signed-in user. */
export async function GET(request: Request) {
  const r = await handleAccessCheck(getAuthDeps, request, 'user');
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
