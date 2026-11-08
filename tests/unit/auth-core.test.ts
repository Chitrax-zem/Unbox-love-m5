import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseAuthEnv } from '../../src/lib/auth/env';
import { parseCookieHeader, serializeClearedSessionCookie, serializeSessionCookie } from '../../src/lib/auth/cookies';
import { checkRequestOrigin, clientIp } from '../../src/lib/auth/origin';
import { createScryptHasher, defaultHasher } from '../../src/lib/auth/password';
import { safeRedirectPath } from '../../src/lib/auth/redirect';
import { loginSchema, normalizeEmail, ownerSetupSchema, problemsFrom, registerSchema } from '../../src/lib/auth/schemas';
import { bucketKey, csrfTokenFor, generateSessionToken, hashSessionToken, TOKEN_FORMAT } from '../../src/lib/auth/tokens';
import { fastHasher, ORIGIN, PASSWORD } from '../helpers/auth-fixtures';

describe('password hashing (scrypt)', () => {
  it('production defaults are the OWASP minimum and the hash records its parameters', async () => {
    const h = await defaultHasher.hash(PASSWORD);
    assert.match(h, /^\$scrypt\$ln=17,r=8,p=1\$[A-Za-z0-9_-]+\$[A-Za-z0-9_-]+$/);
    assert.equal(h.includes(PASSWORD), false);
    assert.equal(await defaultHasher.verify(PASSWORD, h), true);
    assert.equal(await defaultHasher.verify(PASSWORD + 'x', h), false);
    assert.equal(defaultHasher.needsRehash(h), false);
  });
  it('uses a fresh random salt each time', async () => {
    const [a, b] = await Promise.all([fastHasher.hash(PASSWORD), fastHasher.hash(PASSWORD)]);
    assert.notEqual(a, b);
  });
  it('never throws on malformed or tampered hashes; they simply fail', async () => {
    for (const bad of ['', 'plaintext', '$scrypt$', '$scrypt$ln=99,r=8,p=1$aaaaaaaaaaaa$bbbbbbbbbbbbbbbbbbbb', '$argon2id$v=19$m=1,t=1,p=1$x$y', '$scrypt$ln=10,r=8,p=1$short$short']) {
      assert.equal(await fastHasher.verify(PASSWORD, bad), false, bad);
    }
  });
  it('flags weaker stored hashes for rehash and treats unreadable ones as needing rehash', async () => {
    const weak = await createScryptHasher({ ln: 10, r: 8, p: 1, keyLen: 32, saltLen: 16 }).hash(PASSWORD);
    assert.equal(defaultHasher.needsRehash(weak), true);
    assert.equal(defaultHasher.needsRehash('garbage'), true);
  });
  it('treats canonically-equivalent unicode passwords as equal (NFKC)', async () => {
    const h = await fastHasher.hash('Café-Passw0rd-xyz');
    assert.equal(await fastHasher.verify('Café-Passw0rd-xyz', h), true);
  });
});

describe('tokens', () => {
  it('session tokens are 256-bit random, base64url, unique; only their SHA-256 is derived for storage', () => {
    const a = generateSessionToken(), b = generateSessionToken();
    assert.match(a, TOKEN_FORMAT);
    assert.notEqual(a, b);
    assert.match(hashSessionToken(a), /^[0-9a-f]{64}$/);
    assert.notEqual(hashSessionToken(a), a);
  });
  it('CSRF tokens are deterministic per session+secret and differ across either', () => {
    const t = csrfTokenFor('hash-a', 's'.repeat(40));
    assert.equal(t, csrfTokenFor('hash-a', 's'.repeat(40)));
    assert.notEqual(t, csrfTokenFor('hash-b', 's'.repeat(40)));
    assert.notEqual(t, csrfTokenFor('hash-a', 'z'.repeat(40)));
  });
  it('rate-limit bucket keys are hashes (no raw email/IP stored)', () => {
    const k = bucketKey('login-ip', '203.0.113.9');
    assert.match(k, /^[0-9a-f]{64}$/);
    assert.equal(k.includes('203'), false);
  });
});

