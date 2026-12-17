import type { EmailOtpRecord, OtpIdentity } from './otp';

export interface EmailOtpStore {
  /** A missing record is not proof of eligibility. Always check replace() before sending. */
  read(who: OtpIdentity): Promise<EmailOtpRecord | null>;
  replace(who: OtpIdentity, observedIssueId: string | null, next: EmailOtpRecord): Promise<boolean>;
  /** For failed delivery. Leave the cooldown intact and never disable a newer issue. */
  invalidate(who: OtpIdentity, issueId: string): Promise<void>;
  /** Resolve who and issueId from the trusted pending login, never from an email alone.
   * Only the caller receiving true may create a session. */
  verify(who: OtpIdentity, issueId: string, candidate: unknown, secret: string, clock: () => Date): Promise<boolean>;
}
