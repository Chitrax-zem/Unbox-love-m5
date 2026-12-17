import assert from 'node:assert/strict';
import { makeOtpDeps as makeDeps } from '../helpers/otp-fixtures';
import { registerAndVerify } from '../helpers/otp-http';
import { describe, it } from 'node:test';
import { handleLogin, handleLogout, handleMe, handleRegister } from '../../src/lib/auth/handlers';
import { csrfTokenFor, hashSessionToken } from '../../src/lib/auth/tokens';
import { beginOtpRegistration } from '../../src/lib/auth/service';
import { countingHasher, cookieFrom, PASSWORD, req, tokenFrom, validRegistration, ORIGIN } from '../helpers/auth-fixtures';

type Body = { user?: Record<string, unknown>; error?: { code: string; problems?: { field: string; reason: string }[] }; csrfToken?: string; redirectTo?: string };
const body = (r: { body: unknown }) => r.body as Body;

async function registered(over: Parameters<typeof makeDeps>[0] = {}) {
  const t = makeDeps(over);
  const r = await registerAndVerify(t);
  return { ...t, cookie: cookieFrom(r.headers), token: tokenFrom(r.headers), headers: r.headers };
}

describe('registration', () => {
  it('creates a CUSTOMER, returns the profile and session cookie only after OTP', async () => {
    const t = makeDeps();
    const r = await registerAndVerify(t, '  Asha@Example.com ');
    assert.equal(body(r).user!.emailVerified, true);
    assert.deepEqual(Object.keys(body(r).user!).sort(), ['contactVerificationRequired', 'email', 'emailVerified', 'id', 'name', 'role']);
    assert.equal(body(r).user!.role, 'customer');
    assert.equal(body(r).user!.email, 'asha@example.com');
    assert.match(r.headers['Set-Cookie'], /^__Host-ul_session=/);
    assert.equal(r.headers['Cache-Control'], 'no-store');
  });

  it('stores only a hash: never the plaintext, and responses never contain hashes or tokens', async () => {
    const t = await registered();
    const stored = [...t.store.users.values()][0];
    assert.match(stored.passwordHash, /^\$scrypt\$/);
    assert.equal(stored.passwordHash.includes(PASSWORD), false);
    const login = await handleLogin(t.provider, req('/api/auth/login', { body: { email: 'asha@example.com', password: PASSWORD } }));
    for (const r of [login]) {
      const json = JSON.stringify(r.body);
      for (const leak of [stored.passwordHash, 'scrypt', 'passwordHash', PASSWORD, 'tokenHash', t.token]) assert.equal(json.includes(leak), false, leak);
    }
  });

  it('a duplicate email — in any letter case — is an opaque 202 with no database detail', async () => {
    const t = await registered();
    for (const email of ['asha@example.com', 'ASHA@EXAMPLE.COM', ' Asha@Example.com ']) {
      const r = await handleRegister(t.provider, req('/api/auth/register', { body: validRegistration({ email }) }));
      assert.equal(r.status, 202, email);
      assert.deepEqual(Object.keys(r.body as object).sort(), ['challenge', 'otpRequired', 'resendAfterSec']);
      assert.equal(t.messages.length, 1);
      assert.equal(/E11000|duplicate|mongo|stack/i.test(JSON.stringify(r.body)), false);
      assert.equal(r.headers['Set-Cookie'], undefined);
    }
    assert.equal(t.store.users.size, 1);
  });

  it('concurrent registrations of the same email create exactly one account', async () => {
    const t = makeDeps();
    const results = await Promise.all(Array.from({ length: 6 }, () => handleRegister(t.provider, req('/api/auth/register', { body: validRegistration() }))));
    assert.deepEqual(results.map((r) => r.status).sort(), [202, 202, 202, 202, 202, 202]);
    assert.equal(t.messages.length, 1);
    assert.equal(t.store.sessions.size, 0);
    assert.equal(t.store.users.size, 1);
  });

  it('rejects invalid input with 400 and creates nothing', async () => {
    const t = makeDeps();
    const cases = [{ email: 'nope' }, { password: 'short' }, { password: 'password123' }, { password: 'x'.repeat(500) }, { name: '' }];
    for (const c of cases) {
      const r = await handleRegister(t.provider, req('/api/auth/register', { body: validRegistration(c) }));
      assert.equal(r.status, 400, JSON.stringify(c));
      assert.equal(JSON.stringify(r.body).includes(PASSWORD), false);
    }
    assert.equal(t.store.users.size, 0);
  });

  it('a submitted role (or any extra field) is rejected and can never create an owner', async () => {
    const t = makeDeps();
    for (const extra of [{ role: 'owner' }, { role: 'customer' }, { isOwner: true }, { permissions: ['*'] }, { emailVerified: true }, { _id: 'x' }, { session: { a: 1 } }]) {
      const r = await handleRegister(t.provider, req('/api/auth/register', { body: validRegistration(extra) }));
      assert.equal(r.status, 400, JSON.stringify(extra));
      assert.ok(body(r).error!.problems!.some((p) => p.reason === 'is not an allowed field'));
    }
    assert.equal(t.store.users.size, 0);
  });

  it('even a buggy caller that passes a role into the service still gets a customer (no role parameter exists)', async () => {
    const t = makeDeps();
    const r = await beginOtpRegistration(t.deps, { ...validRegistration({ email: 'x@example.com' }), role: 'owner' } as never);
    assert.equal(r.kind, 'otp_required');
    assert.equal([...t.store.users.values()][0].role, 'customer');
    assert.equal(await t.deps.repo.countOwners(), 0);
  });

  it('rejects non-JSON, malformed and oversized bodies', async () => {
    const t = makeDeps();
    assert.equal((await handleRegister(t.provider, req('/api/auth/register', { rawBody: 'name=a', contentType: 'application/x-www-form-urlencoded' }))).status, 415);
    assert.equal((await handleRegister(t.provider, req('/api/auth/register', { rawBody: 'name=a', contentType: 'text/plain' }))).status, 415);
    assert.equal((await handleRegister(t.provider, req('/api/auth/register', { rawBody: '{not json' }))).status, 400);
    assert.equal((await handleRegister(t.provider, req('/api/auth/register', { rawBody: JSON.stringify({ name: 'x'.repeat(10_000) }) }))).status, 413);
    assert.equal((await handleRegister(t.provider, req('/api/auth/register', { rawBody: '[]' }))).status, 400);
  });
});

