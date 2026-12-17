/** Storefront JS + the real auth handlers with an isolated mailbox. No server, browser or network. */
const assert = require('node:assert/strict');
const { it } = require('node:test');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const vm = require('node:vm');
const { makeOtpDeps } = require('../helpers/otp-fixtures.ts');
const { validRegistration, ORIGIN } = require('../helpers/auth-fixtures.ts');
const h = require('../../src/lib/auth/handlers.ts');

function setup() {
  const t = makeOtpDeps();
  let cookie = '', events = 0;
  const requests = [];
  const handlers = {
    '/api/auth/register': h.handleRegister, '/api/auth/login': h.handleLogin,
    '/api/auth/verification/confirm': h.handleConfirmEmailVerification,
    '/api/auth/verification/resend': h.handleResendEmailVerification,
    '/api/auth/me': h.handleMe,
  };
  const win = { scrollTo() {} };
  const ctx = vm.createContext({
    window: win, location: { hash: '#/register' }, document: {}, AbortController,
    FormData: class { constructor(form) { return Object.entries(form.fields); } },
    Date: class extends Date { static now() { return t.clock.ms; } },
    setTimeout: () => 1, clearTimeout() {},
    async fetch(path, options) {
      requests.push(path);
      const headers = { ...options.headers, origin: ORIGIN };
      if (cookie) headers.cookie = cookie;
      const req = new Request(ORIGIN + path, { method: options.method, headers, body: options.body });
      const r = await handlers[path](t.provider, req);
      if (r.headers['Set-Cookie']) cookie = r.headers['Set-Cookie'].split(';')[0];
      return Response.json(r.body, { status: r.status, headers: r.headers });
    },
  });
  for (const name of ['config', 'taxonomy', 'ui', 'api', 'store', 'forms', 'views-store', 'views-forms']) {
    vm.runInContext(readFileSync(join(__dirname, '../../preview/js', name + '.js'), 'utf8'), ctx, { filename: name });
  }
  const ul = win.UL;
  ul.toast = () => {};
  ul.showErrors = (_, errors) => !Object.keys(errors).length;
  ul.on('auth', () => { events++; });
  const input = { value: '', addEventListener() {}, focus() {}, setAttribute() {}, removeAttribute() {} };
  const error = {}, resend = {}, back = {}, status = {};
  const button = { dataset: {}, textContent: 'Submit' };
  const selectors = { '[data-form-error]': error, '[type=submit]': button,
    '[data-action=otp-resend]': resend, '[data-action=otp-back]': back, '[data-otp-status]': status };
  const form = { isConnected: true, querySelector: key => selectors[key], elements: { namedItem: () => input } };
  const wrap = { innerHTML: '', querySelector: () => form };
  async function start(source, next) {
    const fields = validRegistration();
    await ul.forms[source]({ ...form, fields: { ...fields, confirm: fields.password },
      closest: () => wrap, reset() {}, dataset: { form: source, next } });
  }
  async function verify(code) { input.value = code; await ul.forms.verifyOtp(form); }
  return { t, ul, wrap, start, verify, resend, error, requests, location: ctx.location,
    send: () => ul.forms.resendOtp(form), events: () => events, signed: () => !!cookie };
}

it('202 renders the OTP form without loading a session or exposing the challenge', async () => {
  const x = setup();
  await x.start('register', 'checkout');
  assert.ok(x.wrap.innerHTML.includes('Enter your 6-digit code'));
  assert.ok(x.wrap.innerHTML.includes('autocomplete="one-time-code"'));
  assert.ok(!/[a-f0-9]{96}/.test(x.wrap.innerHTML));
  assert.ok(x.resend.disabled && !x.signed() && !x.events() && !x.ul.auth.user());
  await x.verify('012');
  assert.ok(x.error.textContent);
  assert.deepEqual(x.requests, ['/api/auth/register']);
});

it('resend honors 30 seconds, prevents duplicate requests and preserves checkout', async () => {
  const x = setup();
  await x.start('register', 'checkout');
  const old = x.t.latestCode();
  x.t.advance(29999);
  await x.send();
  assert.equal(x.t.messages.length, 1);
  x.t.advance(1);
  await Promise.all([x.send(), x.send()]);
  assert.equal(x.t.messages.length, 2);
  await x.verify(old);
  assert.ok(x.error.textContent && !x.signed() && !x.events());
  const code = x.t.latestCode();
  await Promise.all([x.verify(code), x.verify(code)]);
  assert.equal(x.t.store.sessions.size, 1);
  assert.ok(x.signed() && x.ul.auth.user()?.emailVerified && x.ul.net.hasCsrf());
  assert.equal(x.events(), 1);
  assert.equal(x.location.hash, '#/checkout');
});

it('unverified login enters the same OTP flow and returns to favourites', async () => {
  const x = setup();
  await x.start('register', '');
  x.t.advance(30000);
  await x.start('login', 'favourites');
  assert.equal(x.t.messages.length, 2);
  assert.ok(!x.signed() && !x.events());
  await x.verify(x.t.latestCode());
  assert.equal(x.location.hash, '#/favourites');
  assert.ok(x.signed());
});

it('verified customers skip the code step and unsafe return destinations are ignored', async () => {
  const x = setup();
  const { name, email, password } = validRegistration();
  const created = await x.t.deps.repo.createCustomer({ name, email, passwordHash: await x.t.deps.hasher.hash(password) });
  x.t.store.users.get(created.user.id).emailVerified = true;
  await x.start('login', '//example.invalid');
  assert.equal(x.t.messages.length, 0);
  assert.ok(x.signed() && x.ul.net.hasCsrf());
  assert.equal(x.location.hash, '#/account');
});
