import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { handleCreateCategory } from '../../src/lib/admin/handlers';
import { RATE_RULES } from '../../src/lib/auth/constants';
import { parseAuthEnv } from '../../src/lib/auth/env';
import {
  handleAccessCheck, handleConfirmEmailVerification, handleLogin, handleLogout,
  handleMe, handleRegister, handleResendEmailVerification,
} from '../../src/lib/auth/handlers';
import { checkRequestOrigin, clientIp, deploymentOrigins } from '../../src/lib/auth/origin';
import { makeOtpDeps } from '../helpers/otp-fixtures';
import { adminWorld } from './helpers/admin-fixtures';
import { cookieFrom, PASSWORD, req, SECRET, validRegistration } from './helpers/auth-fixtures';

const site = 'ul-fixture';
const canonical = 'https://ul-fixture.netlify.app';
const unique = 'https://abc123--ul-fixture.netlify.app';
const preview = 'https://deploy-preview-9--ul-fixture.netlify.app';
const other = 'https://deploy-preview-8--ul-fixture.netlify.app';
const built = [unique, preview].join(' ');
const runtime = {
  NODE_ENV: 'production', SITE_ID: 'fixture-site-id', SITE_NAME: site,
  APP_ORIGIN: canonical, AUTH_SECRET: SECRET,
};
function config(overrides: Record<string, string | undefined> = {}, origins = built) {
  const r = parseAuthEnv({ ...runtime, ...overrides }, origins);
  assert.ok(r.ok);
  return r.config;
}
const post = (origin: string, body: unknown, headers: Record<string, string> = {}) =>
  ({ body, origin, headers: { 'sec-fetch-site': 'same-origin', ...headers } });

describe('Netlify origins and proxy selection', () => {
  it('uses the exact build URLs at runtime without requiring CONTEXT or DEPLOY_URL', () => {
    assert.deepEqual(config().allowedOrigins, [canonical, unique, preview]);
    assert.deepEqual(config({}, canonical).allowedOrigins, [canonical]);
    assert.deepEqual(config({}, '').allowedOrigins, [canonical]);
    assert.deepEqual(config({ APP_ORIGIN: 'https://shop.example' }).allowedOrigins, ['https://shop.example', unique, preview]);
  });

  it('drops malformed, unrelated and credential-bearing build addresses', () => {
    const bad = ['https://other.netlify.app', 'https://a--wrong.netlify.app', preview + '.example',
      preview + ':8443', preview + '/admin', preview + '?v=1', preview + '#a', 'http://abc--ul-fixture.netlify.app',
      'https://user@abc--ul-fixture.netlify.app', 'https://*--ul-fixture.netlify.app'];
    for (const address of bad) assert.deepEqual(deploymentOrigins(runtime, address), []);
  });

  it('keeps local, partial metadata and Vercel environments separate', () => {
    for (const extra of [{ SITE_ID: '' }, { SITE_NAME: '' }, { NETLIFY_DEV: 'true' }, { NODE_ENV: 'development' }]) {
      const c = config(extra);
      assert.equal(c.trustProxy, false);
      assert.deepEqual(c.allowedOrigins, [canonical]);
    }
    const v = config({ VERCEL: '1', VERCEL_URL: 'ul-fixture.vercel.app' });
    assert.equal(v.trustProxy, true);
    assert.deepEqual(v.allowedOrigins, [canonical, 'https://ul-fixture.vercel.app']);
    assert.equal(parseAuthEnv({ ...runtime, APP_ORIGIN: '' }, built).ok, false);
  });

  it('keeps same-origin and Referer checks on the exact approved host', () => {
    const list = config().allowedOrigins!;
    assert.ok(checkRequestOrigin(new Headers({ referer: preview + '/login' }), list));
    assert.equal(checkRequestOrigin(new Headers({ origin: other, referer: preview }), list), false);
    assert.equal(checkRequestOrigin(new Headers({ origin: preview, 'sec-fetch-site': 'cross-site' }), list), false);
    assert.equal(checkRequestOrigin(new Headers(), list), false);
  });

  it('uses only the Netlify connection address and keeps IPv6 /64 grouping', () => {
    const trust = config({ TRUST_PROXY_HEADERS: 'true' }).trustProxy;
    const headers = new Headers({ 'x-forwarded-for': '192.0.2.1', 'x-real-ip': '192.0.2.2',
      'x-vercel-forwarded-for': '192.0.2.3', 'x-nf-client-connection-ip': '203.0.113.8' });
    assert.equal(clientIp(headers, trust), '203.0.113.8');
    assert.equal(clientIp(headers, false), 'unknown');
    headers.set('x-nf-client-connection-ip', '2001:db8::ab');
    assert.equal(clientIp(headers, trust), '2001:db8:0:0::/64');
    headers.set('x-nf-client-connection-ip', '::ffff:192.0.2.9');
    assert.equal(clientIp(headers, trust), '192.0.2.9');
    headers.delete('x-nf-client-connection-ip');
    assert.equal(clientIp(headers, trust), 'unknown');
    for (const invalid of ['bad', '192.0.2.1, 192.0.2.2', 'fe80::1%eth0']) {
      headers.set('x-nf-client-connection-ip', invalid);
      assert.equal(clientIp(headers, trust), 'unknown');
    }
  });
});

