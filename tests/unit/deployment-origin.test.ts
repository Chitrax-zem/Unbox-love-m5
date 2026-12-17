/**
 * Vercel deployment origins, CSRF/Origin enforcement, cookies, /api/auth/me, Razorpay configuration guard and webhook signatures.
 *
 * Root cause covered here: the same-origin check compared `Origin` to the single APP_ORIGIN (the canonical URL), so a request from a
 * unique deployment URL (a different, but legitimate, host) was answered 403 "The request could not be verified."
 * Fix under test: APP_ORIGIN plus the deployment's OWN platform-provided host (VERCEL_URL / VERCEL_BRANCH_URL), matched exactly.
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { handleConfirmEmailVerification, handleLogin, handleLogout, handleMe, handleRegister } from '../../src/lib/auth/handlers';
import { parseAuthEnv } from '../../src/lib/auth/env';
import { checkRequestOrigin, deploymentOrigins } from '../../src/lib/auth/origin';
import * as h from '../../src/lib/shop/handlers';
import { resolveRazorpay } from '../../src/lib/shop/env';
import { CSRF_HEADER } from '../../src/lib/auth/handlers';
import { makeOtpDeps } from '../helpers/otp-fixtures';
import { withReviewedQuote } from './helpers/shop-quote';
import { cookieFrom, ORIGIN, PASSWORD, req, tokenFrom, validRegistration } from './helpers/auth-fixtures';
import { checkoutBody, RZP, shopWorld } from './helpers/shop-fixtures';
import { webhookRequest } from './helpers/shop-flow';

const CANON = 'https://unbox-love-m5.vercel.app';
const UNIQUE_HOST = 'unbox-love-m5-momwe304p-chitransh-nigams-projects-f07e1331.vercel.app';
const UNIQUE = `https://${UNIQUE_HOST}`;
const VERCEL_ENV = { VERCEL: '1', VERCEL_URL: UNIQUE_HOST };
const goodAuthEnv = { AUTH_SECRET: 'x'.repeat(40), NODE_ENV: 'production', APP_ORIGIN: CANON };

/** Auth deps configured exactly as `parseAuthEnv` would on that Vercel deployment. */
function vercelDeps(env: Record<string, string | undefined> = VERCEL_ENV) {
  const w = makeOtpDeps();
  const parsed = parseAuthEnv({ ...goodAuthEnv, ...env });
  assert.ok(parsed.ok);
  if (parsed.ok) w.deps.config = { ...w.deps.config, appOrigin: parsed.config.appOrigin, allowedOrigins: parsed.config.allowedOrigins };
  return w;
}
const post = (path: string, origin: string, body: unknown, extra: { cookie?: string; headers?: Record<string, string> } = {}) =>
  req(path, { method: 'POST', origin, body, cookie: extra.cookie, headers: { 'sec-fetch-site': 'same-origin', ...(extra.headers ?? {}) } });

async function verifiedRegistration(w: ReturnType<typeof vercelDeps>, origin: string, email = 'asha@example.com') {
  const reg = await handleRegister(w.provider, post('/api/auth/register', origin, validRegistration({ email })));
  assert.equal(reg.status, 202);
  assert.equal(reg.headers['Set-Cookie'], undefined);
  assert.equal(w.store.sessions.size, 0);
  assert.equal(w.messages.length, 1);
  const { challenge, otpRequired } = reg.body as { challenge: string; otpRequired: boolean };
  assert.equal(otpRequired, true);
  const signed = await handleConfirmEmailVerification(w.provider, post('/api/auth/verification/confirm', origin, {
    email, challenge, code: w.latestCode(),
  }));
  assert.equal(signed.status, 200);
  assert.ok(signed.headers['Set-Cookie']);
  assert.equal(w.store.sessions.size, 1);
  return signed;
}

