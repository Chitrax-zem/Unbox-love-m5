import 'server-only';
import { cache } from 'react';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { csrfTokenForSession, requireUser } from '@/lib/auth/authz';
import { toSafeUser, type SafeUser } from '@/lib/auth/dto';
import type { ShopDeps } from '@/lib/shop/types';
import { getShopDeps } from './index';

export type UserPage =
  | { ok: true; deps: ShopDeps; user: SafeUser; csrfToken: string }
  | { ok: false; denied: 'unavailable' };

/**
 * Server-side guard for customer PAGES (cart, checkout, orders). Every such page calls this itself, BEFORE reading
 * any data: no / invalid / expired session -> redirect to /login; configuration or database down -> `unavailable`
 * (never treated as access). The user id used to load orders always comes from this verified session.
 */
export const requireUserPage = cache(async (nextPath: string): Promise<UserPage> => {
  let result: UserPage | 'login';
  try {
    const deps = await getShopDeps();
    const h = await headers();
    const request = new Request('http://internal.invalid' + nextPath, { headers: { cookie: h.get('cookie') ?? '' } });
    const auth = await requireUser(deps.auth, request);
    result = auth.ok ? { ok: true, deps, user: toSafeUser(auth.ctx.user), csrfToken: csrfTokenForSession(deps.auth, auth) } : 'login';
  } catch (err) {
    const e = err as { name?: string; code?: string | number };
    console.error('[shop] page guard failed:', e?.name ?? 'Error', e?.code ?? ''); // never the message
    result = { ok: false, denied: 'unavailable' };
  }
  if (result === 'login') redirect('/login?next=' + encodeURIComponent(nextPath)); // outside the try/catch: redirect() works by throwing
  return result;
});
