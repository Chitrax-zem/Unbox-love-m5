import assert from 'node:assert/strict';
import { makeOtpDeps as makeDeps } from '../helpers/otp-fixtures';
import { registerAndVerify } from '../helpers/otp-http';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, it } from 'node:test';
import { handleAccessCheck, handleLogin, handleMe, handleRegister } from '../../src/lib/auth/handlers';
import { provisionOwner } from '../../src/lib/auth/provision';
import { requireOwner, requireUser } from '../../src/lib/auth/authz';
import { cookieFrom, fastHasher, PASSWORD, quietly, req, validRegistration } from './helpers/auth-fixtures';

const SETUP = 'fixture-setup-secret-0123456789-abcdefghijklmnop';
const OWNER_PW = 'Owner-Passphrase-Fixture-77';

async function world() {
  const t = makeDeps();
  const customer = await registerAndVerify(t);
  const owner = await provisionOwner(t.deps, { expectedSecret: SETUP, providedSecret: SETUP, name: 'Owner Fixture', email: 'owner@example.com', password: OWNER_PW });
  assert.equal(owner.ok, true);
  const ownerLogin = await handleLogin(t.provider, req('/api/auth/login', { body: { email: 'owner@example.com', password: OWNER_PW } }));
  assert.equal(ownerLogin.status, 200);
  return { ...t, customerCookie: cookieFrom(customer.headers), ownerCookie: cookieFrom(ownerLogin.headers), ownerId: owner.ok ? owner.user.id : '' };
}
const check = (t: Awaited<ReturnType<typeof world>>, level: 'user' | 'owner', cookie?: string, extra: Record<string, string> = {}, path = '/api/x') =>
  handleAccessCheck(t.provider, req(path, { cookie, headers: extra }), level).then((r) => r.status);

describe('authorization — roles are decided by the server', () => {
  it('anonymous => 401 on user and owner endpoints', async () => {
    const t = await world();
    assert.equal(await check(t, 'user'), 401);
    assert.equal(await check(t, 'owner'), 401);
    assert.equal((await handleMe(t.provider, req('/api/auth/me'))).status, 401);
  });
  it('customer => 200 on user endpoints, 403 on owner endpoints', async () => {
    const t = await world();
    assert.equal(await check(t, 'user', t.customerCookie), 200);
    assert.equal(await check(t, 'owner', t.customerCookie), 403);
  });
  it('owner => authorized everywhere', async () => {
    const t = await world();
    assert.equal(await check(t, 'owner', t.ownerCookie), 200);
    assert.equal(await check(t, 'user', t.ownerCookie), 200);
  });
  it('client-supplied role claims have no effect: headers, query, cookies, forged tokens', async () => {
    const t = await world();
    const sneaky = { 'x-role': 'owner', 'x-user-role': 'owner', 'x-admin': 'true', authorization: 'Bearer owner' };
    assert.equal(await check(t, 'owner', t.customerCookie, sneaky, '/api/x?role=owner&admin=true'), 403);
    assert.equal(await check(t, 'owner', t.customerCookie + '; role=owner; admin=1'), 403);
    const jwtish = 'eyJhbGciOiJub25lIn0.eyJyb2xlIjoib3duZXIifQ.';
    for (const forged of [`__Host-ul_session=${jwtish}`, '__Host-ul_session=' + 'A'.repeat(43), 'role=owner', '__Host-ul_session=owner']) {
      assert.equal(await check(t, 'owner', forged), 401, forged);
      assert.equal(await check(t, 'user', forged), 401, forged);
    }
    assert.equal(await check(t, 'owner', undefined, sneaky), 401);
  });
  it('the role comes from the database account at request time: a downgrade takes effect immediately, an unknown role is denied', async () => {
    const t = await world();
    const owner = t.store.users.get(t.ownerId)!;
    owner.role = 'customer';
    owner.emailVerified = true; // isolate the role downgrade from the email gate
    assert.equal(await check(t, 'owner', t.ownerCookie), 403);
    (owner as { role: string }).role = 'superadmin';
    assert.equal(await check(t, 'user', t.ownerCookie), 401);
    assert.equal(await check(t, 'owner', t.ownerCookie), 401);
  });
  it('a customer cannot choose another user\'s identity: /me ignores ids supplied in the URL, headers or cookies', async () => {
    const t = await world();
    const r = await handleMe(t.provider, req(`/api/auth/me?userId=${t.ownerId}&id=${t.ownerId}`, { cookie: t.customerCookie + `; userId=${t.ownerId}`, headers: { 'x-user-id': t.ownerId } }));
    assert.equal(r.status, 200);
    const user = (r.body as { user: { id: string; email: string; role: string } }).user;
    assert.equal(user.email, 'asha@example.com');
    assert.notEqual(user.id, t.ownerId);
    assert.equal(user.role, 'customer');
  });
  it('helpers deny when the session\'s user no longer exists', async () => {
    const t = await world();
    t.store.users.clear();
    assert.equal((await requireUser(t.deps, req('/x', { cookie: t.customerCookie }))).ok, false);
    assert.equal((await requireOwner(t.deps, req('/x', { cookie: t.ownerCookie }))).ok, false);
  });
  it('infrastructure failures never grant access: they surface as generic 5xx with no detail', async () => {
    const t = makeDeps();
    const failing = { ...t.deps, repo: { ...t.deps.repo, findSessionByTokenHash: async () => { throw new Error('mongodb://u:S3cret@host'); } } };
    const { result } = await quietly(() => handleAccessCheck(async () => failing, req('/x', { cookie: '__Host-ul_session=' + 'A'.repeat(43) }), 'owner'));
    assert.equal(result.status, 500);
    assert.equal(JSON.stringify(result.body).includes('S3cret'), false);
    const { result: down } = await quietly(() => handleAccessCheck(async () => { throw new Error('db down'); }, req('/x'), 'user'));
    assert.equal(down.status, 503);
  });
});