describe('login', () => {
  it('correct credentials: 200, safe user, secure cookie; a fresh token every time', async () => {
    const t = await registered();
    const a = await handleLogin(t.provider, req('/api/auth/login', { body: { email: 'ASHA@example.com', password: PASSWORD } }));
    const b = await handleLogin(t.provider, req('/api/auth/login', { body: { email: 'asha@example.com', password: PASSWORD } }));
    assert.equal(a.status, 200);
    assert.deepEqual(Object.keys(body(a).user!).sort(), ['contactVerificationRequired', 'email', 'emailVerified', 'id', 'name', 'role']);
    assert.notEqual(tokenFrom(a.headers), tokenFrom(b.headers));
    assert.notEqual(tokenFrom(a.headers), t.token);
  });

  it('the server stores only SHA-256(token): the raw token is nowhere in the repository', async () => {
    const t = await registered();
    const s = [...t.store.sessions.values()][0];
    assert.equal(s.tokenHash, hashSessionToken(t.token));
    assert.equal(JSON.stringify([...t.store.sessions.values()]).includes(t.token), false);
  });

  it('wrong password and unknown email are indistinguishable (status, body, headers)', async () => {
    const t = await registered();
    const wrong = await handleLogin(t.provider, req('/api/auth/login', { body: { email: 'asha@example.com', password: 'Wrong-Password-1' } }));
    const unknown = await handleLogin(t.provider, req('/api/auth/login', { body: { email: 'nobody@example.com', password: 'Wrong-Password-1' } }));
    assert.equal(wrong.status, 401);
    assert.deepEqual(wrong.body, unknown.body);
    assert.deepEqual(wrong.headers, unknown.headers);
    assert.equal(body(wrong).error!.code, 'invalid_credentials');
    assert.equal(wrong.headers['Set-Cookie'], undefined);
  });

  it('does the same password-hashing work for an unknown email as for a known one', async () => {
    const { hasher, calls } = countingHasher();
    const t = makeDeps({ hasher });
    await handleRegister(t.provider, req('/api/auth/register', { body: validRegistration() }));
    const before = calls.verify;
    await handleLogin(t.provider, req('/api/auth/login', { body: { email: 'asha@example.com', password: 'Wrong-Password-1' } }));
    const known = calls.verify - before;
    await handleLogin(t.provider, req('/api/auth/login', { body: { email: 'nobody@example.com', password: 'Wrong-Password-1' } }));
    assert.equal(calls.verify - before - known, known);
    assert.equal(known, 1);
  });

  it('upgrades a weaker stored hash on successful login', async () => {
    const t = await registered();
    const user = [...t.store.users.values()][0];
    const { createScryptHasher } = await import('../../src/lib/auth/password');
    const stronger = createScryptHasher({ ln: 11, r: 8, p: 1, keyLen: 32, saltLen: 16 });
    const deps = { ...t.deps, hasher: stronger };
    const before = user.passwordHash;
    const r = await handleLogin(async () => deps, req('/api/auth/login', { body: { email: 'asha@example.com', password: PASSWORD } }));
    assert.equal(r.status, 200);
    assert.notEqual(user.passwordHash, before);
    assert.match(user.passwordHash, /ln=11/);
  });

  it('rejects bad input and unknown fields with 400 (no login attempted)', async () => {
    const t = await registered();
    for (const b of [{ email: 'asha@example.com' }, { password: PASSWORD }, { email: 'bad', password: 'x' }, { email: 'asha@example.com', password: PASSWORD, role: 'owner' }, { email: { $ne: '' }, password: 'x' }, { email: 'a@b.com', password: { $ne: '' } }]) {
      assert.equal((await handleLogin(t.provider, req('/api/auth/login', { body: b }))).status, 400, JSON.stringify(b));
    }
  });

  it('login revokes the session that was presented (fixation defence)', async () => {
    const t = await registered();
    const r = await handleLogin(t.provider, req('/api/auth/login', { body: { email: 'asha@example.com', password: PASSWORD }, cookie: t.cookie }));
    assert.equal(r.status, 200);
    assert.equal((await handleMe(t.provider, req('/api/auth/me', { cookie: t.cookie }))).status, 401);
    assert.equal((await handleMe(t.provider, req('/api/auth/me', { cookie: cookieFrom(r.headers) }))).status, 200);
  });

  it('returns only a safe same-site redirect target', async () => {
    const t = await registered();
    const go = async (next: string) => body(await handleLogin(t.provider, req('/api/auth/login', { body: { email: 'asha@example.com', password: PASSWORD, next } }))).redirectTo;
    assert.equal(await go('/orders?x=1'), '/orders?x=1');
    for (const evil of ['https://evil.example', '//evil.example', '/\\evil.example', 'javascript:alert(1)']) assert.equal(await go(evil), '/', evil);
  });
});

