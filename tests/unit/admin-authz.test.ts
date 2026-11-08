/**
 * Authorization for EVERY admin endpoint, driven from one table so a new endpoint cannot be
 * forgotten: anonymous -> 401, forged cookie -> 401, customer -> 403, owner without CSRF -> 403,
 * owner -> allowed. Denied requests must never reach the repository.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import * as h from '../../src/lib/admin/handlers';
import { endpoints } from './helpers/admin-endpoints';
import { adminWorld } from './helpers/admin-fixtures';
import { quietly } from './helpers/auth-fixtures';

const err = (r: h.ApiResult) => (r.body as { error?: { code?: string; message?: string } }).error;

describe('every admin endpoint enforces owner-only access', () => {
  for (const e of endpoints) {
    describe(e.name, () => {
      it('anonymous -> 401 and the repository is never touched', async () => {
        const w = await adminWorld();
        const before = w.mem.calls.total;
        const r = await e.call(w, { who: 'anon' });
        assert.equal(r.status, 401);
        assert.equal(err(r)?.code, 'unauthenticated');
        assert.equal(w.mem.calls.total, before);
      });
      it('forged / unknown session cookie -> 401', async () => {
        const w = await adminWorld();
        const before = w.mem.calls.total;
        assert.equal((await e.call(w, { who: 'forged' })).status, 401);
        assert.equal(w.mem.calls.total, before);
      });
      it('customer (valid session + valid CSRF) -> 403 and the repository is never touched', async () => {
        const w = await adminWorld();
        const before = w.mem.calls.total;
        const r = await e.call(w, { who: 'customer' });
        assert.equal(r.status, 403);
        assert.equal(err(r)?.code, 'forbidden');
        assert.equal(w.mem.calls.total, before);
      });
      it('a customer cannot self-assert the owner role (headers / cookies / query)', async () => {
        const w = await adminWorld();
        const forged = { 'x-user-role': 'owner', 'x-role': 'owner', 'x-admin': 'true', 'x-forwarded-user': 'owner@example.com' };
        const r = await e.call(w, { who: 'customer', headers: { ...forged, cookie: 'role=owner; admin=1; isAdmin=true' } });
        assert.equal(r.status, 403);
      });
      it('owner -> authorised (never 401/403)', async () => {
        const w = await adminWorld();
        const r = await e.call(w, { who: 'owner' });
        assert.ok(r.status !== 401 && r.status !== 403, `${e.name} answered ${r.status}`);
        assert.equal(r.headers['Cache-Control'], 'no-store');
      });
      if (e.write) {
        it('owner without a CSRF token -> 403 csrf_failed and nothing is touched', async () => {
          const w = await adminWorld();
          const before = w.mem.calls.total;
          const r = await e.call(w, { who: 'owner', csrf: false });
          assert.equal(r.status, 403);
          assert.equal(err(r)?.code, 'csrf_failed');
          assert.equal(w.mem.calls.total, before);
        });
        it('owner with a wrong CSRF token, or from a foreign / missing Origin -> 403', async () => {
          const w = await adminWorld();
          assert.equal((await e.call(w, { who: 'owner', csrf: 'not-the-token' })).status, 403);
          assert.equal((await e.call(w, { who: 'owner', origin: 'https://evil.example' })).status, 403);
          assert.equal((await e.call(w, { who: 'owner', origin: null })).status, 403);
        });
        it("another session's CSRF token is rejected", async () => {
          const w = await adminWorld();
          assert.equal((await e.call(w, { who: 'owner', csrf: w.customer.csrf })).status, 403);
        });
      }
    });
  }
});

describe('infrastructure failures never grant access', () => {
  it('a failing dependency provider answers a generic 503 without details', async () => {
    const w = await adminWorld();
    const { result, logged } = await quietly(() => h.handleDashboard(async () => { throw new Error('mongodb://user:pw@secret-host/db'); }, w.request('/api/admin/dashboard')));
    assert.equal(result.status, 503);
    assert.equal(/secret-host|mongodb|pw/.test(JSON.stringify(result.body) + logged), false);
  });
  it('a database error inside a handler is a generic 503/500 with no leaked text', async () => {
    const w = await adminWorld();
    w.deps.repo.dashboardCounts = async () => { const e = new Error('connect ECONNREFUSED 10.0.0.5:27017 secret-cluster'); e.name = 'MongoServerSelectionError'; throw e; };
    const { result, logged } = await quietly(() => h.handleDashboard(w.provider, w.request('/api/admin/dashboard')));
    assert.equal(result.status, 503);
    assert.equal(/10\.0\.0\.5|secret-cluster|ECONNREFUSED/.test(JSON.stringify(result.body) + logged), false);
    w.deps.repo.dashboardCounts = async () => { throw new TypeError('boom internal detail'); };
    const r2 = await quietly(() => h.handleDashboard(w.provider, w.request('/api/admin/dashboard')));
    assert.equal(r2.result.status, 500);
    assert.equal(/boom internal detail/.test(JSON.stringify(r2.result.body) + r2.logged), false);
  });
});
