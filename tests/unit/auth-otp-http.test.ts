import assert from 'node:assert/strict';
import { chooseOtpEmail, createResendEmailProvider } from '../../src/lib/auth/verification/providers';
import { it } from 'node:test';
import { RATE_RULES } from '../../src/lib/auth/constants';
import {
  handleConfirmEmailVerification as confirm, handleResendEmailVerification as resend,
  handleLogin, handleRegister, handleMe, type ApiResult,
} from '../../src/lib/auth/handlers';
import { hashSessionToken } from '../../src/lib/auth/tokens';
import { cookieFrom, PASSWORD, quietly, req, validRegistration } from '../helpers/auth-fixtures';
import { makeOtpDeps } from '../helpers/otp-fixtures';

const registerPath = '/api/auth/register', loginPath = '/api/auth/login';
const confirmPath = '/api/auth/verification/confirm', resendPath = '/api/auth/verification/resend';
const input = validRegistration();
const email = input.email;
const credentials = { email, password: PASSWORD };
const register = (t: ReturnType<typeof makeOtpDeps>) => handleRegister(t.provider, req(registerPath, { body: input }));
function pending(r: ApiResult) {
  assert.equal(r.status, 202);
  assert.equal(r.headers['Set-Cookie'], undefined);
  assert.equal(r.headers['Cache-Control'], 'no-store');
  const b = r.body as { challenge: string; otpRequired: boolean; resendAfterSec: number };
  assert.deepEqual(Object.keys(b).sort(), ['challenge', 'otpRequired', 'resendAfterSec']);
  assert.equal(b.otpRequired, true);
  assert.equal(b.resendAfterSec, 30);
  assert.ok(/^[a-f0-9]{96}$/.test(b.challenge));
  return b.challenge;
}
async function setup() {
  const t = makeOtpDeps();
  const challenge = pending(await register(t));
  return { ...t, challenge };
}

it('registration requires confirmation, normalizes email, sets one cookie and refuses replay', async () => {
  const t = await setup();
  const submit = () => confirm(t.provider, req(confirmPath, { body: {
    email: '  ASHA@example.com ', challenge: t.challenge, code: t.latestCode(), next: '/orders',
  } }));
  const r = await submit();
  assert.equal(r.status, 200);
  assert.equal((r.body as { redirectTo: string }).redirectTo, '/orders');
  const cookie = cookieFrom(r.headers);
  assert.ok(cookie.startsWith('__Host-ul_session='));
  assert.equal((await handleMe(t.provider, req('/api/auth/me', { cookie }))).status, 200);
  const again = await submit();
  assert.equal(again.status, 400);
  assert.equal(again.headers['Set-Cookie'], undefined);
  assert.equal(t.store.sessions.size, 1);
});

it('an unverified login gets a challenge, then subsequent verified login skips mail', async () => {
  const t = await setup();
  t.advance(30_000);
  const login = () => handleLogin(t.provider, req(loginPath, { body: credentials }));
  const challenge = pending(await login());
  assert.equal(t.store.sessions.size, 0);
  assert.equal(t.messages.length, 2);
  const r = await confirm(t.provider, req(confirmPath, { body: { email, challenge, code: t.latestCode(), next: '//example.invalid' } }));
  assert.equal(r.status, 200);
  assert.equal((r.body as { redirectTo: string }).redirectTo, '/');
  const signed = await login();
  assert.equal(signed.status, 200);
  assert.ok(signed.headers['Set-Cookie']);
  assert.equal(t.messages.length, 2);
});

it('resending needs the current challenge and rotates both code and challenge', async () => {
  const t = await setup();
  const send = (challenge: string) => resend(t.provider, req(resendPath, { body: { email, challenge } }));
  const firstCode = t.latestCode();
  const early = pending(await send(t.challenge));
  assert.equal(t.messages.length, 1);
  t.advance(30_000);
  const challenge = pending(await send(early));
  assert.equal(t.messages.length, 2);
  const verify = (proof: string, code: string) => confirm(t.provider, req(confirmPath, { body: { email, challenge: proof, code } }));
  const stale = await verify(early, t.latestCode());
  const wrong = await verify(challenge, firstCode);
  assert.equal(stale.status, 400);
  assert.deepEqual(stale.body, wrong.body);
  assert.equal(t.store.sessions.size, 0);
  assert.equal((await verify(challenge, t.latestCode())).status, 200);
});

