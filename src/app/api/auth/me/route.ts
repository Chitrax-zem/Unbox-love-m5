import { handleMe } from '@/lib/auth/handlers';
import { getAuthDeps } from '@/server/auth';

export const dynamic = 'force-dynamic';

/** GET /api/auth/me — { user, csrfToken } for the current session, else 401. */
export async function GET(request: Request) {
  const r = await handleMe(getAuthDeps, request);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
