/**
 * OPT-IN integration test: the real User/Session/RateLimit models, Mongo repo and rate limiter against
 * a real MongoDB. Skipped unless TEST_MONGODB_URI is set (see catalogue.mongo.test.ts for the safety
 * rules: dedicated unbox_love_test_auth database, fake data only, emptied afterwards via ./helpers/test-db.ts; no dropDatabase needed).
 *
 *   TEST_MONGODB_URI="mongodb+srv://..."  npm run test:integration
 *
 * This is what actually proves the database-level guarantees: unique email, the partial unique
 * "one owner" index under concurrency, immutable role, hidden password hash, TTL index, shared
 * rate-limit counters, and the full register -> confirm -> me -> logout cycle on real documents.
 *
 * Use an isolated test server. The cleanup helper empties the named test collections.
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { finishSuite, newTestDbName } from './helpers/test-db';
import { csrfTokenFor, generateSessionToken, hashSessionToken } from '../../src/lib/auth/tokens';
import { handleConfirmEmailVerification, handleLogin, handleLogout, handleMe, handleRegister, handleResendEmailVerification } from '../../src/lib/auth/handlers';
import { provisionOwner } from '../../src/lib/auth/provision';
import type { AuthDeps } from '../../src/lib/auth/types';
import { findMissingAuthIndexes } from '../../src/server/auth/indexes';
import { mongoAuthRepo } from '../../src/server/auth/mongo-repo';
import { mongoEmailOtpStore } from '../../src/server/auth/mongo-otp-repo';
import { mongoRateLimiter } from '../../src/server/auth/mongo-rate-limiter';
import { RateLimitCounter } from '../../src/server/models/rate-limit';
import { Session } from '../../src/server/models/session';
import { User } from '../../src/server/models/user';
import { cookieFrom, fastHasher, ORIGIN, PASSWORD, req, SECRET, validRegistration } from '../unit/helpers/auth-fixtures';

const uri = process.env.TEST_MONGODB_URI;
const dbName = newTestDbName('auth');

// Real MongoDB operations and rate limits. Only delivery is replaced with a test inbox.
const deliveries = new Map<string, string[]>();
function latest(email: string) {
  const code = deliveries.get(email)?.at(-1);
  if (!code) throw new Error('Missing test message');
  return code;
}
const deps: AuthDeps = {
  otp: {
    store: mongoEmailOtpStore,
    email: {
      name: 'test-inbox',
      async send({ to, text }) {
        const match = /^Your Unbox Love verification code is ([0-9]{6})\. It expires in 10 minutes\.$/.exec(text);
        if (!match) throw new Error('Unexpected message format');
        deliveries.set(to, [...(deliveries.get(to) ?? []), match[1]]);
      },
    },
  },
  repo: mongoAuthRepo, hasher: fastHasher, limiter: mongoRateLimiter,
  config: { authSecret: SECRET, appOrigin: ORIGIN, secureCookies: true, trustProxy: false },
  now: () => new Date(), newToken: generateSessionToken,
};
const provider = async () => deps;

function pending(r: Awaited<ReturnType<typeof handleRegister>>) {
  assert.equal(r.status, 202);
  assert.ok(!r.headers['Set-Cookie']);
  const body = r.body as { otpRequired: boolean; challenge: string; resendAfterSec: number };
  assert.deepEqual(Object.keys(body).sort(), ['challenge', 'otpRequired', 'resendAfterSec']);
  assert.ok(body.otpRequired && /^[0-9a-f]{96}$/.test(body.challenge));
  assert.equal(body.resendAfterSec, 30);
  return body.challenge;
}

async function register(email: string, ageMs = 0) {
  // Backdate issuance only, so the session timestamps still use real server time.
  const issued = Date.now() - ageMs;
  const r = await handleRegister(async () => ({ ...deps, now: () => new Date(issued) }),
    req('/api/auth/register', { body: validRegistration({ email }) }));
  return pending(r);
}

const confirm = (email: string, challenge: string, code: string) =>
  handleConfirmEmailVerification(provider, req('/api/auth/verification/confirm', { body: { email, challenge, code } }));

describe('auth against a real MongoDB', { skip: uri ? false : 'set TEST_MONGODB_URI to run' }, () => {
  before(async () => {
    await mongoose.connect(uri!, { dbName, serverSelectionTimeoutMS: 8000, bufferCommands: false });
    await Promise.all([User.createIndexes(), Session.createIndexes(), RateLimitCounter.createIndexes()]);
  });
  after(async () => {
    await finishSuite(dbName, [User, Session, RateLimitCounter]);
  });

  it('all required indexes exist, including the TTL cleanup indexes', async () => {
    assert.deepEqual(await findMissingAuthIndexes(), []);
    const idx = (await Session.collection.indexes()) as { name?: string; expireAfterSeconds?: number }[];
    assert.equal(idx.find((i) => i.name === 'purge_ttl')?.expireAfterSeconds, 0);
  });

  it('the unique email index decides concurrent duplicate registrations', async () => {
    const results = await Promise.all(Array.from({ length: 6 }, () =>
      handleRegister(provider, req('/api/auth/register', { body: validRegistration({ email: 'dup@example.com' }), headers: {} }))));
    results.forEach(pending);
    assert.equal(deliveries.get('dup@example.com')?.length, 1);
    assert.equal(await Session.countDocuments(), 0);
    assert.equal(await User.countDocuments({ email: 'dup@example.com' }), 1);
  });

  it('exactly ONE owner can exist, even under concurrent provisioning (partial unique index)', async () => {
    const SETUP = 'integration-setup-secret-0123456789-abcdefghijkl';
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) =>
      provisionOwner(deps, { expectedSecret: SETUP, providedSecret: SETUP, name: 'Owner Fixture', email: `owner${i}@example.com`, password: 'Owner-Passphrase-Fixture-77' })));
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.ok(results.filter((r) => !r.ok).every((r) => !r.ok && (r.code === 'owner_exists')));
    assert.equal(await User.countDocuments({ role: 'owner' }), 1);
  });

  it('role is immutable: no update can promote an existing customer', async () => {
    const c = await User.findOne({ email: 'dup@example.com' });
    assert.ok(c);
    await User.updateOne({ _id: c._id }, { $set: { role: 'owner' } });
    c.role = 'owner' as never;
    await c.save().catch(() => undefined);
    assert.equal((await User.findById(c._id).lean())?.role, 'customer');
  });

  it('the password hash is never loaded unless explicitly selected, and is stored as a hash', async () => {
    const plain = await User.findOne({ email: 'dup@example.com' }).lean();
    assert.equal((plain as Record<string, unknown>).passwordHash, undefined);
    const withHash = await mongoAuthRepo.findUserByEmail('dup@example.com');
    assert.match(withHash!.passwordHash, /^\$scrypt\$/);
  });

  it('registers without a session, consumes once under contention and revokes on logout', async () => {
    const email = 'flow@example.com';
    const challenge = await register(email);
    const code = latest(email);
    const user = await User.findOne({ email }).lean();
    assert.ok(user && !user.emailVerified && !Object.hasOwn(user, 'emailOtp'));
    const id = String(user._id);
    const record = await mongoEmailOtpStore.read({ userId: id, email });
    assert.ok(record);
    assert.deepEqual(Object.keys(record).sort(), ['codeHash', 'expiresAt', 'failedAttempts', 'issueId', 'sentAt']);
    assert.ok(/^[a-f0-9]{64}$/.test(record.codeHash));
    assert.equal(record.expiresAt.getTime() - record.sentAt.getTime(), 600_000);
    assert.equal(await Session.countDocuments({ userId: user._id }), 0);
    assert.equal((await handleMe(provider, req('/api/auth/me'))).status, 401);
    const attempts = await Promise.all(Array.from({ length: 4 }, () => confirm(email, challenge, code)));
    assert.deepEqual(attempts.map(r => r.status).sort(), [200, 400, 400, 400]);
    const signed = attempts.find(r => r.status === 200)!;
    assert.ok(attempts.every(r => r === signed || !r.headers['Set-Cookie']));
    assert.equal(await Session.countDocuments({ userId: user._id }), 1);
    const updated = await User.findById(user._id).select('+emailOtp').lean();
    assert.ok(updated?.emailVerified && updated.otpSessionsFrom && !updated.emailOtp);
    assert.equal((await confirm(email, challenge, code)).status, 400);
    const cookie = cookieFrom(signed.headers);
    assert.ok(cookie);
    const token = cookie.split('=')[1];
    assert.equal(await Session.countDocuments({ tokenHash: token }), 0, 'raw token must not be stored');
    assert.equal(await Session.countDocuments({ tokenHash: hashSessionToken(token) }), 1);
    assert.equal((await handleMe(provider, req('/api/auth/me', { cookie }))).status, 200);
    const out = await handleLogout(provider, req('/api/auth/logout', { method: 'POST', cookie, headers: { 'x-csrf-token': csrfTokenFor(hashSessionToken(token), SECRET) } }));
    assert.equal(out.status, 200);
    assert.equal((await handleMe(provider, req('/api/auth/me', { cookie }))).status, 401);
  });

  it('locks after five concurrent mistakes and replaces the issue on resend', async () => {
    const email = 'locked@example.com';
    const challenge = await register(email, 31_000);
    const code = latest(email);
    const wrong = code === '000000' ? '000001' : '000000';
    const mistakes = await Promise.all(Array.from({ length: 7 }, () => confirm(email, challenge, wrong)));
    assert.ok(mistakes.every(r => r.status === 400 && !r.headers['Set-Cookie']));
    const user = await mongoAuthRepo.findUserByEmail(email);
    assert.ok(user);
    const record = await mongoEmailOtpStore.read({ userId: user.id, email });
    assert.equal(record?.failedAttempts, 5);
    assert.equal((await confirm(email, challenge, code)).status, 400);
    assert.equal(await Session.countDocuments({ userId: user.id }), 0);

    const resend = await handleResendEmailVerification(provider,
      req('/api/auth/verification/resend', { body: { email, challenge } }));
    const fresh = pending(resend);
    assert.equal(deliveries.get(email)?.length, 2);
    assert.ok(fresh !== challenge && latest(email) !== code);
    assert.equal((await confirm(email, challenge, latest(email))).status, 400);
    assert.equal((await confirm(email, fresh, code)).status, 400);
    assert.equal((await confirm(email, fresh, latest(email))).status, 200);
    assert.equal(await Session.countDocuments({ userId: user.id }), 1);
  });

  it('rejects an expired code, verifies on a new login and skips mail on later logins', async () => {
    const email = 'expired@example.com';
    const challenge = await register(email, 601_000);
    assert.equal((await confirm(email, challenge, latest(email))).status, 400);
    const login = () => handleLogin(provider, req('/api/auth/login', { body: { email, password: PASSWORD } }));
    const fresh = pending(await login());
    assert.equal(deliveries.get(email)?.length, 2);
    assert.equal((await confirm(email, fresh, latest(email))).status, 200);
    const signed = await login();
    assert.equal(signed.status, 200);
    assert.ok(cookieFrom(signed.headers));
    assert.equal(deliveries.get(email)?.length, 2);
  });

  it('the shared rate limiter counts atomically across concurrent callers', async () => {
    const rule = { name: 'it-test', limit: 10, windowMs: 60_000 };
    const now = Date.now();
    const results = await Promise.all(Array.from({ length: 30 }, () => mongoRateLimiter.hit('k'.repeat(64), rule, now)));
    assert.equal(results.filter((r) => r.allowed).length, 10);
  });
});
