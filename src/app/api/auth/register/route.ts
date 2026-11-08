import { handleRegister } from '@/lib/auth/handlers';
import { getAuthDeps } from '@/server/auth';

export const dynamic = 'force-dynamic';

/** POST /api/auth/register — creates a CUSTOMER account and signs in. Body: { name, email, password } (strict). */
export async function POST(request: Request) {
  const r = await handleRegister(getAuthDeps, request);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
