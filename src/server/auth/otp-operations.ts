import {
  checkEmailOtp, OTP_MAX_FAILURES, OTP_RESEND_MS, OTP_TTL_MS,
  type EmailOtpRecord, type OtpIdentity,
} from '../../lib/auth/verification/otp';
import type { EmailOtpStore } from '../../lib/auth/verification/otp-store';

function customer(who: OtpIdentity) {
  return { _id: who.userId, email: who.email, role: 'customer' as const, emailVerified: { $ne: true } };
}

type Customer = ReturnType<typeof customer>;
type Filter = Customer & {
  'emailOtp.issueId': string | null;
  'emailOtp.sentAt'?: { $lte: Date };
  'emailOtp.expiresAt'?: { $gt: Date };
  'emailOtp.failedAttempts'?: { $gte: number; $lt: number };
  $expr?: { $gt: string[] };
};
type Update =
  | { $set: { emailOtp: EmailOtpRecord }; $unset: typeof clearLink }
  | { $set: { 'emailOtp.failedAttempts': number } }
  | { $inc: { 'emailOtp.failedAttempts': number } }
  | { $set: { emailVerified: true; emailVerifiedAt: Date; otpSessionsFrom: Date }; $unset: typeof clearLink & { emailOtp: 1 } };

export interface OtpDocuments {
  read(filter: Customer): Promise<EmailOtpRecord | null>;
  /** Exactly one updateOne call. Return true only for a modified document. */
  update(filter: Filter, update: Update): Promise<boolean>;
}

const clearLink = {
  emailVerificationTokenHash: 1, emailVerificationExpiresAt: 1, emailVerificationSentAt: 1,
} as const;
const validIssue = (value: string) => typeof value === 'string' && /^[a-f0-9]{48}$/.test(value);
const validIdentity = (who: OtpIdentity) => typeof who.userId === 'string' &&
  /^[a-f0-9]{24}$/i.test(who.userId) && typeof who.email === 'string' && who.email.length > 0;

export function createMongoOtpStore(db: OtpDocuments): EmailOtpStore {
  return {
    async read(who) {
      return validIdentity(who) ? db.read(customer(who)) : null;
    },
    async replace(who, observed, next) {
      const { issueId, codeHash, sentAt, expiresAt, failedAttempts } = next;
      if (!validIdentity(who) || !validIssue(issueId) || issueId === observed ||
          (observed !== null && !validIssue(observed)) ||
          typeof codeHash !== 'string' || !/^[a-f0-9]{64}$/.test(codeHash) ||
          failedAttempts !== 0 || expiresAt.getTime() - sentAt.getTime() !== OTP_TTL_MS) return false;

      const filter: Filter = { ...customer(who), 'emailOtp.issueId': observed };
      if (observed !== null) filter['emailOtp.sentAt'] = { $lte: new Date(sentAt.getTime() - OTP_RESEND_MS) };
      // Explicit allowlist prevents the transient code or other extra fields reaching MongoDB.
      return db.update(filter, {
        $set: { emailOtp: { issueId, codeHash, sentAt, expiresAt, failedAttempts } },
        $unset: { ...clearLink },
      });
    },
    async invalidate(who, issueId) {
      if (!validIdentity(who) || !validIssue(issueId)) return;
      await db.update({ ...customer(who), 'emailOtp.issueId': issueId },
        { $set: { 'emailOtp.failedAttempts': OTP_MAX_FAILURES } });
    },
    async verify(who, issueId, candidate, secret, clock) {
      if (!validIdentity(who) || !validIssue(issueId)) return false;
      const current = await db.read(customer(who));
      if (!current || current.issueId !== issueId) return false;
      const now = clock();
      const verdict = checkEmailOtp(secret, who, current, candidate, now);
      if (verdict === 'blocked') return false;

      // Recheck at write time, including server time if the request waited in a queue.
      const filter: Filter = {
        ...customer(who), 'emailOtp.issueId': issueId,
        'emailOtp.failedAttempts': { $gte: 0, $lt: OTP_MAX_FAILURES },
        'emailOtp.sentAt': { $lte: now }, 'emailOtp.expiresAt': { $gt: now },
        $expr: { $gt: ['$emailOtp.expiresAt', '$$NOW'] },
      };
      if (verdict === 'wrong') {
        await db.update(filter, { $inc: { 'emailOtp.failedAttempts': 1 } });
        return false;
      }
      return db.update(filter, {
        $set: { emailVerified: true, emailVerifiedAt: now, otpSessionsFrom: now },
        $unset: { ...clearLink, emailOtp: 1 },
      });
    },
  };
}
