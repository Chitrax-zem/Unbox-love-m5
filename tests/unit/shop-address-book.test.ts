import { it } from 'node:test';
import assert from 'node:assert/strict';
import { handleAddresses, type AddressBook, type Recipient } from '../../src/lib/shop/address-book';
import { handleMe } from '../../src/lib/auth/handlers';
import { makeOtpDeps } from '../helpers/otp-fixtures';
import { registerAndVerify } from '../helpers/otp-http';
import { cookieFrom, req } from '../helpers/auth-fixtures';

const path = '/api/account/addresses';
const entry = { name: 'Asha Test', phone: '+91 98765-43210',
  address: { line1: '4 Garden Road', city: 'Lucknow', state: 'Uttar Pradesh', pincode: '226001' } };
const save = { action: 'save', entry };

async function setup() {
  const t = makeOtpDeps();
  const cookie = cookieFrom((await registerAndVerify(t)).headers);
  const me = await handleMe(t.provider, req('/api/auth/me', { cookie }));
  const { user, csrfToken } = me.body as { user: { id: string }; csrfToken: string };
  const headers = { 'X-CSRF-Token': csrfToken };
  const data = new Map<string, Recipient[]>();
  const book: AddressBook = {
    async list(id) { return data.get(id) ?? []; },
    async save(id, value) { data.set(id, [value]); return true; },
    async remove(id) { data.delete(id); },
  };
  const call = (request: Request) => handleAddresses(t.provider, book, request);
  const write = (body: unknown) => call(req(path, { cookie, headers, body }));
  return { cookie, headers, data, user, book, call, write };
}

it('requires a signed-in session and checks origin and CSRF for writes', async () => {
  const { cookie, headers, data, call } = await setup();
  assert.equal((await call(req(path))).status, 401);
  assert.equal((await call(req(path, { cookie, body: save }))).status, 403);
  assert.equal((await call(req(path, { cookie, headers, origin: 'https://other.invalid', body: save }))).status, 403);
  assert.equal(data.size, 0);
});

it('uses the session account, normalizes the recipient and never caches the list', async () => {
  const { user, cookie, data, call, write } = await setup();
  data.set('different', []);
  assert.equal((await write({ ...save, userId: 'different' })).status, 400);
  assert.equal((await write(save)).status, 200);
  const stored = { ...entry, phone: '9876543210', address: { ...entry.address, line2: '' } };
  assert.deepEqual(data.get(user.id), [stored]);
  const result = await call(req(path + '?userId=different', { cookie }));
  assert.match(result.headers['Cache-Control'], /no-store/);
  assert.deepEqual(result.body, { customerId: user.id, entries: [stored] });
  assert.equal((await write({ action: 'remove', entry: stored })).status, 200);
  assert.deepEqual([...data.keys()], ['different']);
});

it('rejects invalid contact and postal data before calling the repository', async () => {
  const { data, write } = await setup();
  for (const bad of [{ phone: '1234567890' }, { name: '123' }, ...[
    { city: '123' }, { line1: '12345' }, { state: 'Unknown' }, { pincode: '012345' },
  ].map(patch => ({ address: { ...entry.address, ...patch } }))]) {
    assert.equal((await write({ ...save, entry: { ...entry, ...bad } })).status, 400);
  }
  assert.equal(data.size, 0);
});

it('reports capacity and sanitizes database failures', async () => {
  const { book, write, cookie, call } = await setup();
  book.save = async () => false;
  assert.equal((await write(save)).status, 409);
  book.list = async () => { throw new Error('private-value'); };
  const result = await call(req(path, { cookie }));
  assert.equal(result.status, 503);
  assert.doesNotMatch(JSON.stringify(result.body), /private-value/);
});