describe('owner provisioning', () => {
  const input = (over: Record<string, string | undefined> = {}) => ({ expectedSecret: SETUP, providedSecret: SETUP, name: 'Owner Fixture', email: 'owner@example.com', password: OWNER_PW, ...over }) as Parameters<typeof provisionOwner>[1];

  it('first authorized setup creates exactly one owner with a hashed password who can log in', async () => {
    const t = makeDeps();
    const r = await provisionOwner(t.deps, input());
    assert.equal(r.ok && r.user.role, 'owner');
    assert.deepEqual(r.ok && Object.keys(r.user).sort(), ['contactVerificationRequired', 'email', 'emailVerified', 'id', 'name', 'role']);
    const stored = [...t.store.users.values()][0];
    assert.match(stored.passwordHash, /^\$scrypt\$/);
    assert.equal(stored.passwordHash.includes(OWNER_PW), false);
    assert.equal((await handleLogin(t.provider, req('/api/auth/login', { body: { email: 'owner@example.com', password: OWNER_PW } }))).status, 200);
  });
  it('a second owner cannot be created, whoever asks and whatever email is used', async () => {
    const t = makeDeps();
    assert.equal((await provisionOwner(t.deps, input())).ok, true);
    for (const email of ['owner@example.com', 'second@example.com']) {
      const r = await provisionOwner(t.deps, input({ email }));
      assert.deepEqual(r, { ok: false, code: 'owner_exists' }, email);
    }
    assert.equal(await t.deps.repo.countOwners(), 1);
  });
  it('fails safely without valid setup authorization and reveals nothing', async () => {
    const t = makeDeps();
    assert.deepEqual(await provisionOwner(t.deps, input({ expectedSecret: undefined })), { ok: false, code: 'setup_not_configured' });
    assert.deepEqual(await provisionOwner(t.deps, input({ expectedSecret: 'too-short' })), { ok: false, code: 'setup_not_configured' });
    assert.deepEqual(await provisionOwner(t.deps, input({ expectedSecret: '<generate-a-48-byte-random-setup-secret>' })), { ok: false, code: 'setup_not_configured' });
    for (const providedSecret of ['', 'wrong', SETUP + 'x', SETUP.slice(1), SETUP.toUpperCase()]) {
      const r = await provisionOwner(t.deps, input({ providedSecret }));
      assert.deepEqual(r, { ok: false, code: 'unauthorized' }, providedSecret);
      assert.equal(JSON.stringify(r).includes(SETUP), false);
    }
    assert.equal(t.store.users.size, 0);
  });
  it('validates the owner input (14+ char password, valid email) before touching the database', async () => {
    const t = makeDeps();
    for (const over of [{ password: 'Short-Pass-1' }, { password: 'password123456' }, { email: 'nope' }, { name: '' }]) {
      const r = await provisionOwner(t.deps, input(over));
      assert.equal(r.ok === false && r.code, 'invalid_input', JSON.stringify(over));
      assert.equal(JSON.stringify(r).includes(OWNER_PW), false);
    }
    assert.equal(t.store.users.size, 0);
  });
  it('never promotes an existing customer: a registered email is refused and stays a customer', async () => {
    const t = makeDeps();
    await handleRegister(t.provider, req('/api/auth/register', { body: validRegistration({ email: 'owner@example.com' }) }));
    const r = await provisionOwner(t.deps, input());
    assert.deepEqual(r, { ok: false, code: 'email_taken' });
    assert.equal([...t.store.users.values()][0].role, 'customer');
    assert.equal(await t.deps.repo.countOwners(), 0);
  });
  it('concurrent attempts create exactly one owner (in-memory repo models the unique index; the real index is covered by the opt-in integration test)', async () => {
    const t = makeDeps();
    const results = await Promise.all(Array.from({ length: 8 }, (_, i) => provisionOwner(t.deps, input({ email: `owner${i}@example.com` }))));
    assert.equal(results.filter((r) => r.ok).length, 1);
    assert.ok(results.filter((r) => !r.ok).every((r) => !r.ok && r.code === 'owner_exists'));
    assert.equal(await t.deps.repo.countOwners(), 1);
  });
});

