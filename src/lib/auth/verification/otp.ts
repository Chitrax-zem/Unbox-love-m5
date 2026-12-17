import { createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { MIN_SECRET_LENGTH } from '../constants';

export const OTP_TTL_MS = 10 * 60_000;
export const OTP_RESEND_MS = 30_000;
export const OTP_MAX_FAILURES = 5;

export type OtpIdentity = Readonly<{ userId: string; email: string }>;

// Store only this part of an issuance. The code is transient email content.
export type EmailOtpRecord = Readonly<{
  issueId: string;
  codeHash: string;
  sentAt: Date;
  expiresAt: Date;
  failedAttempts: number;
}>;

function digest(secret: string, who: OtpIdentity, issueId: string, code: string): Buffer {
  if (typeof secret !== 'string' || secret.trim().length < MIN_SECRET_LENGTH || !who.userId || !who.email) {
    throw new Error('Invalid email verification configuration');
  }
  return createHmac('sha256', secret)
    .update(JSON.stringify(['unbox-love/email-otp/v1', who.userId, who.email, issueId, code]))
    .digest();
}

function matches(secret: string, who: OtpIdentity, record: EmailOtpRecord, code: string): boolean {
  return /^[a-f0-9]{64}$/.test(record.codeHash) &&
    timingSafeEqual(digest(secret, who, record.issueId, code), Buffer.from(record.codeHash, 'hex'));
}

// Callers must also enforce cooldown and replace the observed issue atomically in MongoDB.
export function issueEmailOtp(secret: string, who: OtpIdentity, now: Date, previous: EmailOtpRecord | null) {
  const ms = now.getTime();
  if (!Number.isFinite(ms)) throw new Error('Invalid verification time');
  if (previous && !(ms - previous.sentAt.getTime() >= OTP_RESEND_MS)) return null;

  const issueId = randomBytes(24).toString('hex');
  let code: string;
  do {
    code = String(randomInt(0, 1_000_000)).padStart(6, '0');
  } while (previous && matches(secret, who, previous, code));

  const record: EmailOtpRecord = {
    issueId, codeHash: digest(secret, who, issueId, code).toString('hex'),
    sentAt: new Date(ms), expiresAt: new Date(ms + OTP_TTL_MS), failedAttempts: 0,
  };
  return { record, code };
}

// Internal result only. A match must win an atomic consume before session creation.
// Count a wrong guess atomically against this issue, including malformed input.
export function checkEmailOtp(
  secret: string, who: OtpIdentity, record: EmailOtpRecord | null, candidate: unknown, now: Date,
): 'blocked' | 'wrong' | 'match' {
  if (!record || !Number.isInteger(record.failedAttempts) || record.failedAttempts < 0 ||
      record.failedAttempts >= OTP_MAX_FAILURES || !(now >= record.sentAt && now < record.expiresAt)) {
    return 'blocked';
  }
  if (typeof candidate !== 'string' || !/^[0-9]{6}$/.test(candidate)) return 'wrong';
  return matches(secret, who, record, candidate) ? 'match' : 'wrong';
}

export function emailOtpText(code: string): string {
  if (!/^[0-9]{6}$/.test(code)) throw new Error('Invalid verification code format');
  return 'Your Unbox Love verification code is ' + code + '. It expires in 10 minutes.';
}
