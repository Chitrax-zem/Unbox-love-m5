/** Authentication constants. Pure — no framework imports. */

/** Exactly two roles exist. The owner role is never assignable through any public request. */
export const ROLES = ['customer', 'owner'] as const;
export type Role = (typeof ROLES)[number];

/** `__Host-` pins the cookie to this exact host over HTTPS (needs Secure + Path=/ + no Domain). */
export const SESSION_COOKIE_SECURE_NAME = '__Host-ul_session';
export const SESSION_COOKIE_DEV_NAME = 'ul_session';

export const DAY_MS = 24 * 60 * 60 * 1000;
export const SESSION_ABSOLUTE_MS = 30 * DAY_MS; // hard cap, regardless of activity
export const SESSION_IDLE_MS = 7 * DAY_MS; // inactivity cap
export const SESSION_TOUCH_INTERVAL_MS = 5 * 60 * 1000; // write lastSeenAt at most this often
export const SESSION_PURGE_GRACE_MS = DAY_MS; // TTL cleanup runs after expiry + grace; expiry itself is enforced in code

export const CSRF_HEADER = 'x-csrf-token';

export const NAME_MIN = 2;
export const NAME_MAX = 80;
export const EMAIL_MAX = 254;
export const PASSWORD_MIN = 10;
export const OWNER_PASSWORD_MIN = 14;
export const PASSWORD_MAX = 128; // bounds hashing work and memory per request

export const MAX_BODY_BYTES = 4096;
export const MIN_SECRET_LENGTH = 32;

/** Fixed-window rate limits. Every attempt counts, successful or not. */
export const RATE_RULES = {
  loginIp: { name: 'login-ip', limit: 20, windowMs: 15 * 60 * 1000 },
  loginAccount: { name: 'login-account', limit: 8, windowMs: 15 * 60 * 1000 },
  registerIp: { name: 'register-ip', limit: 10, windowMs: 60 * 60 * 1000 },
  emailVerifyResendUser: { name: 'email-verify-resend-user', limit: 5, windowMs: 60 * 60 * 1000 },
  emailVerifyResendIp: { name: 'email-verify-resend-ip', limit: 20, windowMs: 60 * 60 * 1000 },
  registerAccount: { name: 'register-account', limit: 6, windowMs: 60 * 60 * 1000 },
  emailVerifyConfirmAccount: { name: 'otp-confirm-account', limit: 15, windowMs: 15 * 60 * 1000 },
  emailVerifyConfirmIp: { name: 'email-verify-confirm-ip', limit: 30, windowMs: 15 * 60 * 1000 },
} as const;
