import { EMAIL_RESEND_COOLDOWN_MS, EMAIL_TOKEN_TTL_MS } from './constants';
import { EMAIL_TOKEN_FORMAT, hashEmailToken } from './crypto';
import type { AuthDeps } from '../types';
import type { EmailVerificationDeps } from './types';

export type EmailVerificationAuthDeps = AuthDeps & { verification?: EmailVerificationDeps };
export type EmailSendResult = { ok: true; resendAfterSec: number } | { ok: false; reason: 'unavailable' | 'not_found' | 'already_verified' | 'cooldown' | 'delivery_failed'; retryAfterSec?: number };

export async function sendEmailVerification(deps: EmailVerificationAuthDeps, userId: string): Promise<EmailSendResult> {
  const v = deps.verification;
  if (!v?.email) return { ok: false, reason: 'unavailable' };
  const state = await v.repo.getState(userId);
  if (!state) return { ok: false, reason: 'not_found' };
  if (state.emailVerified) return { ok: false, reason: 'already_verified' };

  const token = v.newToken();
  const tokenHash = hashEmailToken(token);
  const now = deps.now();
  const issued = await v.repo.issueToken({ userId, tokenHash, now, expiresAt: new Date(now.getTime() + EMAIL_TOKEN_TTL_MS), cooldownMs: EMAIL_RESEND_COOLDOWN_MS });
  if (!issued.ok) return issued.reason === 'cooldown' ? { ok: false, reason: 'cooldown' } : { ok: false, reason: issued.reason };

  const link = `${deps.config.appOrigin}/verify-email#token=${token}`;
  try {
    await v.email.send({ to: state.email, subject: 'Confirm your email for Unbox Love', text: `Confirm your email address within 30 minutes by opening this link:\n\n${link}\n\nIf you did not create an account, you can ignore this message.` });
  } catch {
    await v.repo.discardToken(userId, tokenHash).catch(() => undefined);
    return { ok: false, reason: 'delivery_failed' };
  }
  return { ok: true, resendAfterSec: EMAIL_RESEND_COOLDOWN_MS / 1000 };
}

export async function confirmEmailVerification(deps: EmailVerificationAuthDeps, rawToken: unknown): Promise<boolean> {
  if (typeof rawToken !== 'string' || !EMAIL_TOKEN_FORMAT.test(rawToken) || !deps.verification) return false;
  return deps.verification.repo.consumeToken({ tokenHash: hashEmailToken(rawToken), now: deps.now() });
}
