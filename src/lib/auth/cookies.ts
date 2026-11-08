/**
 * Session cookie parsing/serialising. Hand-rolled so the exact attributes are unit-tested.
 *
 * Attributes: HttpOnly (no JS access), SameSite=Lax, Path=/, and Secure in production.
 * In production the name carries the `__Host-` prefix, which browsers only accept when the cookie is
 * Secure, Path=/ and has no Domain — it cannot be set or overwritten by a sibling subdomain.
 * The clearing cookie uses the SAME name and attributes, otherwise browsers keep the original.
 */
import { SESSION_COOKIE_DEV_NAME, SESSION_COOKIE_SECURE_NAME } from './constants';

export function sessionCookieName(secure: boolean): string {
  return secure ? SESSION_COOKIE_SECURE_NAME : SESSION_COOKIE_DEV_NAME;
}

export function parseCookieHeader(header: string | null): Record<string, string> {
  const out: Record<string, string> = {};
  if (!header) return out;
  for (const part of header.split(';')) {
    const i = part.indexOf('=');
    if (i < 0) continue;
    const name = part.slice(0, i).trim();
    const value = part.slice(i + 1).trim();
    if (name && !(name in out)) out[name] = value; // first occurrence wins
  }
  return out;
}

function attrs(secure: boolean): string[] {
  return ['Path=/', 'HttpOnly', 'SameSite=Lax', ...(secure ? ['Secure'] : [])];
}

export function serializeSessionCookie(token: string, opts: { secure: boolean; maxAgeSec: number }): string {
  return [`${sessionCookieName(opts.secure)}=${token}`, ...attrs(opts.secure), `Max-Age=${Math.max(0, Math.floor(opts.maxAgeSec))}`].join('; ');
}

export function serializeClearedSessionCookie(opts: { secure: boolean }): string {
  return [`${sessionCookieName(opts.secure)}=`, ...attrs(opts.secure), 'Max-Age=0', 'Expires=Thu, 01 Jan 1970 00:00:00 GMT'].join('; ');
}