describe('Netlify auth HTTP flows with in-memory accounts', () => {
  for (const origin of [canonical, unique, preview]) {
    it('registration, resend, verification, logout and password login on ' + origin, async () => {
      const w = makeOtpDeps();
      w.deps.config = config();
      const email = 'asha@example.com';
      const pending = await handleRegister(w.provider, req('/api/auth/register', post(origin, validRegistration({ email }))));
      assert.equal(pending.status, 202);
      assert.equal(pending.headers['Set-Cookie'], undefined);
      w.advance(30_000);
      const resent = await handleResendEmailVerification(w.provider, req('/api/auth/verification/resend',
        post(origin, { email, challenge: (pending.body as { challenge: string }).challenge })));
      assert.equal(resent.status, 202);
      assert.equal(w.store.sessions.size, 0);
      assert.equal(w.messages.length, 2);
      const signed = await handleConfirmEmailVerification(w.provider, req('/api/auth/verification/confirm',
        post(origin, { email, challenge: (resent.body as { challenge: string }).challenge, code: w.latestCode() })));
      assert.equal(signed.status, 200);
      const sc = signed.headers['Set-Cookie'];
      assert.ok(sc.startsWith('__Host-ul_session=') && sc.includes('HttpOnly') && sc.includes('Secure') && !/Domain=/i.test(sc));
      const cookie = cookieFrom(signed.headers);
      const me = await handleMe(w.provider, req('/api/auth/me', { cookie }));
      assert.equal(me.status, 200);
      const csrf = (me.body as { csrfToken: string }).csrfToken;
      const logout = await handleLogout(w.provider, req('/api/auth/logout', { method: 'POST', cookie, origin, headers: { 'x-csrf-token': csrf } }));
      assert.equal(logout.status, 200);
      assert.equal((await handleMe(w.provider, req('/api/auth/me', { cookie }))).status, 401);
      const login = await handleLogin(w.provider, req('/api/auth/login', post(origin, { email, password: PASSWORD })));
      assert.equal(login.status, 200);
      assert.equal(w.messages.length, 2);
    });
  }

  it('rejects unrelated deploys before side effects even when the request claims that host', async () => {
    const w = makeOtpDeps();
    w.deps.config = config();
    const headers = { host: new URL(other).host, 'x-forwarded-host': new URL(other).host };
    for (const handler of [handleRegister, handleLogin, handleConfirmEmailVerification, handleResendEmailVerification]) {
      const response = await handler(w.provider, req('/api/auth/test', post(other, validRegistration(), headers)));
      assert.equal(response.status, 403);
    }
    assert.equal(w.store.users.size + w.store.sessions.size + w.messages.length, 0);
  });

  it('unverified password login stays sessionless until confirmation', async () => {
    const w = makeOtpDeps();
    w.deps.config = config();
    const email = 'asha@example.com';
    await handleRegister(w.provider, req('/api/auth/register', post(preview, validRegistration({ email }))));
    w.advance(30_000);
    const login = await handleLogin(w.provider, req('/api/auth/login', post(preview, { email, password: PASSWORD })));
    assert.equal(login.status, 202);
    assert.equal(w.messages.length, 2);
    assert.equal(w.store.sessions.size, 0);
    assert.equal(login.headers['Set-Cookie'], undefined);
  });

  it('enforces independent connection buckets across all four auth handlers', async () => {
    for (const [handler, rule] of [
      [handleLogin, RATE_RULES.loginIp], [handleRegister, RATE_RULES.registerIp],
      [handleConfirmEmailVerification, RATE_RULES.emailVerifyConfirmIp],
      [handleResendEmailVerification, RATE_RULES.emailVerifyResendIp],
    ] as const) {
      const w = makeOtpDeps();
      w.deps.config = config();
      const hit = (ip: string, i: number) => handler(w.provider, req('/api/auth/test', post(preview, {}, {
        'x-nf-client-connection-ip': ip, 'x-forwarded-for': '192.0.2.' + i,
      })));
      for (let i = 1; i <= rule.limit; i++) assert.equal((await hit('203.0.113.8', i)).status, 400);
      assert.equal((await hit('203.0.113.8', 100)).status, 429);
      assert.equal((await hit('203.0.113.9', 100)).status, 400);
    }
  });

  it('owner login works without OTP and category writes require both owner role and CSRF', async () => {
    const w = await adminWorld();
    w.deps.auth.config = config();
    const login = await handleLogin(w.auth.provider, req('/api/auth/login',
      post(preview, { email: 'owner@example.com', password: PASSWORD })));
    assert.equal(login.status, 200);
    const session = req('/api/admin/session-check', { cookie: cookieFrom(login.headers) });
    assert.equal((await handleAccessCheck(w.auth.provider, session, 'owner')).status, 200);
    const category = (origin: string, who: 'owner' | 'customer', csrf: boolean) =>
      handleCreateCategory(w.provider, w.request('/api/admin/categories', {
        who, origin, csrf, body: { name: 'Demo Gifts', slug: 'demo-gifts' },
      }));
    assert.equal((await category(other, 'owner', true)).status, 403);
    assert.equal((await category(preview, 'customer', true)).status, 403);
    assert.equal((await category(preview, 'owner', false)).status, 403);
    assert.equal((await category(preview, 'owner', true)).status, 201);
  });
});
