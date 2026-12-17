/** Exercise the Next.js form client with the production handlers and an isolated mailbox. */
const assert = require('node:assert/strict');
const { it } = require('node:test');
const { makeOtpDeps } = require('../helpers/otp-fixtures.ts');
const { validRegistration, ORIGIN } = require('../helpers/auth-fixtures.ts');
const h = require('../../src/lib/auth/handlers.ts');
const { secondsLeft, submitAuth } = require('../../src/app/(shop)/login/otp-client.ts');

const registration = { kind: 'register', ...validRegistration({ email: ' Asha@Example.com ' }) };
const login = { kind: 'login', email: registration.email, password: registration.password };
const enroll = () => submitAuth(registration, '/checkout');
const verify = (pending, code) => submitAuth({ kind: 'confirm', pending, code }, '/checkout');

function setup(t, keepCookie = true) {
  const deps = makeOtpDeps();
  t.mock.method(Date, 'now', () => deps.clock.ms);
  let cookie = '';
  const requests = [];
  const handlers = {
    '/api/auth/register': h.handleRegister, '/api/auth/login': h.handleLogin,
    '/api/auth/verification/confirm': h.handleConfirmEmailVerification,
    '/api/auth/verification/resend': h.handleResendEmailVerification, '/api/auth/me': h.handleMe,
  };
  t.mock.method(globalThis, 'fetch', async (path, options) => {
    requests.push(path);
    const headers = { ...options.headers, origin: ORIGIN };
    if (cookie) headers.cookie = cookie;
    const request = new Request(ORIGIN + path, { method: options.method, headers, body: options.body });
    const r = await handlers[path](deps.provider, request);
    if (keepCookie && r.headers['Set-Cookie']) cookie = r.headers['Set-Cookie'].split(';')[0];
    return Response.json(r.body, { status: r.status, headers: r.headers });
  });
  return { ...deps, requests };
}

it('Next registration stays pending until the code and the browser session both succeed', async t => {
  const x = setup(t);
  const r = await enroll();
  assert.equal(r.kind, 'pending');
  assert.deepEqual(Object.keys(r.pending).sort(), ['challenge', 'email', 'resendAt']);
  assert.equal(r.pending.email, 'asha@example.com');
  assert.equal(x.store.sessions.size, 0);
  assert.deepEqual(x.requests, ['/api/auth/register']);
  assert.deepEqual(await verify(r.pending, x.latestCode()), { kind: 'signed', destination: '/checkout' });
  assert.equal(x.requests.at(-1), '/api/auth/me');
  assert.equal((await verify(r.pending, x.latestCode())).kind, 'error');
});

it('Next resend waits 30 seconds, rotates the challenge and rejects the stale proof', async t => {
  const x = setup(t);
  const { pending } = await enroll();
  const resend = () => submitAuth({ kind: 'resend', pending }, '/checkout');
  assert.equal(secondsLeft(pending, Date.now()), 30);
  x.advance(29_999);
  assert.equal(secondsLeft(pending, Date.now()), 1);
  assert.equal((await resend()).kind, 'error');
  assert.equal(x.requests.length, 1);
  x.advance(1);
  const fresh = await resend();
  assert.equal(fresh.kind, 'pending');
  assert.equal(secondsLeft(fresh.pending, Date.now()), 30);
  assert.ok(fresh.pending.challenge !== pending.challenge);
  assert.equal((await verify(pending, x.latestCode())).kind, 'error');
  assert.equal((await verify(fresh.pending, x.latestCode())).kind, 'signed');
});

it('Next unverified login prompts for a code and verified login uses a safe destination without mail', async t => {
  const x = setup(t);
  await enroll();
  x.advance(30_000);
  const r = await submitAuth(login, '/orders');
  assert.equal(r.kind, 'pending');
  assert.equal(x.store.sessions.size, 0);
  assert.equal((await verify(r.pending, x.latestCode())).kind, 'signed');
  assert.deepEqual(await submitAuth(login, '/orders'), { kind: 'signed', destination: '/orders' });
  assert.deepEqual(await submitAuth(login, '/x/..//example.invalid'), { kind: 'signed', destination: '/shop' });
  assert.equal(x.messages.length, 2);
});

it('Next stays on the form when the browser does not retain the session cookie', async t => {
  const x = setup(t, false);
  const { pending } = await enroll();
  assert.equal((await verify(pending, x.latestCode())).kind, 'error');
  assert.equal(x.requests.at(-1), '/api/auth/me');
});

it('Next rejects malformed successes and never treats an old registration response as login', async t => {
  const replies = [
    [202, { otpRequired: true, resendAfterSec: 30 }],
    [201, { user: { id: 'a', role: 'customer', emailVerified: true } }],
    [200, { user: { id: 'a', role: 'customer', emailVerified: false } }],
    [200, null],
  ];
  const requests = [];
  t.mock.method(globalThis, 'fetch', async path => {
    requests.push(path);
    const [status, data] = replies.shift();
    return Response.json(data, { status });
  });
  for (const action of [registration, registration, login, login]) {
    assert.equal((await submitAuth(action, '/shop')).kind, 'error');
  }
  assert.equal(requests.includes('/api/auth/me'), false);
});
