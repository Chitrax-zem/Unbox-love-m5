/**
 * Reusable server-side authorization helpers. Every protected route (admin APIs in Milestone 4+)
 * must call one of these; hiding UI is never an authorization mechanism.
 *
 *   requireUser(deps, request)   -> 401 if not authenticated
 *   requireOwner(deps, request)  -> 401 if not authenticated, 403 if authenticated but not the owner
 *   requireCsrf(deps, request, ctx) -> for state-changing, cookie-authenticated requests
 *
 * They deny by default: no cookie, malformed/forged token, unknown/revoked/expired session, missing
 * user or unknown role all yield 401. Infrastructure errors are NOT converted into access: they
 * throw, and the HTTP layer turns them into a generic 503.
 */
import { CSRF_HEADER } from './constants';
import { parseCookieHeader, sessionCookieName } from './cookies';
import { allowedOriginsOf } from './env';
import { checkRequestOrigin } from './origin';
import { authenticateToken, type Authenticated } from './service';
import { csrfTokenFor, safeEqual } from './tokens';
import type { AuthDeps } from './types';

export type AuthFailure = { ok: false; status: 401 | 403; code: 'unauthenticated' | 'forbidden' | 'csrf_failed'; message: string };
export type AuthSuccess = { ok: true; ctx: Authenticated; token: string };

export function sessionTokenFrom(deps: AuthDeps, request: Request): string | undefined {
  return parseCookieHeader(request.headers.get('cookie'))[sessionCookieName(deps.config.secureCookies)];
}

const UNAUTH: AuthFailure = { ok: false, status: 401, code: 'unauthenticated', message: 'Authentication required.' };

export async function getCurrentUser(deps: AuthDeps, request: Request): Promise<AuthSuccess | null> {
  const token = sessionTokenFrom(deps, request);
  const ctx = await authenticateToken(deps, token);
  return ctx && token ? { ok: true, ctx, token } : null;
}

export async function requireUser(deps: AuthDeps, request: Request): Promise<AuthSuccess | AuthFailure> {
  return (await getCurrentUser(deps, request)) ?? UNAUTH;
}

export async function requireOwner(deps: AuthDeps, request: Request): Promise<AuthSuccess | AuthFailure> {
  const r = await requireUser(deps, request);
  if (!r.ok) return r;
  if (r.ctx.user.role !== 'owner') return { ok: false, status: 403, code: 'forbidden', message: 'You do not have permission to do this.' };
  return r;
}

/** The CSRF token the logged-in client must echo in `X-CSRF-Token` on state-changing requests. */
export function csrfTokenForSession(deps: AuthDeps, auth: AuthSuccess): string {
  return csrfTokenFor(auth.ctx.session.tokenHash, deps.config.authSecret);
}

/** Origin check + per-session CSRF token. Call after `requireUser`/`requireOwner` on mutating routes. */
export function requireCsrf(deps: AuthDeps, request: Request, auth: AuthSuccess): AuthFailure | null {
  const fail: AuthFailure = { ok: false, status: 403, code: 'csrf_failed', message: 'The request could not be verified.' };
  if (!checkRequestOrigin(request.headers, allowedOriginsOf(deps.config))) return fail;
  const supplied = request.headers.get(CSRF_HEADER);
  if (!supplied || !safeEqual(supplied, csrfTokenForSession(deps, auth))) return fail;
  return null;
}