describe('structure: there is no public path to the owner role', () => {
  const files = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p) : [p];
  });
  // NOTE: computed inside each test, never at describe time (a throw there is silently reported as a pass by node:test).
  const routes = () => files(join(process.cwd(), 'src', 'app')).filter((f) => /route\.tsx?$/.test(f));

  it('no route file imports the provisioning module, createOwner, or the owner setup secret', () => {
    assert.ok(routes().length >= 8, 'expected to find the route files');
    for (const f of routes()) {
      const src = readFileSync(f, 'utf8');
      assert.equal(/provision|createOwner|OWNER_SETUP_SECRET/.test(src), false, f);
    }
  });
  it('the web app code never reads OWNER_SETUP_SECRET', () => {
    for (const f of [...files(join(process.cwd(), 'src', 'lib')), ...files(join(process.cwd(), 'src', 'server')), ...routes()]) {
      const src = readFileSync(f, 'utf8');
      if (f.endsWith('lib/auth/provision.ts')) continue; // receives the value as a parameter from the script only
      assert.equal(src.includes('OWNER_SETUP_SECRET'), false, f);
    }
  });
  it('only the provisioning script (and its tests) can reach createOwner', () => {
    const users = [...files(join(process.cwd(), 'src')), ...files(join(process.cwd(), 'scripts'))].filter((f) => readFileSync(f, 'utf8').includes('createOwner'));
    const allowed = ['lib/auth/types.ts', 'lib/auth/provision.ts', 'server/auth/mongo-repo.ts'];
    for (const f of users) assert.ok(allowed.some((a) => f.replace(/\\/g, '/').endsWith(a)), 'unexpected createOwner use: ' + f);
  });
});
describe('structure: web-reachable code has no path to the setup secret (platform independent)', () => {
  const walk = (dir: string): string[] => readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
  it('no file under src/ (including provision.ts) mentions OWNER_SETUP_SECRET and none reads process.env there', () => {
    for (const f of walk(join(process.cwd(), 'src', 'lib', 'auth')).filter((x) => /provision\.ts$/.test(x))) {
      const src = readFileSync(f, 'utf8');
      assert.equal(src.includes('OWNER_SETUP_SECRET'), false, f);
      assert.equal(/process\.env/.test(src), false, f + ' must not read the environment');
    }
    for (const f of walk(join(process.cwd(), 'src'))) {
      assert.equal(readFileSync(f, 'utf8').includes('OWNER_SETUP_SECRET'), false, f);
    }
  });
});
void PASSWORD; void fastHasher;
