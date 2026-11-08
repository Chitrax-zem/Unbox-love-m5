import * as h from '@/lib/shop/handlers';
import { getShopDeps } from '@/server/shop';

export const dynamic = 'force-dynamic';

/** POST /api/payments/webhook — Razorpay webhook. No session: authenticated ONLY by the HMAC signature over the raw body. */
export async function POST(request: Request) {
  const r = await h.handleWebhook(getShopDeps, request);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