it('a duplicate registration has the same public shape without granting verification access', async () => {
  const t = await setup();
  const challenge = pending(await register(t));
  assert.equal(t.messages.length, 1);
  const r = await confirm(t.provider, req(confirmPath, { body: { email, challenge, code: t.latestCode() } }));
  assert.equal(r.status, 400);
  assert.equal(t.store.sessions.size, 0);
});

it('rejects cross-site requests, oversized input, old link tokens and untrusted identity fields', async () => {
  const t = await setup();
  const body = { email, challenge: t.challenge };
  for (const handler of [confirm, resend]) {
    const path = handler === confirm ? confirmPath : resendPath;
    assert.equal((await handler(t.provider, req(path, { body, origin: 'https://evil.invalid' }))).status, 403);
    assert.equal((await handler(t.provider, req(path, { rawBody: 'x'.repeat(6000) }))).status, 413);
    for (const invalid of [{ ...body, userId: 'abc' }, { ...body, role: 'owner' }, { token: 'a'.repeat(43) }, { email }]) {
      assert.equal((await handler(t.provider, req(path, { body: invalid }))).status, 400);
    }
  }
  assert.equal(t.store.sessions.size, 0);
  assert.equal(t.messages.length, 1);
});

it('counts malformed submitted codes and rejects a sixth guess even if correct', async () => {
  const t = await setup();
  const submit = (code: unknown) => confirm(t.provider, req(confirmPath, { body: { email, challenge: t.challenge, code } }));
  for (const guess of [null, '123', 123456, {}, 'abc', t.latestCode()]) {
    const r = await submit(guess);
    assert.equal(r.status, 400);
    assert.equal(r.headers['Set-Cookie'], undefined);
  }
  assert.equal([...t.records.values()][0].failedAttempts, 5);
  assert.equal(t.store.sessions.size, 0);
});

it('registration limits normalized email independently of changing IP addresses', async () => {
  const t = makeOtpDeps({ trustProxy: true });
  for (let i = 0; i <= RATE_RULES.registerAccount.limit; i++) {
    const body = { ...input, email: i % 2 ? email.toUpperCase() : email };
    const r = await handleRegister(t.provider, req(registerPath, { body, headers: { 'x-real-ip': '192.0.2.' + (i + 1) } }));
    assert.equal(r.status, i === RATE_RULES.registerAccount.limit ? 429 : 202);
  }
  assert.equal(t.messages.length, 1);
});

for (const [label, handler, path, account, ip] of [
  ['confirm', confirm, confirmPath, RATE_RULES.emailVerifyConfirmAccount, RATE_RULES.emailVerifyConfirmIp],
  ['resend', resend, resendPath, RATE_RULES.emailVerifyResendUser, RATE_RULES.emailVerifyResendIp],
] as const) {
  it(label + ' enforces both address and IP limits without looking up limited requests', async () => {
    for (const byIp of [false, true]) {
      const t = makeOtpDeps({ trustProxy: true });
      const limit = (byIp ? ip : account).limit;
      for (let i = 0; i <= limit; i++) {
        const body = { email: byIp ? 'absent' + i + '@example.com' : email, challenge: 'a'.repeat(96), ...(handler === confirm ? { code: 'invalid' } : {}) };
        const before = t.store.calls.findUserByEmail;
        const r = await handler(t.provider, req(path, { body, headers: { 'x-real-ip': '192.0.2.' + (byIp ? 1 : i + 1) } }));
        if (i === limit) {
          assert.equal(r.status, 429);
          assert.ok(Number(r.headers['Retry-After']) > 0);
          assert.equal(t.store.calls.findUserByEmail, before);
        } else assert.equal(r.status, handler === confirm ? 400 : 202);
      }
    }
  });
}

