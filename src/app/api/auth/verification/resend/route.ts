import { handleResendEmailVerification } from '@/lib/auth/handlers';
import { getAuthDeps } from '@/server/auth';
export const dynamic = 'force-dynamic';
export async function POST(request: Request) {
  const r = await handleResendEmailVerification(getAuthDeps, request);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
