import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { csrfTokenForSession, requireOwner } from '@/lib/auth/authz';
import { toSafeUser, type SafeUser } from '@/lib/auth/dto';
import type { AdminDeps } from '@/lib/admin/handlers';
import { getAdminDeps } from './index';

export type OwnerPage =
  | { ok: true; deps: AdminDeps; user: SafeUser; csrfToken: string }
  | { ok: false; denied: 'forbidden' | 'unavailable' };

/**
 * Server-side guard for admin PAGES. Every admin page calls this itself (a layout alone is not a
 * security boundary in the App Router) BEFORE reading any data:
 *   - no / invalid / expired session  -> redirect to /admin/login
 *   - signed in but not the owner     -> `denied: 'forbidden'` (nothing is fetched or rendered)
 *   - configuration / database down   -> `denied: 'unavailable'` (never treated as access)
 * It reuses the existing database-backed session and `requireOwner`; the role is never taken from
 * the request. Cached per request so layout + page share one lookup.
 */
export const requireOwnerPage = cache(async (): Promise<OwnerPage> => {
  let result: OwnerPage | 'login';
  try {
    const deps = await getAdminDeps();
    const h = await headers();
    const request = new Request('http://internal.invalid/admin', { headers: { cookie: h.get('cookie') ?? '' } });
    const auth = await requireOwner(deps.auth, request);
    if (!auth.ok) result = auth.status === 401 ? 'login' : { ok: false, denied: 'forbidden' };
    else result = { ok: true, deps, user: toSafeUser(auth.ctx.user), csrfToken: csrfTokenForSession(deps.auth, auth) };
  } catch (err) {
    const e = err as { name?: string; code?: string | number };
    console.error('[admin] page guard failed:', e?.name ?? 'Error', e?.code ?? ''); // never the message
    result = { ok: false, denied: 'unavailable' };
  }
  if (result === 'login') redirect('/admin/login'); // outside the try/catch on purpose: redirect() works by throwing
  return result;
});
