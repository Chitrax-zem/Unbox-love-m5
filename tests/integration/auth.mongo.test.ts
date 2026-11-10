/**
 * OPT-IN integration test: the real User/Session/RateLimit models, Mongo repo and rate limiter against
 * a real MongoDB. Skipped unless TEST_MONGODB_URI is set (see catalogue.mongo.test.ts for the safety
 * rules: throwaway unbox_love_test_<random> database, fake data only, emptied afterwards via ./helpers/test-db.ts; no dropDatabase needed).
 *
 *   TEST_MONGODB_URI="mongodb+srv://..."  npm run test:integration
 *
 * This is what actually proves the database-level guarantees: unique email, the partial unique
 * "one owner" index under concurrency, immutable role, hidden password hash, TTL index, shared
 * rate-limit counters, and the full register -> me -> logout cycle on real documents.
 *
 * STATUS (Milestone 3): written but NOT run in the build workspace (no MongoDB reachable).
 */
import assert from 'node:assert/strict';
import { after, before, describe, it } from 'node:test';
import mongoose from 'mongoose';
import { finishSuite, newTestDbName } from './helpers/test-db';
import { csrfTokenFor, generateSessionToken, hashSessionToken } from '../../src/lib/auth/tokens';
import { handleLogout, handleMe, handleRegister } from '../../src/lib/auth/handlers';
import { provisionOwner } from '../../src/lib/auth/provision';
import type { AuthDeps } from '../../src/lib/auth/types';
import { findMissingAuthIndexes } from '../../src/server/auth/indexes';
import { mongoAuthRepo } from '../../src/server/auth/mongo-repo';
import { mongoRateLimiter } from '../../src/server/auth/mongo-rate-limiter';
import { RateLimitCounter } from '../../src/server/models/rate-limit';
import { Session } from '../../src/server/models/session';
import { User } from '../../src/server/models/user';
import { cookieFrom, fastHasher, ORIGIN, PASSWORD, req, SECRET, validRegistration } from '../unit/helpers/auth-fixtures';

const uri = process.env.TEST_MONGODB_URI;
const dbName = newTestDbName('auth');

const deps: AuthDeps = {
  repo: mongoAuthRepo, hasher: fastHasher, limiter: mongoRateLimiter,
  config: { authSecret: SECRET, appOrigin: ORIGIN, secureCookies: true, trustProxy: false },
  now: () => new Date(), newToken: generateSessionToken,
};
const provider = async () => deps;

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
    assert.deepEqual(results.map((r) => r.status).sort(), [201, 409, 409, 409, 409, 409]);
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

  it('register -> me -> logout -> me works end to end on real documents; only the token HASH is stored', async () => {
    const reg = await handleRegister(provider, req('/api/auth/register', { body: validRegistration({ email: 'flow@example.com' }) }));
    assert.equal(reg.status, 201);
    const cookie = cookieFrom(reg.headers);
    const token = cookie.split('=')[1];
    assert.equal(await Session.countDocuments({ tokenHash: token }), 0, 'raw token must not be stored');
    assert.equal(await Session.countDocuments({ tokenHash: hashSessionToken(token) }), 1);
    assert.equal((await handleMe(provider, req('/api/auth/me', { cookie }))).status, 200);
    const out = await handleLogout(provider, req('/api/auth/logout', { method: 'POST', cookie, headers: { 'x-csrf-token': csrfTokenFor(hashSessionToken(token), SECRET) } }));
    assert.equal(out.status, 200);
    assert.equal((await handleMe(provider, req('/api/auth/me', { cookie }))).status, 401);
  });

  it('the shared rate limiter counts atomically across concurrent callers', async () => {
    const rule = { name: 'it-test', limit: 10, windowMs: 60_000 };
    const now = Date.now();
    const results = await Promise.all(Array.from({ length: 30 }, () => mongoRateLimiter.hit('k'.repeat(64), rule, now)));
    assert.equal(results.filter((r) => r.allowed).length, 10);
  });
});
void PASSWORD;
