import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { RATE_RULES } from '../../src/lib/auth/constants';
import { handleLogin, handleLogout, handleRegister } from '../../src/lib/auth/handlers';
import { checkLimits, createMemoryRateLimiter, type RateLimiter } from '../../src/lib/auth/rate-limit';
import { cookieFrom, makeDeps, ORIGIN, PASSWORD, quietly, req, validRegistration } from '../helpers/auth-fixtures';

const login = (t: ReturnType<typeof makeDeps>, email: string, password = 'Wrong-Password-1', headers: Record<string, string> = {}) =>
  handleLogin(t.provider, req('/api/auth/login', { body: { email, password }, headers }));

describe('CSRF protection on state-changing auth routes', () => {
  const post = (handler: typeof handleRegister, path: string, body: unknown, over: Record<string, unknown> = {}) => {
    const t = makeDeps();
    return handler(t.provider, req(path, { body, ...over })).then((r) => ({ r, t }));
  };
  const attacks: [string, Record<string, unknown>][] = [
    ['no Origin and no Referer', { origin: null }],
    ['foreign Origin', { origin: 'https://evil.example' }],
    ['Origin "null" (sandboxed iframe / redirect)', { origin: 'null' }],
    ['sibling subdomain', { origin: 'https://evil.shop.example' }],
    ['cross-site fetch metadata', { headers: { 'sec-fetch-site': 'cross-site' } }],
    ['same-site (other subdomain) fetch metadata', { headers: { 'sec-fetch-site': 'same-site' } }],
  ];
  for (const [name, over] of attacks) {
    it(`register, login and logout all refuse: ${name}`, async () => {
      const a = await post(handleRegister, '/api/auth/register', validRegistration(), over);
      assert.equal(a.r.status, 403);
      assert.equal(a.t.store.users.size, 0, 'no account may be created');
      const b = await post(handleLogin, '/api/auth/login', { email: 'a@example.com', password: 'x' }, over);
      assert.equal(b.r.status, 403);
      assert.equal(b.t.store.calls.findUserByEmail, 0, 'no credential check may happen');
      const c = await post(handleLogout, '/api/auth/logout', {}, over);
      assert.equal(c.r.status, 403);
      for (const x of [a.r, b.r, c.r]) assert.equal(x.headers['Set-Cookie'], undefined);
    });
  }
  it('accepts the genuine same-origin browser request (Origin or Referer, Sec-Fetch-Site same-origin)', async () => {
    const t = makeDeps();
    const r = await handleRegister(t.provider, req('/api/auth/register', { body: validRegistration(), headers: { 'sec-fetch-site': 'same-origin' } }));
    assert.equal(r.status, 201);
    const t2 = makeDeps();
    const r2 = await handleRegister(t2.provider, req('/api/auth/register', { body: validRegistration(), origin: null, headers: { referer: ORIGIN + '/register' } }));
    assert.equal(r2.status, 201);
  });
  it('a CSRF failure is rejected before the body is even parsed or hashed', async () => {
    const t = makeDeps();
    const r = await handleRegister(t.provider, req('/api/auth/register', { rawBody: '{{{not json', origin: 'https://evil.example' }));
    assert.equal(r.status, 403);
  });
  it('an authenticated logout additionally needs the per-session token (a stolen cookie is not enough from a forged page)', async () => {
    const t = makeDeps();
    const reg = await handleRegister(t.provider, req('/api/auth/register', { body: validRegistration() }));
    const out = await handleLogout(t.provider, req('/api/auth/logout', { method: 'POST', cookie: cookieFrom(reg.headers) }));
    assert.equal(out.status, 403);
  });
});

