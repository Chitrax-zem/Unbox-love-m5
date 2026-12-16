/**
 * Indian mobile number validation and normalisation. Pure; used by the server on every request (client-side
 * checks are a convenience only).
 *
 * Accepted input forms (spaces, dashes, dots and parentheses are ignored):
 *   9876543210 | 09876543210 | 919876543210 | +91 98765 43210 | 0091 9876543210
 * Canonical stored form: E.164, `+91XXXXXXXXXX`. Indian mobile numbers are 10 digits starting 6-9.
 * Landlines, other countries and numbers that are obviously fake (one repeated digit) are rejected.
 */
export const INDIA_MOBILE_E164 = /^\+91[6-9]\d{9}$/;

export function normalizeIndianMobile(input: string): string | null {
  if (typeof input !== 'string' || input.length > 32) return null;
  const compact = input.trim().replace(/[\s\-.()]/g, '');
  if (!/^\+?\d+$/.test(compact)) return null;
  let digits = compact.startsWith('+') ? compact.slice(1) : compact;
  if (compact.startsWith('+') && !digits.startsWith('91')) return null;
  if (digits.startsWith('0091')) digits = digits.slice(4);
  else if (digits.startsWith('91') && digits.length === 12) digits = digits.slice(2);
  else if (digits.startsWith('0') && digits.length === 11) digits = digits.slice(1);
  if (!/^[6-9]\d{9}$/.test(digits)) return null;
  if (/^(\d)\1{9}$/.test(digits)) return null;
  return `+91${digits}`;
}

/** `+919876543210` -> `+91 ••••• ••210` — safe to show back to the account holder. */
export function maskPhone(e164: string): string {
  return INDIA_MOBILE_E164.test(e164) ? `+91 ••••• ••${e164.slice(-3)}` : '••••••••';
}

/** `asha@example.com` -> `a•••@example.com`. */
export function maskEmail(email: string): string {
  const at = email.lastIndexOf('@');
  if (at < 1) return '••••';
  return `${email[0]}•••${email.slice(at)}`;
}