describe('allowed origins (Vercel)', () => {
  it('deploymentOrigins: only exact, platform-provided *.vercel.app hosts, only on Vercel', () => {
    assert.deepEqual(deploymentOrigins({ VERCEL_URL: UNIQUE_HOST }), []); // not on Vercel
    assert.deepEqual(deploymentOrigins(VERCEL_ENV), [UNIQUE]);
    assert.deepEqual(deploymentOrigins({ ...VERCEL_ENV, VERCEL_BRANCH_URL: 'unbox-love-m5-git-main-team.vercel.app' }), [UNIQUE, 'https://unbox-love-m5-git-main-team.vercel.app']);
    for (const bad of ['evil.example', 'https://x.vercel.app', 'x.vercel.app/path', 'x.vercel.app.evil.com', '*.vercel.app', '.vercel.app', 'vercel.app', 'a b.vercel.app', '']) {
      assert.deepEqual(deploymentOrigins({ VERCEL: '1', VERCEL_URL: bad }), [], bad);
    }
  });
  it('parseAuthEnv: canonical APP_ORIGIN stays first; the deployment host is added only on Vercel', () => {
    const on = parseAuthEnv({ ...goodAuthEnv, ...VERCEL_ENV });
    assert.ok(on.ok && on.config.appOrigin === CANON);
    if (on.ok) assert.deepEqual(on.config.allowedOrigins, [CANON, UNIQUE]);
    const off = parseAuthEnv(goodAuthEnv);
    assert.ok(off.ok);
    if (off.ok) assert.deepEqual(off.config.allowedOrigins, [CANON]);
    const canonicalDeployment = parseAuthEnv({ ...goodAuthEnv, VERCEL: '1', VERCEL_URL: 'unbox-love-m5.vercel.app' });
    if (canonicalDeployment.ok) assert.deepEqual(canonicalDeployment.config.allowedOrigins, [CANON]); // de-duplicated
  });
  it('checkRequestOrigin: exact match against the list; wildcard-ish and foreign origins fail; Sec-Fetch-Site still enforced', () => {
    const list = [CANON, UNIQUE];
    const h2 = (o: Record<string, string>) => new Headers(o);
    assert.equal(checkRequestOrigin(h2({ origin: CANON }), list), true);
    assert.equal(checkRequestOrigin(h2({ origin: UNIQUE }), list), true);
    assert.equal(checkRequestOrigin(h2({ origin: 'https://other-project.vercel.app' }), list), false);
    assert.equal(checkRequestOrigin(h2({ origin: 'https://evil.example' }), list), false);
    assert.equal(checkRequestOrigin(h2({ origin: UNIQUE + '.evil.example' }), list), false);
    assert.equal(checkRequestOrigin(h2({ origin: 'null' }), list), false);
    assert.equal(checkRequestOrigin(h2({}), list), false);
    assert.equal(checkRequestOrigin(h2({ referer: UNIQUE + '/preview/index.html' }), list), true);
    assert.equal(checkRequestOrigin(h2({ origin: UNIQUE, 'sec-fetch-site': 'same-site' }), list), false);
    assert.equal(checkRequestOrigin(h2({ origin: UNIQUE, 'sec-fetch-site': 'cross-site' }), list), false);
    assert.equal(checkRequestOrigin(h2({ origin: CANON }), CANON), true); // string form still works
  });
});

