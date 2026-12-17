/**
 * Zod schemas for authentication input. All are `.strict()`: unknown fields (role, isAdmin,
 * permissions, _id, emailVerified, session data...) are rejected outright, never "ignored".
 * Reasons are fixed strings and never echo what was submitted (passwords included).
 */
import { z } from 'zod/v4';
import { EMAIL_MAX, NAME_MAX, NAME_MIN, OWNER_PASSWORD_MIN, PASSWORD_MAX, PASSWORD_MIN } from './constants';
import { COMMON_PASSWORDS } from './common-passwords';

export type Problem = { field: string; reason: string };

export function problemsFrom(error: z.ZodError): Problem[] {
  return error.issues.map((issue) => {
    const field = issue.path.length ? issue.path.join('.') : '(root)';
    let reason: string;
    if (issue.code === 'unrecognized_keys') reason = 'is not an allowed field';
    else if (issue.code === 'invalid_type') reason = 'is required or has the wrong type';
    else reason = issue.message;
    return { field, reason };
  });
}

/** The single place email is normalised: trim + lower-case. Used for storage, lookup and uniqueness. */
export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

export const emailSchema = z
  .string('must be text')
  .trim()
  .max(EMAIL_MAX, 'is too long')
  .pipe(z.email('must be a valid email address'))
  .transform(normalizeEmail);

export const nameSchema = z
  .string('must be text')
  .trim()
  .min(NAME_MIN, `must be ${NAME_MIN}-${NAME_MAX} characters`)
  .max(NAME_MAX, `must be ${NAME_MIN}-${NAME_MAX} characters`)
  // eslint-disable-next-line no-control-regex
  .refine((s) => !/[\u0000-\u001f\u007f<>]/.test(s), 'contains characters that are not allowed');

function passwordWithMin(min: number) {
  return z
    .string('must be text')
    .min(min, `must be at least ${min} characters`)
    .max(PASSWORD_MAX, `must be at most ${PASSWORD_MAX} characters`)
    .refine((p) => new Set(p).size >= 5, 'is too repetitive')
    .refine((p) => !isCommonPassword(p), 'is too common — choose something less guessable');
}
export const passwordSchema = passwordWithMin(PASSWORD_MIN);
export const ownerPasswordSchema = passwordWithMin(OWNER_PASSWORD_MIN);

/** Exact match against the blocklist, also after stripping trailing digits/symbols ("password123!" -> "password"). */
export function isCommonPassword(p: string): boolean {
  const lower = p.toLowerCase();
  if (COMMON_PASSWORDS.has(lower)) return true;
  const base = lower.replace(/[0-9!@#$%^&*._\-+=?]+$/, '');
  return base.length > 0 && COMMON_PASSWORDS.has(base);
}

/** A password must not simply be the person's own email or name. */
function addPersonalChecks(v: { name: string; email: string; password: string }, ctx: z.RefinementCtx) {
  const pw = v.password.toLowerCase();
  const local = v.email.split('@')[0] ?? '';
  if (pw === v.email || (local.length >= 4 && pw === local) || pw === v.name.toLowerCase()) {
    ctx.addIssue({ code: 'custom', path: ['password'], message: 'must not be your name or email' });
  }
}

export const registerSchema = z
  .object({ name: nameSchema, email: emailSchema, password: passwordSchema })
  .strict()
  .superRefine(addPersonalChecks);
export type RegisterInput = z.infer<typeof registerSchema>;

export const ownerSetupSchema = z
  .object({ name: nameSchema, email: emailSchema, password: ownerPasswordSchema })
  .strict()
  .superRefine(addPersonalChecks);
export type OwnerSetupInput = z.infer<typeof ownerSetupSchema>;

export const loginSchema = z
  .object({
    email: emailSchema,
    // Only bounded here; strength rules apply at registration, not login.
    password: z.string('must be text').min(1, 'is required').max(PASSWORD_MAX, `must be at most ${PASSWORD_MAX} characters`),
    /** Optional post-login destination; sanitised by `safeRedirectPath` before it is ever returned. */
    next: z.string('must be text').max(200, 'is too long').optional(),
  })
  .strict();
export type LoginInput = z.infer<typeof loginSchema>;

// Only credentials, never a user ID, role, URL token or verification flag.
export const otpResendSchema = z.object({
  email: emailSchema, challenge: z.string().regex(/^[a-f0-9]{96}$/),
}).strict();
export const otpConfirmSchema = otpResendSchema.extend({
  // The OTP store counts malformed guesses against this issue too.
  code: z.unknown(),
  next: loginSchema.shape.next,
}).strict();
