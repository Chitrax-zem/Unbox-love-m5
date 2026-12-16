/** Email verification secrets: 256-bit CSPRNG token, URL-safe for a fragment, SHA-256 at rest. */
import { createHash, randomBytes } from 'node:crypto';
export const EMAIL_TOKEN_FORMAT = /^[A-Za-z0-9_-]{43}$/;
export function generateEmailToken(): string { return randomBytes(32).toString('base64url'); }
export function hashEmailToken(token: string): string { return createHash('sha256').update('email-verify\u0000' + token).digest('hex'); }