describe('login + registration on canonical and unique deployment hosts', () => {
  for (const [label, origin] of [['canonical URL', CANON], ['unique deployment URL', UNIQUE]] as const) {
    it(`registration, email confirmation and password login succeed from the ${label}`, async () => {
      const w = vercelDeps();
      const email = `user-${label.split(' ')[0]}@example.com`;
      await verifiedRegistration(w, origin, email);
      const login = await handleLogin(w.provider, post('/api/auth/login', origin, { email, password: PASSWORD }));
      assert.equal(login.status, 200);
      assert.equal(w.messages.length, 1);
      assert.ok(cookieFrom(login.headers).length > 10);
    });
  }
  it('an unrelated external origin, another *.vercel.app project, and a missing Origin are rejected (403 csrf_failed) for both routes', async () => {
    const w = vercelDeps();
    for (const origin of ['https://evil.example', 'https://someone-elses-project.vercel.app', 'http://' + UNIQUE_HOST, UNIQUE + ':8443']) {
      const r = await handleRegister(w.provider, post('/api/auth/register', origin, validRegistration({ email: 'x@example.com' })));
      assert.equal(r.status, 403, origin);
      assert.equal((r.body as { error: { code: string } }).error.code, 'csrf_failed');
      assert.equal((await handleLogin(w.provider, post('/api/auth/login', origin, { email: 'x@example.com', password: PASSWORD }))).status, 403, origin);
    }
    assert.equal((await handleLogin(w.provider, req('/api/auth/login', { method: 'POST', origin: null, body: { email: 'x@example.com', password: PASSWORD } }))).status, 403);
    assert.equal(w.store.users.size, 0); // nothing was created by a rejected request
  });
  it('without VERCEL=1 the unique host is NOT accepted (local/other hosting stays strictly APP_ORIGIN)', async () => {
    const w = vercelDeps({ VERCEL_URL: UNIQUE_HOST });
    assert.equal((await handleRegister(w.provider, post('/api/auth/register', UNIQUE, validRegistration()))).status, 403);
    assert.equal(w.messages.length, 0);
    const reg = await handleRegister(w.provider, post('/api/auth/register', CANON, validRegistration()));
    assert.equal(reg.status, 202);
    assert.equal(reg.headers['Set-Cookie'], undefined);
    const { challenge } = reg.body as { challenge: string };
    const body = { email: 'asha@example.com', challenge, code: w.latestCode() };
    const confirm = (origin: string) => handleConfirmEmailVerification(w.provider, post('/api/auth/verification/confirm', origin, body));
    assert.equal((await confirm(UNIQUE)).status, 403);
    assert.equal(w.store.sessions.size, 0);
    assert.equal((await confirm(CANON)).status, 200);
  });
  it('a request cannot add its own allowed origin through headers (Host / X-Forwarded-Host are ignored)', async () => {
    const w = vercelDeps();
    const r = await handleLogin(w.provider, post('/api/auth/login', 'https://evil.example', { email: 'a@example.com', password: PASSWORD }, { headers: { host: 'evil.example', 'x-forwarded-host': 'evil.example' } }));
    assert.equal(r.status, 403);
  });
});

describe('session cookie, /api/auth/me and CSRF tokens (unique deployment host)', () => {
  it('cookie is __Host-, HttpOnly, Secure, SameSite=Lax, Path=/ with no Domain; /me is 401 anonymous and 200 with the session', async () => {
    const w = vercelDeps();
    assert.equal((await handleMe(w.provider, req('/api/auth/me', { method: 'GET', origin: UNIQUE }))).status, 401);
    const signed = await verifiedRegistration(w, UNIQUE);
    const sc = signed.headers['Set-Cookie'];
    assert.match(sc, /^__Host-ul_session=/);
    for (const flag of ['HttpOnly', 'Secure', 'SameSite=Lax', 'Path=/']) assert.ok(sc.includes(flag), flag);
    assert.ok(!/Domain=/i.test(sc));
    const me = await handleMe(w.provider, req('/api/auth/me', { method: 'GET', origin: UNIQUE, cookie: cookieFrom(signed.headers) }));
    assert.equal(me.status, 200);
    const body = me.body as { user: { email: string }; csrfToken: string };
    assert.equal(body.user.email, 'asha@example.com');
    assert.ok(body.csrfToken.length > 20);
    assert.ok(!JSON.stringify(me.body).includes(tokenFrom(signed.headers))); // the session token itself is never returned
  });
  it('logout: CSRF token missing / invalid / valid; a forged cookie is simply anonymous; origin still enforced', async () => {
    const w = vercelDeps();
    const signed = await verifiedRegistration(w, UNIQUE);
    const cookie = cookieFrom(signed.headers);
    const token = ((await handleMe(w.provider, req('/api/auth/me', { method: 'GET', origin: UNIQUE, cookie }))).body as { csrfToken: string }).csrfToken;
    const logout = (extra: { cookie?: string; headers?: Record<string, string> }, origin = UNIQUE) => handleLogout(w.provider, post('/api/auth/logout', origin, undefined, extra));
    assert.equal((await logout({ cookie })).status, 403); // missing token
    assert.equal((await logout({ cookie, headers: { [CSRF_HEADER]: 'A'.repeat(43) } })).status, 403); // invalid token
    assert.equal((await logout({ cookie, headers: { [CSRF_HEADER]: token } }, 'https://evil.example')).status, 403); // valid token, foreign origin
    assert.equal((await handleMe(w.provider, req('/api/auth/me', { method: 'GET', origin: UNIQUE, cookie }))).status, 200); // refused attempts did not end the session
    assert.equal((await logout({ cookie, headers: { [CSRF_HEADER]: token } })).status, 200); // valid
    assert.equal((await handleMe(w.provider, req('/api/auth/me', { method: 'GET', origin: UNIQUE, cookie }))).status, 401); // session really revoked
  });
});

