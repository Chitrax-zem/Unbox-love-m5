import { makeDeps } from './auth-fixtures';
import type { OtpDeps } from '../../src/lib/auth/verification/challenge';
import type { EmailOtpStore } from '../../src/lib/auth/verification/otp-store';
import type { EmailMessage } from '../../src/lib/auth/verification/providers';
import { checkEmailOtp, OTP_MAX_FAILURES, OTP_RESEND_MS, type OtpIdentity, type EmailOtpRecord } from '../../src/lib/auth/verification/otp';

export function makeOtpDeps(over: Parameters<typeof makeDeps>[0] = {}) {
  return withTestMailbox(makeDeps(over));
}

// Share the same user and session repositories as the loopback browser test server.
export function withTestMailbox(base: ReturnType<typeof makeDeps>) {
  const records = new Map<string, EmailOtpRecord>();
  const messages: EmailMessage[] = [];
  const delivery = { fail: false };
  function customer(who: OtpIdentity) {
    const u = base.store.users.get(who.userId);
    return u && u.role === 'customer' && u.email === who.email && !u.emailVerified ? u : null;
  }
  const store: EmailOtpStore = {
    async read(who) {
      return customer(who) ? records.get(who.userId) ?? null : null;
    },
    async replace(who, observed, next) {
      const old = records.get(who.userId);
      if (!customer(who) || (old?.issueId ?? null) !== observed) return false;
      if (old && next.sentAt.getTime() - old.sentAt.getTime() < OTP_RESEND_MS) return false;
      records.set(who.userId, next);
      return true;
    },
    async invalidate(who, id) {
      const old = records.get(who.userId);
      if (old && old.issueId === id) records.set(who.userId, { ...old, failedAttempts: OTP_MAX_FAILURES });
    },
    async verify(who, id, candidate, secret, clock) {
      const user = customer(who);
      const old = records.get(who.userId);
      if (!user || !old || old.issueId !== id) return false;
      const verdict = checkEmailOtp(secret, who, old, candidate, clock());
      if (verdict === 'wrong') records.set(user.id, { ...old, failedAttempts: old.failedAttempts + 1 });
      if (verdict !== 'match') return false;
      records.delete(user.id);
      user.emailVerified = true;
      user.otpSessionsFrom = clock();
      return true;
    },
  };
  const deps: OtpDeps = { ...base.deps, otp: { store, email: {
    name: 'in-memory',
    async send(message) {
      if (delivery.fail) throw new Error('Test delivery failure');
      messages.push(message);
    },
  } } };
  function latestCode() {
    const match = /^Your Unbox Love verification code is ([0-9]{6})\. It expires in 10 minutes\.$/.exec(messages.at(-1)?.text ?? '');
    if (!match) throw new Error('Missing verification email or incorrect format');
    return match[1];
  }
  return { ...base, deps, provider: async () => deps, messages, records, latestCode, delivery };
}
