/**
 * Authentication domain logic: no HTTP, no cookies. Depends only on the injected `AuthDeps`.
 *
 *  - The role of a new customer is fixed here ('customer' via `createCustomer`); input never carries one.
 *  - Sessions are opaque random tokens; only SHA-256(token) is stored.
 *  - Expiry (absolute AND idle) and revocation are enforced on every authentication.
 *  - Unknown email and wrong password are indistinguishable (same result, same work).
 */
import { SESSION_ABSOLUTE_MS, SESSION_IDLE_MS, SESSION_TOUCH_INTERVAL_MS } from './constants';
import type { LoginInput, RegisterInput } from './schemas';
import { hashSessionToken, TOKEN_FORMAT } from './tokens';
import type { AuthDeps, SessionRecord, UserRecord, UserWithHash } from './types';
import { beginChallenge, consumeChallenge, opaquePending, type OtpDeps, type PendingOtp } from './verification/challenge';

async function issueSession(deps: AuthDeps, userId: string, expectedHash?: string): Promise<{ token: string; session: SessionRecord }> {
  const token = deps.newToken();
  const now = deps.now();
  const session = await deps.repo.createSession({
    userId, expectedHash,
    tokenHash: hashSessionToken(token),
    now,
    expiresAt: new Date(now.getTime() + SESSION_ABSOLUTE_MS),
  });
  return { token, session };
}

async function createAccount(deps: AuthDeps, input: RegisterInput) {
  const passwordHash = await deps.hasher.hash(input.password);
  const created = await deps.repo.createCustomer({ name: input.name, email: input.email, passwordHash });
  return { created, passwordHash };
}

// A real hash of a throw-away password, computed once per hasher, so a login for an unknown email
// performs the same verification work as one for a known email.
const dummyHashes = new WeakMap<object, Promise<string>>();
function dummyHashFor(deps: AuthDeps): Promise<string> {
  let p = dummyHashes.get(deps.hasher);
  if (!p) { p = deps.hasher.hash('not-a-real-password-' + deps.newToken()); dummyHashes.set(deps.hasher, p); }
  return p;
}

type Credentials = Pick<LoginInput, 'email' | 'password'>;

async function checkPassword(deps: AuthDeps, input: Credentials): Promise<UserWithHash | null> {
  const user = await deps.repo.findUserByEmail(input.email);
  const stored = user ? user.passwordHash : await dummyHashFor(deps);
  const valid = await deps.hasher.verify(input.password, stored);
  if (!user || !valid) return null;
  if (!deps.hasher.needsRehash(user.passwordHash)) return user;
  const passwordHash = await deps.hasher.hash(input.password);
  try {
    await deps.repo.updatePasswordHash(user.id, passwordHash, user.passwordHash);
    return { ...user, passwordHash };
  } catch {
    return user;
  }
}

// OTP entry points. Pending results contain no session or account profile.
type SignedIn = { kind: 'signed_in'; user: UserRecord; token: string; session: SessionRecord };
type Unavailable = { kind: 'unavailable' };

export async function beginOtpRegistration(deps: OtpDeps, input: RegisterInput): Promise<PendingOtp | Unavailable> {
  if (!deps.otp.email) return { kind: 'unavailable' };
  const { created, passwordHash } = await createAccount(deps, input);
  if (!created.ok) return opaquePending();
  return beginChallenge(deps, { ...created.user, passwordHash });
}

export async function beginOtpLogin(deps: AuthDeps, input: Credentials):
  Promise<SignedIn | PendingOtp | Unavailable | { kind: 'invalid_credentials' }> {
  const user = await checkPassword(deps, input);
  if (!user) return { kind: 'invalid_credentials' };
  if (user.role === 'customer' && !user.emailVerified) {
    if (!deps.otp?.email) return { kind: 'unavailable' };
    return beginChallenge({ ...deps, otp: deps.otp }, user);
  }
  if (user.role !== 'owner' && user.role !== 'customer') return { kind: 'invalid_credentials' };
  const { passwordHash: _omit, ...safe } = user;
  return { kind: 'signed_in', user: safe, ...await issueSession(deps, user.id, user.passwordHash) };
}

export async function completeOtpLogin(deps: OtpDeps, email: string, challenge: unknown, code: unknown):
  Promise<SignedIn | { kind: 'invalid_or_expired' }> {
  const verifiedId = await consumeChallenge(deps, email, challenge, code);
  if (verifiedId === null) return { kind: 'invalid_or_expired' };
  const user = await deps.repo.findUserById(verifiedId);
  if (!user || user.id !== verifiedId || user.email !== email || user.role !== 'customer' || !user.emailVerified) {
    return { kind: 'invalid_or_expired' };
  }
  return { kind: 'signed_in', user, ...await issueSession(deps, user.id) };
}

export type Authenticated = { user: UserRecord; session: SessionRecord };

/**
 * Resolves a raw session token to a user, or null. The role comes from the DATABASE account, never
 * from anything the client sent. Any inconsistency (revoked, expired, idle, missing or odd user)
 * yields null.
 */
export async function authenticateToken(deps: AuthDeps, token: string | undefined): Promise<Authenticated | null> {
  if (!token || !TOKEN_FORMAT.test(token)) return null;
  const session = await deps.repo.findSessionByTokenHash(hashSessionToken(token));
  if (!session) return null;

  const now = deps.now().getTime();
  if (session.revokedAt) return null;
  if (session.expiresAt.getTime() <= now) return null;
  if (session.lastSeenAt.getTime() + SESSION_IDLE_MS <= now) return null;

  const user = await deps.repo.findUserById(session.userId);
  if (!user || (user.role !== 'customer' && user.role !== 'owner')) return null;

  if (user.role === 'customer') {
    if (!user.emailVerified) return null;
    if (user.otpSessionsFrom && session.createdAt.getTime() < user.otpSessionsFrom.getTime()) return null;
  }

  if (now - session.lastSeenAt.getTime() > SESSION_TOUCH_INTERVAL_MS) {
    await deps.repo.touchSession(session.id, deps.now()).catch(() => undefined); // best effort
  }
  return { user, session };
}

export async function revokeToken(deps: AuthDeps, token: string | undefined): Promise<void> {
  if (!token || !TOKEN_FORMAT.test(token)) return;
  await deps.repo.revokeSessionByTokenHash(hashSessionToken(token), deps.now());
}