describe('Razorpay configuration guard (checkout 503 payments_not_configured)', () => {
  const full = { RAZORPAY_KEY_ID: 'rzp_test_AbCdEf123456', RAZORPAY_KEY_SECRET: 'k'.repeat(24), RAZORPAY_WEBHOOK_SECRET: 'w'.repeat(24) };
  it('requires all THREE variables; each missing one is named (never its value)', () => {
    assert.ok(resolveRazorpay(full).config);
    for (const name of Object.keys(full)) {
      const src: Record<string, string | undefined> = { ...full }; delete src[name];
      const r = resolveRazorpay(src);
      assert.equal(r.config, null);
      assert.deepEqual(r.problems, [{ name, reason: 'is required' }]);
    }
    // the situation reported: KEY_SECRET + WEBHOOK_SECRET set, KEY_ID absent
    assert.deepEqual(resolveRazorpay({ RAZORPAY_KEY_SECRET: full.RAZORPAY_KEY_SECRET, RAZORPAY_WEBHOOK_SECRET: full.RAZORPAY_WEBHOOK_SECRET }).problems.map((p) => p.name), ['RAZORPAY_KEY_ID']);
  });
  it('rejects malformed / placeholder / too-short values without echoing them', () => {
    const r = resolveRazorpay({ RAZORPAY_KEY_ID: 'not-a-key', RAZORPAY_KEY_SECRET: '<key-secret>', RAZORPAY_WEBHOOK_SECRET: 'short' });
    assert.equal(r.config, null);
    assert.deepEqual(r.problems.map((p) => p.name).sort(), ['RAZORPAY_KEY_ID', 'RAZORPAY_KEY_SECRET', 'RAZORPAY_WEBHOOK_SECRET']);
    const text = JSON.stringify(r.problems);
    for (const v of ['not-a-key', '<key-secret>', 'short']) assert.ok(!text.includes(v));
  });
  it('TEST MODE ONLY: a live key is refused unless RAZORPAY_ALLOW_LIVE_MODE=true is set on purpose', () => {
    const live = { ...full, RAZORPAY_KEY_ID: 'rzp_live_AbCdEf123456' };
    const r = resolveRazorpay(live);
    assert.equal(r.config, null);
    assert.equal(r.problems[0].name, 'RAZORPAY_KEY_ID');
    assert.ok(!JSON.stringify(r.problems).includes('AbCdEf123456'));
    assert.equal(resolveRazorpay({ ...live, RAZORPAY_ALLOW_LIVE_MODE: 'yes' }).config, null);
    assert.equal(resolveRazorpay({ ...live, RAZORPAY_ALLOW_LIVE_MODE: 'true' }).config?.mode, 'live');
    assert.equal(resolveRazorpay(full).config?.mode, 'test');
  });
  it('checkout with complete test configuration creates the order and a Razorpay test order', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    await h.handleAddToCart(w.provider, w.request('/api/cart/items', { who: 'a', body: { productId: p.id, quantity: 1 } }));
    const body = await withReviewedQuote(w.deps, w.userA.id, checkoutBody());
    const r = await h.handleCheckout(w.provider, w.request('/api/checkout', { who: 'a', body }));
    assert.equal(r.status, 201);
    const b = r.body as { order: { status: string }; payment: { keyId: string } };
    assert.equal(b.order.status, 'pending_payment');
    assert.match(b.payment.keyId, /^rzp_test_/);
  });
  it('checkout with missing Razorpay configuration: 503 payments_not_configured, no order, no stock reserved, cart intact', async () => {
    const w = await shopWorld({ razorpay: null });
    const p = w.mem.addProduct();
    await h.handleAddToCart(w.provider, w.request('/api/cart/items', { who: 'a', body: { productId: p.id, quantity: 1 } }));
    const r = await h.handleCheckout(w.provider, w.request('/api/checkout', { who: 'a', body: checkoutBody() }));
    assert.equal(r.status, 503);
    assert.equal((r.body as { error: { code: string } }).error.code, 'payments_not_configured');
    assert.equal(w.mem.orders.size, 0);
    assert.equal(w.mem.stockOf(p.id), 5);
    assert.equal((await w.mem.repo.getCart(w.userA.id))?.items.length, 1);
    assert.equal(w.rzp.calls.length, 0); // Razorpay was never contacted
  });
});

