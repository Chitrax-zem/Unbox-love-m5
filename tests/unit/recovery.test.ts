import assert from 'node:assert/strict';
import { it } from 'node:test';
import { recover, type RecoveryStore } from '../../src/lib/auth/recovery';
import { makeOtpDeps } from '../helpers/otp-fixtures';
import { req, PASSWORD } from '../helpers/auth-fixtures';

const email = 'buyer@example.org';
function fixture() {
  const t = makeOtpDeps();
  let saved = '', until = 0, stored = '';
  const valid = (who: string, hash: string, now: Date) => who === email && hash === saved && +now < until;
  const store: RecoveryStore = {
    async issue(who, hash, expires) {
      if (who !== email) return false;
      saved = hash;
      until = +expires;
      return true;
    },
    async match(...args) { return valid(...args) ? { name: 'Buyer' } : null; },
    async consume(who, hash, now, password) {
      if (!valid(who, hash, now)) return false;
      saved = '';
      stored = password;
      return true;
    },
  };
  const send = async (body: unknown, origin?: string) => {
    const jobs: Promise<void>[] = [];
    const response = await recover(req('/api/auth/recovery', { body, origin }), t.deps, store, f => jobs.push(f()));
    await Promise.all(jobs);
    return response;
  };
  const code = () => t.messages.at(-1)!.text.split('\n')[2];
  return { ...t, send, code, stored: () => stored };
}

it('keeps ineligible accounts private and enforces origin, strict input and limits', async () => {
  const t = fixture();
  assert.equal((await t.send({ email }, 'https://other.example')).status, 403);
  assert.equal((await t.send({ email, role: 'owner' })).status, 400);
  const unknown = await t.send({ email: 'unknown@example.org' });
  assert.equal(t.messages.length, 0);
  const known = await t.send({ email });
  assert.equal(known.status, 202);
  assert.equal(unknown.status, known.status);
  assert.equal(await unknown.text(), await known.text());
  assert.equal(known.headers.get('cache-control'), 'no-store');
  await t.send({ email });
  await t.send({ email });
  assert.equal((await t.send({ email })).status, 429);
});

it('replaces older codes, rejects weak passwords and accepts only one concurrent reset', async () => {
  const t = fixture();
  await t.send({ email });
  const body = { email, code: t.code(), password: PASSWORD };
  await t.send({ email });
  assert.equal((await t.send(body)).status, 400);
  body.code = t.code();
  assert.equal((await t.send({ ...body, password: '1234567890' })).status, 400);
  const results = await Promise.all([t.send(body), t.send(body)]);
  assert.deepEqual(results.map(r => r.status).sort(), [200, 400]);
  assert.ok(await t.deps.hasher.verify(PASSWORD, t.stored()));
  assert.equal((await t.send(body)).status, 400);
});

it('rejects expired codes and does not claim recovery without a mail provider', async () => {
  const t = fixture();
  await t.send({ email });
  t.advance(600_000);
  assert.equal((await t.send({ email, code: t.code(), password: PASSWORD })).status, 400);
  t.deps.otp.email = null;
  assert.equal((await t.send({ email })).status, 503);
});
