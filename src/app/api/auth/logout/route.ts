import { handleLogout } from '@/lib/auth/handlers';
import { getAuthDeps } from '@/server/auth';

export const dynamic = 'force-dynamic';

/** POST /api/auth/logout — needs same-origin + X-CSRF-Token when a session exists. Revokes the session and clears the cookie. */
export async function POST(request: Request) {
  const r = await handleLogout(getAuthDeps, request);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
