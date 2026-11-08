/** Session tokens and CSRF tokens. Pure crypto helpers. */
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto';

/** 256 bits from the OS CSPRNG, base64url (43 chars). */
export function generateSessionToken(): string {
  return randomBytes(32).toString('base64url');
}

export const TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;

/** Only this hash is stored in MongoDB; the raw token exists only in the browser cookie. */
export function hashSessionToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}

/** Constant-time string comparison that tolerates different lengths. */
export function safeEqual(a: string, b: string): boolean {
  const ha = createHash('sha256').update(a).digest();
  const hb = createHash('sha256').update(b).digest();
  return timingSafeEqual(ha, hb);
}

/** CSRF token bound to one session: HMAC(secret, "csrf:" + tokenHash). Never stored; recomputed on each check. */
export function csrfTokenFor(sessionTokenHash: string, secret: string): string {
  return createHmac('sha256', secret).update('csrf:' + sessionTokenHash).digest('base64url');
}

/** Stable, non-reversible key for rate-limit buckets (so raw IPs/emails are not stored). */
export function bucketKey(rule: string, value: string): string {
  return createHash('sha256').update(rule + '\u0000' + value).digest('hex');
}