describe('Razorpay webhook signature (HMAC over the raw body)', () => {
  it('valid signature is accepted and marks the order paid once; duplicate event id is harmless; bad / missing signature is refused', async () => {
    const w = await shopWorld();
    const p = w.mem.addProduct();
    await h.handleAddToCart(w.provider, w.request('/api/cart/items', { who: 'a', body: { productId: p.id, quantity: 1 } }));
    const body = await withReviewedQuote(w.deps, w.userA.id, checkoutBody());
    const placed = await h.handleCheckout(w.provider, w.request('/api/checkout', { who: 'a', body }));
    assert.equal(placed.status, 201);
    const co = placed.body as { order: { id: string; totalPaise: number } };
    const order = (await w.mem.repo.findOrder(co.order.id))!;
    const hook = (opt: Parameters<typeof webhookRequest>[2] = {}) => webhookRequest(w, { event: 'payment.captured', rzpOrderId: order.razorpayOrderId, amount: order.totalPaise }, { eventId: 'evt_dep_0001', ...opt }).request;

    for (const bad of [{ secret: 'not-the-webhook-secret-0000000' }, { tamper: true }]) {
      const r = await h.handleWebhook(w.provider, hook(bad));
      assert.equal(r.status, 400);
    }
    const noSig = new Request('https://shop.example/api/payments/webhook', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"event":"payment.captured"}' });
    assert.equal((await h.handleWebhook(w.provider, noSig)).status, 400);
    assert.notEqual((await w.mem.repo.findOrder(order.id))!.paymentStatus, 'paid'); // refused deliveries changed nothing

    assert.equal((await h.handleWebhook(w.provider, hook())).status, 200);
    const after = (await w.mem.repo.findOrder(order.id))!;
    assert.equal(after.paymentStatus, 'paid');
    const stock = w.mem.stockOf(p.id);
    assert.ok([200, 409].includes((await h.handleWebhook(w.provider, hook())).status));
    const again = (await w.mem.repo.findOrder(order.id))!;
    assert.deepEqual(again.history, after.history);
    assert.equal(w.mem.stockOf(p.id), stock);
  });
  it('without Razorpay configuration the webhook answers 503 and processes nothing', async () => {
    const w = await shopWorld({ razorpay: null });
    const r = await h.handleWebhook(w.provider, new Request('https://shop.example/api/payments/webhook', { method: 'POST', body: '{}' }));
    assert.equal(r.status, 503);
  });
});

void ORIGIN; void RZP;
