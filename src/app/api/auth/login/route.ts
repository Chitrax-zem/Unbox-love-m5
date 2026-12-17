import { handleLogin } from '@/lib/auth/handlers';
import { getAuthDeps } from '@/server/auth';

export const dynamic = 'force-dynamic';

/** POST /api/auth/login — Body: { email, password, next? }. Returns 202 for pending customer email verification. */
export async function POST(request: Request) {
  const r = await handleLogin(getAuthDeps, request);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
