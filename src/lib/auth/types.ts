/** Records, the repository contract and the dependency bundle used by the auth code. */
import type { AuthConfig } from './env';
import type { Role } from './constants';
import type { PasswordHasher } from './password';
import type { RateLimiter } from './rate-limit';

export type UserRecord = {
  id: string;
  name: string;
  email: string;
  role: Role;
  emailVerified: boolean;
  /** Reject sessions issued before the customer completed the new OTP flow. */
  otpSessionsFrom?: Date | null;
  /** Explicit opt-in for the new-customer checkout verification gate; absent legacy values are false. */
  contactVerificationRequired: boolean;
  createdAt: Date;
};
export type UserWithHash = UserRecord & { passwordHash: string };

export type SessionRecord = {
  id: string;
  userId: string;
  tokenHash: string;
  createdAt: Date;
  lastSeenAt: Date;
  expiresAt: Date;
  revokedAt: Date | null;
};

export type CreateUserResult<Reason extends string> = { ok: true; user: UserRecord } | { ok: false; reason: Reason };

/**
 * Persistence contract. Implementations MUST enforce, at the database level:
 *   - unique normalised email,
 *   - at most ONE user with role 'owner'.
 * `createCustomer` has no role parameter: customers are created with the 'customer' role by construction.
 */
export interface AuthRepo {
  createCustomer(input: { name: string; email: string; passwordHash: string }): Promise<CreateUserResult<'email_taken'>>;
  createOwner(input: { name: string; email: string; passwordHash: string }): Promise<CreateUserResult<'email_taken' | 'owner_exists'>>;
  findUserByEmail(email: string): Promise<UserWithHash | null>;
  findUserById(id: string): Promise<UserRecord | null>;
  updatePasswordHash(userId: string, passwordHash: string, previous?: string): Promise<void>;
  countOwners(): Promise<number>;
  createSession(input: { expectedHash?: string; userId: string; tokenHash: string; now: Date; expiresAt: Date }): Promise<SessionRecord>;
  findSessionByTokenHash(tokenHash: string): Promise<SessionRecord | null>;
  touchSession(sessionId: string, at: Date): Promise<void>;
  revokeSessionByTokenHash(tokenHash: string, at: Date): Promise<void>;
  revokeAllSessionsForUser(userId: string, at: Date): Promise<number>;
}

export type AuthDeps = {
  repo: AuthRepo;
  hasher: PasswordHasher;
  limiter: RateLimiter;
  config: AuthConfig;
  now: () => Date;
  newToken: () => string;
  otp?: {
    store: import('./verification/otp-store').EmailOtpStore;
    email: import('./verification/providers').EmailProvider | null;
    defer?: (work: () => Promise<void>) => void;
  };
};