it('limiter failures block both OTP actions and never echo arbitrary error metadata', async () => {
  const t = await setup();
  const marker = 'sensitive-fixture';
  t.deps.limiter = { hit: async () => { throw Object.assign(new Error(marker), { name: marker, code: marker }); } };
  const body = { email, challenge: t.challenge, code: t.latestCode() };
  for (const handler of [confirm, resend]) {
    const { result, logged } = await quietly(() => handler(t.provider, req(handler === confirm ? confirmPath : resendPath, { body })));
    assert.equal(result.status, 503);
    assert.ok(!logged.includes(marker) && !JSON.stringify(result.body).includes(marker));
    assert.equal(t.store.sessions.size, 0);
  }
});

it('an old unverified session remains invalid after OTP while the new session is valid', async () => {
  const t = await setup();
  const userId = [...t.store.users.keys()][0];
  const raw = t.deps.newToken();
  const now = t.deps.now();
  await t.deps.repo.createSession({ userId, tokenHash: hashSessionToken(raw), now, expiresAt: new Date(now.getTime() + 60_000) });
  const me = (cookie: string) => handleMe(t.provider, req('/api/auth/me', { cookie }));
  const legacy = '__Host-ul_session=' + raw;
  assert.equal((await me(legacy)).status, 401);
  t.advance(1_000);
  const r = await confirm(t.provider, req(confirmPath, { body: { email, challenge: t.challenge, code: t.latestCode() } }));
  assert.equal((await me(legacy)).status, 401);
  assert.equal((await me(cookieFrom(r.headers))).status, 200);
});

it('deferred mail runs once after registration and duplicate registration queues nothing', async () => {
  const t = makeOtpDeps();
  const jobs: Array<() => Promise<void>> = [];
  t.deps.otp.defer = work => { jobs.push(work); };
  pending(await register(t));
  pending(await register(t));
  assert.equal(t.messages.length, 0);
  assert.equal(jobs.length, 1);
  await jobs[0]();
  assert.equal(t.messages.length, 1);
  assert.equal(t.store.sessions.size, 0);
});

it('waits for inline Resend acceptance before returning a pending challenge', async () => {
  const t = makeOtpDeps();
  const events: string[] = [];
  let started!: () => void, finish!: () => void;
  const request = new Promise<void>(resolve => { started = resolve; });
  const response = new Promise<void>(resolve => { finish = resolve; });
  t.deps.otp.email = createResendEmailProvider('"Bearer re_fixture"', '"Shop <onboarding@resend.dev>"',
    async (_, init) => {
      started();
      await response;
      assert.equal(new Headers(init?.headers).get('Authorization'), 'Bearer re_fixture');
      assert.equal(JSON.parse(String(init?.body)).from, 'Shop <onboarding@resend.dev>');
      return new Response('{}');
    }, value => events.push(value));
  const result = register(t).then(r => { events.push('pending'); return r; });
  await Promise.race([request, result]);
  assert.deepEqual(events, []);
  finish();
  pending(await result);
  assert.deepEqual(events, ['accepted', 'pending']);
  assert.equal(t.store.sessions.size, 0);
});

for (const [status, message, outcome] of [
  [403, 'API key is invalid', 'key_rejected'],
  [403, 'You can only send testing emails to your own email', 'test_recipient_restricted'],
  [403, 'Domain is not verified', 'domain_unverified'],
  [422, 'Unrecognized input', 'http_422'],
  [429, 'Limit', 'rate_limited'],
  [503, 'Unavailable', 'provider_error'],
  [0, 'Fetch failed', 'network_error'],
] as const) {
  it('sanitizes OTP delivery failure ' + outcome + ' and permits a later resend', async () => {
    const t = makeOtpDeps();
    const events: string[] = [];
    const mailbox = t.deps.otp.email;
    t.deps.otp.email = createResendEmailProvider('re_fixture', 'sender@example.com', async () => {
      if (!status) throw new Error('sensitive-fixture');
      return Response.json({ message: message + ' sensitive-fixture' }, { status });
    }, value => events.push(value));
    const challenge = pending(await register(t));
    assert.deepEqual(events, [outcome]);
    assert.equal(t.store.sessions.size, 0);
    assert.equal([...t.records.values()][0].failedAttempts, 5);
    t.deps.otp.email = mailbox;
    t.advance(31_000);
    pending(await resend(t.provider, req(resendPath, { body: { email, challenge } })));
    assert.equal(t.messages.length, 1);
    assert.equal(t.store.sessions.size, 0);
  });
}

