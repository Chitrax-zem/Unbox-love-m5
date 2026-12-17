import { createHmac, randomBytes, timingSafeEqual } from 'node:crypto';
import type { AuthDeps, UserWithHash } from '../types';
import { emailOtpText, issueEmailOtp, OTP_RESEND_MS, OTP_TTL_MS, type EmailOtpRecord } from './otp';

export type OtpDeps = AuthDeps & { otp: NonNullable<AuthDeps['otp']> };
export type PendingOtp = { kind: 'otp_required'; challenge: string; resendAfterSec: number };

// A challenge is proof of an earlier password check or fresh account creation.
// Keep it in the form, never in a URL. It cannot authenticate a session on its own.
function pending(bytes: Buffer): PendingOtp {
  return { kind: 'otp_required', challenge: bytes.toString('hex'), resendAfterSec: OTP_RESEND_MS / 1000 };
}

// For duplicate registrations and invalid resends, never grant access to a real issue.
export function opaquePending(): PendingOtp {
  return pending(randomBytes(48));
}

const identity = (user: UserWithHash) => ({ userId: user.id, email: user.email });

function tag(deps: OtpDeps, user: UserWithHash, issueId: string, nonce: Buffer) {
  return createHmac('sha256', deps.config.authSecret)
    .update(JSON.stringify(['unbox-love/pending-otp/v1', user.id, user.email, user.passwordHash, issueId]))
    .update(nonce).digest();
}

function proof(deps: OtpDeps, user: UserWithHash, record: EmailOtpRecord): PendingOtp {
  const nonce = randomBytes(16);
  return pending(Buffer.concat([nonce, tag(deps, user, record.issueId, nonce)]));
}

async function resolve(deps: OtpDeps, email: string, challenge: unknown) {
  if (typeof email !== 'string' || typeof challenge !== 'string' || !/^[a-f0-9]{96}$/.test(challenge)) return null;
  const user = await deps.repo.findUserByEmail(email);
  if (!user || user.email !== email || user.role !== 'customer' || user.emailVerified) return null;
  const current = await deps.otp.store.read(identity(user));
  if (!current) return null;
  // Allow one extra code lifetime to request a resend. Verification always expires at 10 minutes.
  const age = deps.now().getTime() - current.sentAt.getTime();
  if (!(age >= 0 && age < 2 * OTP_TTL_MS)) return null;
  const bytes = Buffer.from(challenge, 'hex');
  const expected = tag(deps, user, current.issueId, bytes.subarray(0, 16));
  if (!timingSafeEqual(expected, bytes.subarray(16))) return null;
  return { user, current };
}

async function send(deps: OtpDeps, user: UserWithHash, previous: EmailOtpRecord | null): Promise<PendingOtp> {
  const { email, store } = deps.otp;
  if (!email) return opaquePending();
  const who = identity(user);
  const next = issueEmailOtp(deps.config.authSecret, who, deps.now(), previous);
  // A correct password within the cooldown can use the existing email, without resetting attempts.
  if (!next) return previous ? proof(deps, user, previous) : opaquePending();
  if (!await store.replace(who, previous?.issueId ?? null, next.record)) return opaquePending();
  const deliver = async () => {
    try {
      await email.send({ to: who.email, subject: 'Your Unbox Love verification code', text: emailOtpText(next.code) });
    } catch {
      // Never let an exception containing delivery data escape into platform logs.
      await store.invalidate(who, next.record.issueId).catch(() => undefined);
    }
  };
  if (deps.otp.defer) deps.otp.defer(deliver);
  else await deliver();
  return proof(deps, user, next.record);
}

export async function beginChallenge(deps: OtpDeps, user: UserWithHash): Promise<PendingOtp> {
  if (user.role !== 'customer' || user.emailVerified) return opaquePending();
  return send(deps, user, await deps.otp.store.read(identity(user)));
}

export async function resendOtp(deps: OtpDeps, email: string, challenge: unknown): Promise<PendingOtp> {
  const resolved = await resolve(deps, email, challenge);
  if (!resolved) return opaquePending();
  return send(deps, resolved.user, resolved.current);
}

export async function consumeChallenge(deps: OtpDeps, email: string, challenge: unknown, code: unknown): Promise<string | null> {
  const resolved = await resolve(deps, email, challenge);
  if (!resolved) return null;
  const { user, current } = resolved;
  const won = await deps.otp.store.verify(identity(user), current.issueId, code, deps.config.authSecret, () => deps.now());
  return won ? user.id : null;
}
