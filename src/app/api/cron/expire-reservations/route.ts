import * as h from '@/lib/shop/handlers';
import { getShopDeps } from '@/server/shop';

export const dynamic = 'force-dynamic';

/**
 * GET|POST /api/cron/expire-reservations — releases stock held by unpaid orders whose 30 minutes passed.
 * Authenticated ONLY by `Authorization: Bearer $CRON_SECRET` (no session). Safe to call as often and as concurrently as you like.
 * GET exists because some schedulers (e.g. Vercel Cron) can only issue GET; it does the same idempotent work.
 */
export async function POST(request: Request) {
  const r = await h.handleExpireReservations(getShopDeps, request);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}

export async function GET(request: Request) {
  const r = await h.handleExpireReservations(getShopDeps, request);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