const senders = {
  BREVO_API_KEY: 'test-only', BREVO_FROM_EMAIL: 'shop@example.org',
  RESEND_API_KEY: 're_fixture', RESEND_FROM_EMAIL: 'shop@example.com',
};

it('keeps Resend outside preview and during partial Brevo setup', () => {
  for (const settings of [{ BREVO_API_KEY: '' }, { BREVO_FROM_EMAIL: '' }]) {
    assert.equal(chooseOtpEmail({ ...senders, ...settings }, true, assert.fail)?.name, 'resend');
  }
  assert.equal(chooseOtpEmail(senders, false, assert.fail)?.name, 'resend');
  assert.equal(chooseOtpEmail({}, true, assert.fail), null);
});

it('Brevo sends to a distinct recipient and registration stays pending until confirmation', async () => {
  const t = makeOtpDeps();
  const calls: Request[] = [];
  t.deps.otp.email = chooseOtpEmail(senders, true, assert.fail, async (url, init) => {
    calls.push(new Request(url, init));
    return Response.json({ messageId: 'test' }, { status: 201 });
  });
  const challenge = pending(await register(t));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://api.brevo.com/v3/smtp/email');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers.get('api-key'), senders.BREVO_API_KEY);
  const body = await calls[0].json();
  assert.deepEqual(body.sender, { name: 'Unbox Love', email: senders.BREVO_FROM_EMAIL });
  assert.deepEqual(body.to, [{ email }]);
  assert.ok(!JSON.stringify(body).includes(senders.BREVO_API_KEY));
  assert.equal(t.store.sessions.size, 0);
  const code = body.textContent.match(/\b\d{6}\b/)[0];
  const result = await confirm(t.provider, req(confirmPath, { body: { email, challenge, code } }));
  assert.equal(result.status, 200);
  assert.equal(t.store.sessions.size, 1);
});

for (const status of [0, 401, 403, 429, 500]) {
  it('Brevo failure ' + status + ' stays private and never sends twice', async () => {
    const t = makeOtpDeps();
    const labels: string[] = [];
    let calls = 0;
    t.deps.otp.email = chooseOtpEmail(senders, true, label => labels.push(label), async () => {
      calls++;
      if (!status) throw new Error('private');
      return new Response('private', { status });
    });
    pending(await register(t));
    assert.equal(calls, 1);
    assert.deepEqual(labels, [status ? 'brevo_http_' + status : 'brevo_network_error']);
    assert.equal(t.store.sessions.size, 0);
    assert.equal([...t.records.values()][0].failedAttempts, 5);
  });
}

for (const [status, message, label] of [
  [401, 'We have detected you are using an unrecognised IP address 192.0.2.1', 'brevo_http_401_ip_blocked'],
  [403, 'IP not authorized', 'brevo_http_403_ip_blocked'],
  [401, 'Key not found', 'brevo_http_401_key_rejected'],
  [401, 'Unauthorized', 'brevo_http_401'],
] as const) {
  it('classifies ' + label + ' without exposing provider details', async () => {
    const t = makeOtpDeps();
    const labels: string[] = [];
    t.deps.otp.email = chooseOtpEmail(senders, true, label => labels.push(label), async () =>
      Response.json({ message: message + ' private@example.org 123456', key: senders.BREVO_API_KEY }, { status }));
    pending(await register(t));
    assert.deepEqual(labels, [label]);
    assert.equal(t.store.sessions.size, 0);
    assert.equal([...t.records.values()][0].failedAttempts, 5);
  });
}
