import assert from 'node:assert/strict';
import { it } from 'node:test';
import { manageGifts, submitGift, type GiftStore, type GiftEnquiry } from '../../src/lib/shop/enquiries';
import { adminWorld } from './helpers/admin-fixtures';

const input = {
  requestId: 'ecc007d6-ee45-4181-b665-b45ded289c94', name: 'Asha', phone: '+91 98765-43210',
  email: 'ASHA@example.org', product: '', occasion: 'Birthday', notes: 'Pink and pearls please',
  deliveryDate: '2099-01-01', budget: '', consent: true,
};

async function fixture() {
  const w = await adminWorld();
  const rows = new Map<string, GiftEnquiry>();
  const store: GiftStore = {
    async save(row) { if (!rows.has(row.reference)) rows.set(row.reference, row); },
    async list(filter, skip) { return [...rows.values()].filter(r => r.status === filter).slice(skip, skip + 11); },
    async change({ reference, version, status }) {
      const row = rows.get(reference);
      if (!row || row.version !== version) return false;
      rows.set(reference, { ...row, version: version + 1, status });
      return true;
    },
  };
  const send = (body: unknown = input, origin?: string) =>
    submitGift(w.request('/api/enquiries', { who: 'anon', body, origin }), w.auth.provider, store);
  const admin = (who: 'anon' | 'owner' | 'customer', body?: unknown, csrf = true) =>
    manageGifts(w.request('/api/admin/enquiries?status=New', { who, body, csrf }), w.auth.provider, store);
  return { send, admin, rows, store };
}

it('rejects cross-origin requests, missing consent, invalid dates and extra fields', async () => {
  const t = await fixture();
  assert.equal((await t.send(input, 'https://other.example')).status, 403);
  for (const change of [{ consent: false }, { phone: '123' }, { status: 'Closed' },
    { notes: 'x'.repeat(1001) }, { deliveryDate: '2001-01-01' }, { deliveryDate: '2099-02-30' }])
    assert.equal((await t.send({ ...input, ...change })).status, 400);
  assert.equal(t.rows.size, 0);
});

it('saves once on retry, normalises contacts and only returns a reference', async () => {
  const t = await fixture();
  const first = await t.send();
  assert.equal(first.status, 201);
  const data = await first.json();
  assert.deepEqual(Object.keys(data), ['reference']);
  assert.deepEqual(await (await t.send()).json(), data);
  assert.equal(t.rows.size, 1);
  assert.equal(t.rows.get(data.reference)?.phone, '9876543210');
  assert.equal(t.rows.get(data.reference)?.email, 'asha@example.org');
  for (let i = 0; i < 3; i++) await t.send();
  assert.equal((await t.send()).status, 429);
});

it('restricts the inbox and protects status updates against stale writes', async () => {
  const t = await fixture();
  const { reference } = await (await t.send()).json();
  assert.equal((await t.admin('anon')).status, 401);
  assert.equal((await t.admin('customer')).status, 403);
  const update = { reference, status: 'Contacted', version: 0 };
  assert.equal((await t.admin('customer', update)).status, 403);
  assert.equal((await t.admin('owner', update, false)).status, 403);
  const inbox = await t.admin('owner');
  assert.equal((await inbox.json()).items.length, 1);
  assert.equal((await t.admin('owner', update)).status, 200);
  assert.equal((await t.admin('owner', update)).status, 409);
  await t.send();
  assert.equal(t.rows.get(reference)?.status, 'Contacted');
  assert.equal((await t.admin('owner', { ...update, status: 'Closed', version: 1 })).status, 200);
});

it('reports storage failures without exposing internal details', async () => {
  const t = await fixture();
  t.store.save = async () => { throw Error('private database detail'); };
  const r = await t.send();
  assert.equal(r.status, 503);
  assert.doesNotMatch(await r.text(), /private database detail/);
});
