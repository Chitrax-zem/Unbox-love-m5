/**
 * Test-only auth fixtures: an in-memory AuthRepo that enforces the same uniqueness rules the
 * MongoDB indexes enforce (unique email, at most one owner), a fast scrypt hasher, a controllable
 * clock, and a Request builder. Everything here is fake.
 */
import { setImmediate } from 'node:timers';
import { createScryptHasher, type PasswordHasher } from '../../src/lib/auth/password';
import { createMemoryRateLimiter } from '../../src/lib/auth/rate-limit';
import { generateSessionToken } from '../../src/lib/auth/tokens';
import type { AuthDeps, AuthRepo, SessionRecord, UserWithHash } from '../../src/lib/auth/types';

export const ORIGIN = 'https://shop.example';
export const SECRET = 'fixture-auth-secret-0123456789-abcdefghijklmnop';
export const PASSWORD = 'Correct-Horse-Battery-9';

/** ln=10 is fast enough for tests; production uses ln=17 (see password tests). */
export const fastHasher = createScryptHasher({ ln: 10, r: 8, p: 1, keyLen: 32, saltLen: 16 });

export function countingHasher(inner: PasswordHasher = fastHasher) {
  const calls = { hash: 0, verify: 0 };
  const hasher: PasswordHasher = {
    hash: (p) => { calls.hash += 1; return inner.hash(p); },
    verify: (p, s) => { calls.verify += 1; return inner.verify(p, s); },
    needsRehash: (s) => inner.needsRehash(s),
  };
  return { hasher, calls };
}

const tick = () => new Promise<void>((r) => setImmediate(r)); // lets concurrent callers interleave

export function memoryAuthRepo() {
  const users = new Map<string, UserWithHash>();
  const sessions = new Map<string, SessionRecord>(); // by tokenHash
  let seq = 0;
  const id = () => (++seq).toString(16).padStart(24, '0');
  const calls = { findUserByEmail: 0 };

  const repo: AuthRepo = {
    async createCustomer({ name, email, passwordHash }) {
      await tick();
      if ([...users.values()].some((u) => u.email === email)) return { ok: false, reason: 'email_taken' };
      const u: UserWithHash = {
        id: id(),
        name,
        email,
        role: 'customer',
        emailVerified: false,
        contactVerificationRequired: true,
        createdAt: new Date(),
        passwordHash,
      };
      users.set(u.id, u);
      const { passwordHash: _h, ...safe } = u;
      return { ok: true, user: safe };
    },
    async createOwner({ name, email, passwordHash }) {
      await tick();
      // atomic check-and-insert, like the partial unique index
      if ([...users.values()].some((u) => u.role === 'owner')) return { ok: false, reason: 'owner_exists' };
      if ([...users.values()].some((u) => u.email === email)) return { ok: false, reason: 'email_taken' };
      const u: UserWithHash = {
        id: id(),
        name,
        email,
        role: 'owner',
        emailVerified: false,
        contactVerificationRequired: false,
        createdAt: new Date(),
        passwordHash,
      };
      users.set(u.id, u);
      const { passwordHash: _h, ...safe } = u;
      return { ok: true, user: safe };
    },
    async findUserByEmail(email) { calls.findUserByEmail += 1; return [...users.values()].find((u) => u.email === email) ?? null; },
    async findUserById(uid) {
      const u = users.get(uid);
      if (!u) return null;
      const { passwordHash: _h, ...safe } = u;
      return safe;
    },
    async updatePasswordHash(uid, h) { const u = users.get(uid); if (u) u.passwordHash = h; },
    async countOwners() { await tick(); return [...users.values()].filter((u) => u.role === 'owner').length; },
    async createSession({ userId, tokenHash, now, expiresAt }) {
      const s: SessionRecord = { id: id(), userId, tokenHash, createdAt: now, lastSeenAt: now, expiresAt, revokedAt: null };
      sessions.set(tokenHash, s);
      return s;
    },
    async findSessionByTokenHash(h) { return sessions.get(h) ?? null; },
    async touchSession(sid, at) { for (const s of sessions.values()) if (s.id === sid) s.lastSeenAt = at; },
    async revokeSessionByTokenHash(h, at) { const s = sessions.get(h); if (s && !s.revokedAt) s.revokedAt = at; },
    async revokeAllSessionsForUser(uid, at) {
      let n = 0;
      for (const s of sessions.values()) if (s.userId === uid && !s.revokedAt) { s.revokedAt = at; n += 1; }
      return n;
    },
  };
  return { repo, users, sessions, calls };
}

export function makeDeps(over: { secureCookies?: boolean; trustProxy?: boolean; hasher?: PasswordHasher; repo?: AuthRepo; limiter?: AuthDeps['limiter'] } = {}) {
  const store = memoryAuthRepo();
  const clock = { ms: Date.UTC(2026, 0, 1, 12, 0, 0) };
  const deps: AuthDeps = {
    repo: over.repo ?? store.repo,
    hasher: over.hasher ?? fastHasher,
    limiter: over.limiter ?? createMemoryRateLimiter(),
    config: { authSecret: SECRET, appOrigin: ORIGIN, secureCookies: over.secureCookies ?? true, trustProxy: over.trustProxy ?? false },
    now: () => new Date(clock.ms),
    newToken: generateSessionToken,
  };
  const provider = async () => deps;
  return { deps, provider, store, clock, advance: (ms: number) => { clock.ms += ms; } };
}

type ReqOpts = { method?: string; body?: unknown; rawBody?: string; cookie?: string; origin?: string | null; headers?: Record<string, string>; contentType?: string | null };
export function req(path: string, o: ReqOpts = {}): Request {
  const method = o.method ?? (o.body !== undefined || o.rawBody !== undefined ? 'POST' : 'GET');
  const headers: Record<string, string> = { ...(o.headers ?? {}) };
  if (o.origin !== null) headers.origin = o.origin ?? ORIGIN;
  if (o.cookie) headers.cookie = o.cookie;
  const hasBody = o.body !== undefined || o.rawBody !== undefined;
  if (hasBody && o.contentType !== null) headers['content-type'] = o.contentType ?? 'application/json';
  return new Request(ORIGIN + path, { method, headers, body: hasBody ? (o.rawBody ?? JSON.stringify(o.body)) : undefined });
}

/** "ul_session=abc" part of a Set-Cookie header, ready to send back as a Cookie header. */
export function cookieFrom(headers: Record<string, string>): string {
  const sc = headers['Set-Cookie'] ?? '';
  return sc.split(';')[0];
}
export const tokenFrom = (headers: Record<string, string>): string => cookieFrom(headers).split('=')[1];

export const validRegistration = (over: Record<string, unknown> = {}) => ({ name: 'Asha Fixture', email: 'asha@example.com', password: PASSWORD, ...over });

export async function quietly<T>(fn: () => Promise<T>): Promise<{ result: T; logged: string }> {
  const e = console.error, l = console.log, w = console.warn;
  const out: unknown[][] = [];
  console.error = (...a: unknown[]) => { out.push(a); };
  console.log = (...a: unknown[]) => { out.push(a); };
  console.warn = (...a: unknown[]) => { out.push(a); };
  try { return { result: await fn(), logged: JSON.stringify(out) }; } finally { console.error = e; console.log = l; console.warn = w; }
}