describe('/api/auth/me and session cookie', () => {
  it('returns the safe profile plus a CSRF token, and never the session token or hashes', async () => {
    const t = await registered();
    const r = await handleMe(t.provider, req('/api/auth/me', { cookie: t.cookie }));
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(body(r)).sort(), ['csrfToken', 'user']);
    assert.equal(body(r).csrfToken, csrfTokenFor(hashSessionToken(t.token), t.deps.config.authSecret));
    assert.equal(JSON.stringify(r.body).includes(t.token), false);
  });
  it('cookie attributes: production vs development', async () => {
    const prod = await registered({ secureCookies: true });
    const dev = await registered({ secureCookies: false });
    const p = prod.headers['Set-Cookie'].split('; '), d = dev.headers['Set-Cookie'].split('; ');
    assert.ok(['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/', 'Max-Age=2592000'].every((a) => p.includes(a)));
    assert.ok(p[0].startsWith('__Host-ul_session='));
    assert.ok(d[0].startsWith('ul_session=') && !d.includes('Secure') && d.includes('HttpOnly'));
  });
});

describe('logout and session lifetime', () => {
  const csrf = (t: Awaited<ReturnType<typeof registered>>) => csrfTokenFor(hashSessionToken(t.token), t.deps.config.authSecret);
  const logout = (t: Awaited<ReturnType<typeof registered>>, headers: Record<string, string> = {}, o: { origin?: string | null } = {}) =>
    handleLogout(t.provider, req('/api/auth/logout', { method: 'POST', cookie: t.cookie, origin: o.origin, headers }));

  it('revokes the session server-side and clears the cookie with matching attributes; the old cookie is then useless', async () => {
    const t = await registered();
    const r = await logout(t, { 'x-csrf-token': csrf(t) });
    assert.equal(r.status, 200);
    const set = serializeSet(t.headers['Set-Cookie']), clear = serializeSet(r.headers['Set-Cookie']);
    assert.equal(clear.name, set.name);
    assert.deepEqual(clear.attrs.filter((a) => !/^(Max-Age|Expires)/.test(a)), set.attrs.filter((a) => !/^(Max-Age|Expires)/.test(a)));
    assert.equal(clear.value, '');
    assert.ok(clear.attrs.includes('Max-Age=0'));
    // reuse of the invalidated session fails everywhere
    assert.equal((await handleMe(t.provider, req('/api/auth/me', { cookie: t.cookie }))).status, 401);
    assert.equal([...t.store.sessions.values()][0].revokedAt instanceof Date, true);
  });
  it('is refused without a valid CSRF token and leaves the session alive', async () => {
    const t = await registered();
    const attempts: Record<string, string>[] = [{}, { 'x-csrf-token': 'wrong' }, { 'x-csrf-token': csrfTokenFor('another-session', t.deps.config.authSecret) }];
    for (const h of attempts) {
      assert.equal((await logout(t, h)).status, 403);
    }
    assert.equal((await handleMe(t.provider, req('/api/auth/me', { cookie: t.cookie }))).status, 200);
  });
  it('is refused cross-origin even with a valid CSRF token', async () => {
    const t = await registered();
    assert.equal((await logout(t, { 'x-csrf-token': csrf(t) }, { origin: 'https://evil.example' })).status, 403);
    assert.equal((await logout(t, { 'x-csrf-token': csrf(t) }, { origin: null })).status, 403);
    assert.equal((await handleMe(t.provider, req('/api/auth/me', { cookie: t.cookie }))).status, 200);
  });
  it('without a session it is an idempotent 200 that still clears the cookie', async () => {
    const t = makeDeps();
    const r = await handleLogout(t.provider, req('/api/auth/logout', { method: 'POST' }));
    assert.equal(r.status, 200);
    assert.match(r.headers['Set-Cookie'], /Max-Age=0/);
  });

  it('rejects forged, malformed, revoked, expired and idle-timed-out sessions', async () => {
    const t = await registered();
    const me = (cookie: string) => handleMe(t.provider, req('/api/auth/me', { cookie }));
    assert.equal((await me('__Host-ul_session=' + 'A'.repeat(43))).status, 401); // well-formed but unknown
    for (const forged of ['__Host-ul_session=garbage', '__Host-ul_session=', '__Host-ul_session=' + t.token + 'x', '__Host-ul_session=' + t.token.slice(1), 'role=owner']) {
      assert.equal((await me(forged)).status, 401, forged);
    }
    assert.equal((await me(t.cookie)).status, 200);

    // idle timeout: 7 days without use
    t.advance(7 * 24 * 3600 * 1000 + 1000);
    assert.equal((await me(t.cookie)).status, 401);
  });
  it('activity refreshes the idle window but never beyond the absolute 30-day cap', async () => {
    const t = await registered();
    const me = () => handleMe(t.provider, req('/api/auth/me', { cookie: t.cookie })).then((r) => r.status);
    const DAY = 24 * 3600 * 1000;
    for (let day = 6; day <= 24; day += 6) { t.advance(6 * DAY); assert.equal(await me(), 200, 'day ' + day); }
    t.advance(6 * DAY + 1000); // now day 30 + 1s
    assert.equal(await me(), 401, 'absolute expiry');
  });
  it('a revoked-in-database session is rejected on the very next request', async () => {
    const t = await registered();
    await t.deps.repo.revokeAllSessionsForUser([...t.store.users.values()][0].id, new Date());
    assert.equal((await handleMe(t.provider, req('/api/auth/me', { cookie: t.cookie }))).status, 401);
  });
});

function serializeSet(header: string) {
  const [first, ...attrs] = header.split('; ');
  const i = first.indexOf('=');
  return { name: first.slice(0, i), value: first.slice(i + 1), attrs };
}
void ORIGIN;
