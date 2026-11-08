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
import type { AuthDeps, SessionRecord, UserRecord } from './types';

async function issueSession(deps: AuthDeps, userId: string): Promise<{ token: string; session: SessionRecord }> {
  const token = deps.newToken();
  const now = deps.now();
  const session = await deps.repo.createSession({
    userId,
    tokenHash: hashSessionToken(token),
    now,
    expiresAt: new Date(now.getTime() + SESSION_ABSOLUTE_MS),
  });
  return { token, session };
}

export type RegisterResult =
  | { ok: true; user: UserRecord; token: string; session: SessionRecord }
  | { ok: false; code: 'email_taken' };

export async function registerCustomer(deps: AuthDeps, input: RegisterInput): Promise<RegisterResult> {
  const passwordHash = await deps.hasher.hash(input.password);
  const created = await deps.repo.createCustomer({ name: input.name, email: input.email, passwordHash });
  if (!created.ok) return { ok: false, code: 'email_taken' }; // unique index decided; never a pre-check race
  const { token, session } = await issueSession(deps, created.user.id);
  return { ok: true, user: created.user, token, session };
}

// A real hash of a throw-away password, computed once per hasher, so a login for an unknown email
// performs the same verification work as one for a known email.
const dummyHashes = new WeakMap<object, Promise<string>>();
function dummyHashFor(deps: AuthDeps): Promise<string> {
  let p = dummyHashes.get(deps.hasher);
  if (!p) { p = deps.hasher.hash('not-a-real-password-' + deps.newToken()); dummyHashes.set(deps.hasher, p); }
  return p;
}

export type LoginResult =
  | { ok: true; user: UserRecord; token: string; session: SessionRecord }
  | { ok: false; code: 'invalid_credentials' };

export async function loginUser(deps: AuthDeps, input: Pick<LoginInput, 'email' | 'password'>): Promise<LoginResult> {
  const user = await deps.repo.findUserByEmail(input.email);
  const stored = user ? user.passwordHash : await dummyHashFor(deps);
  const valid = await deps.hasher.verify(input.password, stored);
  if (!user || !valid) return { ok: false, code: 'invalid_credentials' };

  if (deps.hasher.needsRehash(user.passwordHash)) {
    await deps.repo.updatePasswordHash(user.id, await deps.hasher.hash(input.password)).catch(() => undefined);
  }
  // Always a NEW token on login (session fixation defence). Callers revoke any previous one.
  const { token, session } = await issueSession(deps, user.id);
  const { passwordHash: _omit, ...safe } = user;
  return { ok: true, user: safe, token, session };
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

  if (now - session.lastSeenAt.getTime() > SESSION_TOUCH_INTERVAL_MS) {
    await deps.repo.touchSession(session.id, deps.now()).catch(() => undefined); // best effort
  }
  return { user, session };
}

export async function revokeToken(deps: AuthDeps, token: string | undefined): Promise<void> {
  if (!token || !TOKEN_FORMAT.test(token)) return;
  await deps.repo.revokeSessionByTokenHash(hashSessionToken(token), deps.now());
}
