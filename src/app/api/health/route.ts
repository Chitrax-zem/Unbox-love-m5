/**
 * GET /api/health — readiness probe for uptime monitors and deploy checks.
 *
 * STATUS: built and run by the owner; returned 503 while MONGODB_URI was unset (expected). 200 against
 * a live database is not yet confirmed.
 * Returns 200 only when the database answers a ping; otherwise 503. The body contains
 * a coarse status only — no hostnames, no error messages, no configuration values.
 */
import { NextResponse } from 'next/server';
import { pingDB } from '@/server/db';

export const dynamic = 'force-dynamic'; // never cache a health result

export async function GET() {
  const db = await pingDB();
  const ok = db === 'up';
  return NextResponse.json(
    { status: ok ? 'ok' : 'degraded', db, time: new Date().toISOString() },
    { status: ok ? 200 : 503, headers: { 'Cache-Control': 'no-store' } },
  );
}
