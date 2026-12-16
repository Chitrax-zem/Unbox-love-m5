/** Email-only verification contracts. Raw tokens never enter persistence or public DTOs. */
import type { EmailProvider } from './providers';

export type EmailVerificationState = {
  userId: string;
  email: string;
  emailVerified: boolean;
  sentAt: Date | null;
};

export type EmailIssueOutcome =
  | { ok: true }
  | { ok: false; reason: 'cooldown' | 'already_verified' | 'not_found' };

export interface EmailVerificationRepo {
  getState(userId: string): Promise<EmailVerificationState | null>;
  issueToken(input: { userId: string; tokenHash: string; now: Date; expiresAt: Date; cooldownMs: number }): Promise<EmailIssueOutcome>;
  discardToken(userId: string, tokenHash: string): Promise<void>;
  consumeToken(input: { tokenHash: string; now: Date }): Promise<boolean>;
}

export type EmailVerificationDeps = {
  repo: EmailVerificationRepo;
  email: EmailProvider | null;
  newToken: () => string;
};