describe('rate limiting', () => {
  it('login: the per-IP limit returns 429 with Retry-After, and stops credential checking', async () => {
    const t = makeDeps({ trustProxy: true });
    const ip = { 'x-real-ip': '203.0.113.9' };
    const limit = RATE_RULES.loginIp.limit;
    for (let i = 0; i < limit; i++) assert.equal((await login(t, `user${i}@example.com`, undefined, ip)).status, 401, 'attempt ' + i);
    const before = t.store.calls.findUserByEmail;
    const r = await login(t, 'another@example.com', undefined, ip);
    assert.equal(r.status, 429);
    assert.match(r.headers['Retry-After'], /^\d+$/);
    assert.equal(t.store.calls.findUserByEmail, before, 'a limited request must not reach the user lookup');
    assert.equal(JSON.stringify(r.body).includes('another@example.com'), false);
  });
  it('login: the per-account limit holds even when the attacker rotates IP addresses', async () => {
    const t = makeDeps({ trustProxy: true });
    const limit = RATE_RULES.loginAccount.limit;
    for (let i = 0; i < limit; i++) assert.equal((await login(t, 'victim@example.com', undefined, { 'x-real-ip': `198.51.100.${i + 1}` })).status, 401);
    assert.equal((await login(t, 'victim@example.com', undefined, { 'x-real-ip': '198.51.100.200' })).status, 429);
    assert.equal((await login(t, 'someone-else@example.com', undefined, { 'x-real-ip': '198.51.100.201' })).status, 401, 'other accounts are unaffected');
  });
  it('the correct password is also refused once limited (no oracle after lockout) and successful logins count too', async () => {
    const t = makeDeps({ trustProxy: true });
    await handleRegister(t.provider, req('/api/auth/register', { body: validRegistration(), headers: { 'x-real-ip': '192.0.2.1' } }));
    for (let i = 0; i < RATE_RULES.loginAccount.limit; i++) await login(t, 'asha@example.com', PASSWORD, { 'x-real-ip': `192.0.2.${10 + i}` });
    assert.equal((await login(t, 'asha@example.com', PASSWORD, { 'x-real-ip': '192.0.2.99' })).status, 429);
  });
  it('registration is limited per IP', async () => {
    const t = makeDeps({ trustProxy: true });
    const ip = { 'x-real-ip': '203.0.113.50' };
    for (let i = 0; i < RATE_RULES.registerIp.limit; i++) {
      const r = await handleRegister(t.provider, req('/api/auth/register', { body: validRegistration({ email: `u${i}@example.com` }), headers: ip }));
      assert.equal(r.status, 201, 'attempt ' + i);
    }
    const r = await handleRegister(t.provider, req('/api/auth/register', { body: validRegistration({ email: 'late@example.com' }), headers: ip }));
    assert.equal(r.status, 429);
    assert.equal(t.store.users.size, RATE_RULES.registerIp.limit);
  });
  it('a forged proxy header does not buy a fresh bucket when proxy headers are not trusted', async () => {
    const t = makeDeps({ trustProxy: false });
    for (let i = 0; i < RATE_RULES.loginIp.limit; i++) await login(t, `u${i}@example.com`, undefined, { 'x-forwarded-for': `203.0.113.${i + 1}` });
    assert.equal((await login(t, 'next@example.com', undefined, { 'x-forwarded-for': '198.51.100.77' })).status, 429);
  });
  it('windows reset: after the window passes, requests are allowed again', async () => {
    const t = makeDeps({ trustProxy: true });
    const ip = { 'x-real-ip': '203.0.113.9' };
    for (let i = 0; i < RATE_RULES.loginIp.limit + 1; i++) await login(t, `u${i}@example.com`, undefined, ip);
    assert.equal((await login(t, 'z@example.com', undefined, ip)).status, 429);
    t.advance(RATE_RULES.loginIp.windowMs + 1000);
    assert.equal((await login(t, 'z@example.com', undefined, ip)).status, 401);
  });
  it('FAILS CLOSED: if the shared limiter store is down, auth requests are refused (503), not allowed', async () => {
    const broken: RateLimiter = { hit: async () => { throw Object.assign(new Error('mongodb://user:S3cret@host down'), { name: 'MongoNetworkError' }); } };
    const t = makeDeps({ limiter: broken });
    const { result: reg, logged } = await quietly(() => handleRegister(t.provider, req('/api/auth/register', { body: validRegistration() })));
    const { result: log } = await quietly(() => login(t, 'asha@example.com', PASSWORD));
    assert.equal(reg.status, 503);
    assert.equal(log.status, 503);
    assert.equal(t.store.users.size, 0);
    assert.equal(t.store.calls.findUserByEmail, 0);
    assert.equal((logged + JSON.stringify(reg.body)).includes('S3cret'), false);
  });
  it('checkLimits denies if ANY bucket is over and still counts all of them', async () => {
    const l = createMemoryRateLimiter();
    const rule = { name: 'r', limit: 1, windowMs: 1000 };
    assert.equal((await checkLimits(l, [{ rule, value: 'a' }, { rule, value: 'b' }], 0)).allowed, true);
    assert.equal((await checkLimits(l, [{ rule, value: 'a' }, { rule, value: 'c' }], 0)).allowed, false);
    assert.equal((await checkLimits(l, [{ rule, value: 'c' }], 0)).allowed, false, 'c was counted in the previous call');
  });
});

describe('logging never contains credentials, hashes or tokens', () => {
  it('a full register/login/failure cycle with a broken backend logs nothing sensitive', async () => {
    const t = makeDeps();
    const failing = { ...t.deps, repo: { ...t.deps.repo, createCustomer: async () => { throw Object.assign(new Error('E11000 dup key: { email: "asha@example.com", passwordHash: "$scrypt$leak" } ' + PASSWORD), { code: 11000 + 1, name: 'MongoServerError' }); } } };
    const { result, logged } = await quietly(async () => {
      const a = await handleRegister(async () => failing, req('/api/auth/register', { body: validRegistration() }));
      const b = await handleLogin(t.provider, req('/api/auth/login', { body: { email: 'asha@example.com', password: PASSWORD } }));
      return [a, b];
    });
    assert.equal(result[0].status, 500);
    const everything = logged + JSON.stringify(result.map((r) => r.body));
    for (const secret of [PASSWORD, '$scrypt$', 'passwordHash', 'asha@example.com']) assert.equal(everything.includes(secret), false, secret);
  });
});

describe('hashing back-pressure surfaces as a clean 503 with Retry-After', () => {
  it('register and login answer 503 "busy" when the hasher is saturated, and create/issue nothing', async () => {
    const { HasherBusyError } = await import('../../src/lib/auth/password');
    const busy = { hash: async () => { throw new HasherBusyError(); }, verify: async () => { throw new HasherBusyError(); }, needsRehash: () => false };
    const t = makeDeps({ hasher: busy });
    const reg = await handleRegister(t.provider, req('/api/auth/register', { body: validRegistration() }));
    const log = await handleLogin(t.provider, req('/api/auth/login', { body: { email: 'asha@example.com', password: PASSWORD } }));
    for (const r of [reg, log]) {
      assert.equal(r.status, 503);
      assert.equal(r.headers['Retry-After'], '2');
      assert.equal(r.headers['Set-Cookie'], undefined);
    }
    assert.equal(t.store.users.size, 0);
    assert.equal(t.store.sessions.size, 0);
  });
});