describe('session cookie', () => {
  const token = generateSessionToken();
  it('production: __Host- name, HttpOnly, Secure, SameSite=Lax, Path=/, no Domain, Max-Age', () => {
    const c = serializeSessionCookie(token, { secure: true, maxAgeSec: 2592000 });
    assert.ok(c.startsWith('__Host-ul_session=' + token + ';'));
    for (const a of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=2592000']) assert.ok(c.split('; ').includes(a), a);
    assert.equal(/domain=/i.test(c), false);
  });
  it('development: plain name and no Secure flag (http://localhost), still HttpOnly + SameSite=Lax', () => {
    const c = serializeSessionCookie(token, { secure: false, maxAgeSec: 60 });
    assert.ok(c.startsWith('ul_session='));
    assert.equal(c.includes('Secure'), false);
    assert.ok(c.includes('HttpOnly') && c.includes('SameSite=Lax'));
  });
  it('the clearing cookie has the SAME name and attributes, an empty value and expiry in the past', () => {
    for (const secure of [true, false]) {
      const set = serializeSessionCookie(token, { secure, maxAgeSec: 100 }).split('; ');
      const clear = serializeClearedSessionCookie({ secure }).split('; ');
      assert.equal(clear[0], set[0].split('=')[0] + '=');
      for (const a of ['Path=/', 'HttpOnly', 'SameSite=Lax', ...(secure ? ['Secure'] : [])]) assert.ok(set.includes(a) && clear.includes(a), a);
      assert.ok(clear.includes('Max-Age=0') && clear.includes('Expires=Thu, 01 Jan 1970 00:00:00 GMT'));
    }
  });
  it('parses cookie headers, first occurrence wins', () => {
    assert.deepEqual(parseCookieHeader('a=1; ul_session=x; ul_session=y; junk'), { a: '1', ul_session: 'x' });
    assert.deepEqual(parseCookieHeader(null), {});
  });
});

describe('same-origin check (CSRF layer 1)', () => {
  const h = (o: Record<string, string>) => new Headers(o);
  it('accepts the exact configured origin, and a matching Referer when Origin is absent', () => {
    assert.equal(checkRequestOrigin(h({ origin: ORIGIN }), ORIGIN), true);
    assert.equal(checkRequestOrigin(h({ origin: ORIGIN, 'sec-fetch-site': 'same-origin' }), ORIGIN), true);
    assert.equal(checkRequestOrigin(h({ referer: ORIGIN + '/login?x=1' }), ORIGIN), true);
  });
  it('rejects other origins, subdomains, scheme/port variants, "null", missing headers, bad referers', () => {
    for (const o of ['https://evil.example', 'https://shop.example.evil.com', 'http://shop.example', 'https://shop.example:8443', 'https://sub.shop.example', 'null', '']) {
      assert.equal(checkRequestOrigin(h({ origin: o }), ORIGIN), false, o);
    }
    assert.equal(checkRequestOrigin(h({}), ORIGIN), false);
    assert.equal(checkRequestOrigin(h({ referer: 'https://evil.example/' + ORIGIN }), ORIGIN), false);
    assert.equal(checkRequestOrigin(h({ referer: 'not a url' }), ORIGIN), false);
  });
  it('rejects cross-site and same-site fetch metadata even if Origin matches', () => {
    for (const s of ['cross-site', 'same-site', 'none']) assert.equal(checkRequestOrigin(h({ origin: ORIGIN, 'sec-fetch-site': s }), ORIGIN), false, s);
  });
});

describe('client IP for rate limiting', () => {
  it('ignores proxy headers unless explicitly trusted', () => {
    assert.equal(clientIp(new Headers({ 'x-forwarded-for': '203.0.113.5' }), false), 'unknown');
  });
  it('uses the platform header first, validates it, and falls back safely', () => {
    assert.equal(clientIp(new Headers({ 'x-vercel-forwarded-for': '203.0.113.7', 'x-forwarded-for': '198.51.100.1' }), true), '203.0.113.7');
    assert.equal(clientIp(new Headers({ 'x-forwarded-for': '198.51.100.1, 10.0.0.1' }), true), '198.51.100.1');
    assert.equal(clientIp(new Headers({ 'x-forwarded-for': 'not-an-ip' }), true), 'unknown');
    assert.equal(clientIp(new Headers({ 'x-real-ip': '2001:db8::1' }), true), '2001:db8:0:0::/64'); // IPv6 is bucketed by /64 (see below)
  });
});

describe('safe redirects', () => {
  it('keeps same-site relative paths', () => {
    assert.equal(safeRedirectPath('/orders?page=2#top'), '/orders?page=2#top');
    assert.equal(safeRedirectPath('/'), '/');
  });
  it('falls back for every open-redirect trick', () => {
    for (const bad of ['https://evil.com', 'http://evil.com/a', '//evil.com', '///evil.com', '/\\evil.com', '\\\\evil.com', 'javascript:alert(1)', '/%0d%0aSet-Cookie:x', '/%5Cevil.com', '/a%00b', '/\u0000x', 'evil.com', '', '/' + 'a'.repeat(300), ' //evil.com']) {
      assert.equal(safeRedirectPath(bad), '/', JSON.stringify(bad));
    }
    assert.equal(safeRedirectPath(undefined, '/account'), '/account');
    assert.equal(safeRedirectPath(null), '/');
  });
});

describe('auth input schemas', () => {
  const ok = { name: 'Asha Fixture', email: 'asha@example.com', password: PASSWORD };
  const bad = (v: unknown) => { const r = registerSchema.safeParse(v); assert.equal(r.success, false, JSON.stringify(v)); return r.success ? [] : problemsFrom(r.error); };

  it('normalises email (trim + lower-case) and keeps the rest', () => {
    const r = registerSchema.safeParse({ ...ok, email: '  Asha@Example.COM ' });
    assert.equal(r.success && r.data.email, 'asha@example.com');
    assert.equal(normalizeEmail(' A@B.CO '), 'a@b.co');
  });
  it('rejects invalid emails', () => {
    for (const email of ['', 'plain', 'a@', '@b.com', 'a b@c.com', 'a@b', 'x'.repeat(250) + '@e.com', 42]) assert.ok(bad({ ...ok, email }).some((p) => p.field === 'email'), String(email));
  });
  it('rejects weak, short, common, repetitive and oversized passwords', () => {
    for (const password of ['short1', 'password', 'Password123', 'qwertyuiop', 'aaaaaaaaaaaa', '1234567890', 'x'.repeat(129), 12345678901]) {
      assert.ok(bad({ ...ok, password }).some((p) => p.field === 'password'), String(password));
    }
  });
  it('rejects a password equal to the email or name', () => {
    assert.ok(bad({ ...ok, email: 'longsecret123@example.com', password: 'longsecret123' }).some((p) => p.field === 'password'));
    assert.ok(bad({ ...ok, name: 'Correct-Horse-Battery-9' }).some((p) => p.field === 'password'));
  });
  it('rejects bad names (too short/long, control characters, angle brackets)', () => {
    for (const name of ['A', 'x'.repeat(81), 'Bad\nName', 'Asha <b>', '']) assert.ok(bad({ ...ok, name }).some((p) => p.field === 'name'), JSON.stringify(name));
  });
  it('rejects EVERY unknown field, including role/privilege/verification/session/id fields', () => {
    for (const extra of ['role', 'isOwner', 'isAdmin', 'permissions', 'emailVerified', 'verified', '_id', 'id', 'sessionId', 'createdAt', 'passwordHash']) {
      assert.ok(bad({ ...ok, [extra]: 'owner' }).some((p) => p.reason === 'is not an allowed field'), extra);
    }
  });
  it('never echoes submitted values in problems', () => {
    const marker = 'HOSTILE-MARKER-Zq9';
    const out = JSON.stringify(bad({ name: marker + '\n', email: marker, password: marker, role: marker }));
    assert.equal(out.includes('HOSTILE-MARKER'), false, out);
  });
  it('login schema is strict, bounds the password, and allows an optional next path', () => {
    assert.equal(loginSchema.safeParse({ email: 'A@B.com', password: 'x' }).success, true);
    assert.equal(loginSchema.safeParse({ email: 'a@b.com', password: 'x'.repeat(129) }).success, false);
    assert.equal(loginSchema.safeParse({ email: 'a@b.com', password: 'x', role: 'owner' }).success, false);
  });
  it('owner setup requires a stronger password (14+)', () => {
    assert.equal(ownerSetupSchema.safeParse({ ...ok, password: 'Violet-Map-42' }).success, false); // 13
    assert.equal(ownerSetupSchema.safeParse({ ...ok, password: 'Violet-Mapl-42' }).success, true); // 14
  });
});

describe('auth environment', () => {
  const secret = 'k'.repeat(24) + 'abcdefgh12345678';
  it('development: AUTH_SECRET required (no default), APP_ORIGIN defaults to localhost, cookies not Secure', () => {
    const r = parseAuthEnv({ AUTH_SECRET: secret });
    assert.equal(r.ok, true);
    if (r.ok) assert.deepEqual([r.config.appOrigin, r.config.secureCookies], ['http://localhost:3000', false]);
    const missing = parseAuthEnv({});
    assert.equal(missing.ok, false);
    if (!missing.ok) assert.deepEqual(missing.problems, [{ name: 'AUTH_SECRET', reason: 'is required' }]);
  });
  it('rejects short secrets and placeholders, never echoing them', () => {
    for (const s of ['short', '<generate-a-48-byte-random-secret>', 'x'.repeat(31)]) {
      const r = parseAuthEnv({ AUTH_SECRET: s });
      assert.equal(r.ok, false, s);
      assert.equal(JSON.stringify(r).includes(s.slice(0, 8)) && s.length > 8 && !s.startsWith('<') ? true : false, false);
    }
  });
  it('production requires https APP_ORIGIN that is not localhost, and uses Secure cookies', () => {
    const base = { AUTH_SECRET: secret, NODE_ENV: 'production' };
    for (const origin of [undefined, 'http://shop.example', 'https://localhost:3000', 'https://127.0.0.1', 'https://shop.example/path', 'shop.example']) {
      assert.equal(parseAuthEnv({ ...base, APP_ORIGIN: origin }).ok, false, String(origin));
    }
    const good = parseAuthEnv({ ...base, APP_ORIGIN: 'https://shop.example/' });
    assert.equal(good.ok, true);
    if (good.ok) assert.deepEqual([good.config.appOrigin, good.config.secureCookies], ['https://shop.example', true]);
  });
  it('trusts proxy headers only when asked or on Vercel', () => {
    const t = (extra: Record<string, string>) => { const r = parseAuthEnv({ AUTH_SECRET: secret, ...extra }); return r.ok && r.config.trustProxy; };
    assert.deepEqual([t({}), t({ TRUST_PROXY_HEADERS: 'true' }), t({ VERCEL: '1' })], [false, true, true]);
  });
});

describe('bounded concurrent hashing', () => {
  const gate = () => { let release!: () => void; const p = new Promise<void>((r) => { release = r; }); return { p, release }; };
  function slowInner() {
    const state = { running: 0, peak: 0, started: 0 };
    const g = gate();
    const inner = {
      hash: async (_p: string) => { state.started += 1; state.running += 1; state.peak = Math.max(state.peak, state.running); await g.p; state.running -= 1; return 'h'; },
      verify: async () => { state.started += 1; state.running += 1; state.peak = Math.max(state.peak, state.running); await g.p; state.running -= 1; return true; },
      needsRehash: () => false,
    };
    return { inner, state, release: g.release };
  }
  it('never runs more than maxConcurrent at once, queues a bounded number, and rejects the rest immediately', async () => {
    const { limitConcurrency, HasherBusyError } = await import('../../src/lib/auth/password');
    const { inner, state, release } = slowInner();
    const h = limitConcurrency(inner, { maxConcurrent: 2, maxQueue: 1 });
    const calls = Array.from({ length: 5 }, (_, i) => (i % 2 ? h.verify('p', 's') : h.hash('p')).then(() => 'done', (e) => (e instanceof HasherBusyError ? 'busy' : 'error')));
    await new Promise((r) => setImmediate(r));
    assert.equal(state.running, 2, 'only two may run');
    release();
    const results = await Promise.all(calls);
    assert.equal(results.filter((r) => r === 'busy').length, 2, 'two rejected immediately');
    assert.equal(results.filter((r) => r === 'done').length, 3, 'two ran, one waited its turn');
    assert.equal(state.peak, 2);
    assert.equal(state.started, 3);
  });
  it('frees its slots afterwards, even when the inner hasher throws', async () => {
    const { limitConcurrency } = await import('../../src/lib/auth/password');
    let fail = true;
    const h = limitConcurrency({ hash: async () => { if (fail) throw new Error('x'); return 'ok'; }, verify: async () => true, needsRehash: () => false }, { maxConcurrent: 1, maxQueue: 0 });
    await assert.rejects(h.hash('p'));
    fail = false;
    assert.equal(await h.hash('p'), 'ok');
  });
  it('refuses a CORRECT password against a stored hash whose cost exceeds the bound (ln 19 = 512 MiB)', async () => {
    const { randomBytes, scryptSync } = await import('node:crypto');
    const salt = randomBytes(16);
    const key = scryptSync(PASSWORD.normalize('NFKC'), salt, 32, { N: 2 ** 19, r: 8, p: 1, maxmem: 1024 * 1024 * 1024 });
    const stored = `$scrypt$ln=19,r=8,p=1$${salt.toString('base64url')}$${key.toString('base64url')}`;
    assert.equal(await fastHasher.verify(PASSWORD, stored), false, 'the right password must still be refused: tampered cost parameters are not honoured');
  });
  it('the production hasher is bounded: of 12 simultaneous hashes only 2 run + 6 queue, 4 are refused', async () => {
    const { defaultHasher, HasherBusyError } = await import('../../src/lib/auth/password');
    const results = await Promise.all(Array.from({ length: 12 }, () => defaultHasher.hash(PASSWORD).then(() => 'done', (e) => (e instanceof HasherBusyError ? 'busy' : 'error'))));
    assert.deepEqual([results.filter((r) => r === 'done').length, results.filter((r) => r === 'busy').length, results.filter((r) => r === 'error').length], [8, 4, 0]);
  });
});

describe('rate-limit identity of IP addresses', () => {
  const ip = (h: string) => clientIp(new Headers({ 'x-real-ip': h }), true);
  it('IPv4 is unchanged; IPv4-mapped IPv6 collapses to the IPv4 address', () => {
    assert.equal(ip('203.0.113.9'), '203.0.113.9');
    assert.equal(ip('::ffff:203.0.113.9'), '203.0.113.9');
  });
  it('IPv6 is case/format-insensitive and bucketed by /64, so rotating the lower 64 bits does not help', () => {
    const a = ip('2001:DB8:abcd:12::1'), b = ip('2001:db8:abcd:0012:ffff:ffff:ffff:ffff'), c = ip('2001:db8:abcd:12:0:0:0:2');
    assert.equal(a, b);
    assert.equal(a, c);
    assert.notEqual(a, ip('2001:db8:abcd:13::1'));
    assert.equal(a, '2001:db8:abcd:12::/64');
    assert.equal(ip('::1'), '0:0:0:0::/64');
  });
});

describe('registration data cannot smuggle internal fields', () => {
  it('rejects prototype-pollution style keys and fullwidth/unicode lookalike emails', () => {
    const parsed = JSON.parse('{"name":"Asha Fixture","email":"a@example.com","password":"Correct-Horse-Battery-9","__proto__":{"role":"owner"},"constructor":{"x":1}}');
    const r = registerSchema.safeParse(parsed);
    assert.equal(r.success, false);
    assert.equal(({} as Record<string, unknown>).role, undefined, 'Object.prototype must not be polluted');
    for (const email of ['ａ@example.com', 'asha@exämple.com', 'asha@example.com​']) {
      assert.equal(registerSchema.safeParse({ name: 'Asha Fixture', email, password: PASSWORD }).success, false, email);
    }
  });
});
