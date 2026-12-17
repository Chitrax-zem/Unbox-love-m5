import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { it } from 'node:test';
import { issueEmailOtp, type EmailOtpRecord } from '../../src/lib/auth/verification/otp';
import { createMongoOtpStore, type OtpDocuments } from '../../src/server/auth/otp-operations';

const key = randomBytes(32).toString('hex');
const who = { userId: '1'.repeat(24), email: 'fixture@example.invalid' };
const at = (ms: number) => new Date(Date.UTC(2026, 0, 1) + ms);
const generate = (ms: number, old: EmailOtpRecord | null = null) => issueEmailOtp(key, who, at(ms), old)!;

// Model just the predicates used by this repository. Reads return snapshots. A write
// checks and changes the current document without yielding, like a single updateOne.
function fixture() {
  const state: {
    otp: EmailOtpRecord | null; verified: boolean; role: string; email: string;
    hasLink: boolean; dbTime: Date; writes: number;
  } = { otp: null, verified: false, role: 'customer', email: who.email, hasLink: true, dbTime: at(0), writes: 0 };

  function eligible(f: Parameters<OtpDocuments['read']>[0]) {
    return f._id === who.userId && f.email === state.email && f.role === state.role &&
      state.verified !== f.emailVerified.$ne;
  }

  const store = createMongoOtpStore({
    async read(f) {
      return eligible(f) && state.otp ? { ...state.otp } : null;
    },
    async update(f, u) {
      const old = state.otp;
      if (!eligible(f) || f['emailOtp.issueId'] !== (old?.issueId ?? null)) return false;
      const sent = f['emailOtp.sentAt'], expiry = f['emailOtp.expiresAt'], limit = f['emailOtp.failedAttempts'];
      if (sent && (!old || old.sentAt > sent.$lte)) return false;
      if (expiry && (!old || old.expiresAt <= expiry.$gt)) return false;
      if (limit && (!old || old.failedAttempts < limit.$gte || old.failedAttempts >= limit.$lt)) return false;
      if (f.$expr) {
        assert.deepEqual(f.$expr, { $gt: ['$emailOtp.expiresAt', '$$NOW'] });
        if (!old || old.expiresAt <= state.dbTime) return false;
      }
      if ('$unset' in u) {
        assert.equal(u.$unset.emailVerificationTokenHash, 1);
        state.hasLink = false;
        if ('emailOtp' in u.$unset) state.otp = null;
      }
      if ('$inc' in u) {
        state.otp = { ...old!, failedAttempts: old!.failedAttempts + u.$inc['emailOtp.failedAttempts'] };
      } else if ('emailOtp' in u.$set) {
        state.otp = u.$set.emailOtp;
      } else if ('emailVerified' in u.$set) {
        state.verified = u.$set.emailVerified;
      } else {
        state.otp = { ...old!, failedAttempts: u.$set['emailOtp.failedAttempts'] };
      }
      state.writes++;
      return true;
    },
  });

  const first = generate(0);
  const start = () => store.replace(who, null, first.record);
  const check = (candidate: unknown, ms = 1) =>
    store.verify(who, first.record.issueId, candidate, key, () => at(ms));
  return { store, state, first, start, check };
}

it('stores only approved fields, clears the legacy link and admits one initial issue', async () => {
  const { store, state, first, start } = fixture();
  const extra = { ...first.record, code: first.code };
  const results = await Promise.all([store.replace(who, null, extra), start()]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(state.hasLink, false);
  assert.ok(state.otp && !('code' in state.otp));
  assert.ok((await store.read(who))?.issueId === first.record.issueId);
});

it('allows only one simultaneous consume, clears state and blocks replay', async () => {
  const { start, check, state, first } = fixture();
  await start();
  const results = await Promise.all(Array.from({ length: 12 }, () => check(first.code)));
  assert.equal(results.filter(Boolean).length, 1);
  assert.ok(state.verified && state.otp === null);
  assert.equal(await check(first.code), false);
  assert.equal(await start(), false);
});

it('caps concurrent wrong guesses at five and locks out a correct guess', async () => {
  const { start, check, state, first } = fixture();
  await start();
  const wrong = first.code === '000000' ? '000001' : '000000';
  const results = await Promise.all([...Array.from({ length: 12 }, () => check(wrong)), check(first.code)]);
  assert.ok(results.every(result => !result));
  assert.equal(state.otp?.failedAttempts, 5);
  assert.equal(await check(first.code), false);
  assert.equal(state.verified, false);
});

it('still accepts a correct fifth attempt after four malformed guesses', async () => {
  const { start, check, first } = fixture();
  await start();
  for (let i = 0; i < 4; i++) assert.equal(await check(null), false);
  assert.equal(await check(first.code), true);
});

it('rechecks cooldown in storage and admits only one competing replacement', async () => {
  const { start, store, state, first } = fixture();
  await start();
  const id = first.record.issueId;
  assert.equal(await store.replace(who, id, generate(29_999).record), false);
  const replace = () => store.replace(who, id, generate(30_000, first.record).record);
  const results = await Promise.all([replace(), replace()]);
  assert.equal(results.filter(Boolean).length, 1);
  assert.equal(state.writes, 2);
});

it('ignores stale successes, mistakes and delivery failures after a resend', async () => {
  const { start, store, state, check, first } = fixture();
  await start();
  const next = generate(30_000, first.record);
  const success = check(first.code, 30_000);
  const mistake = check('bad', 30_000);
  assert.ok(await store.replace(who, first.record.issueId, next.record));
  assert.equal(await success, false);
  assert.equal(await mistake, false);
  await store.invalidate(who, first.record.issueId);
  assert.equal(state.otp?.failedAttempts, 0);
  assert.equal(await check(next.code, 30_001), false);
  assert.ok(await store.verify(who, next.record.issueId, next.code, key, () => at(30_001)));
});

it('blocks failed deliveries without opening a cooldown bypass', async () => {
  const { start, store, first, check } = fixture();
  await start();
  await store.invalidate(who, first.record.issueId);
  assert.equal(await check(first.code), false);
  assert.equal(await start(), false);
  assert.equal(await store.replace(who, first.record.issueId, generate(1).record), false);
});

it('checks expiry both before writing and at database execution time', async () => {
  const { start, state, first, check } = fixture();
  await start();
  assert.equal(await check(first.code, 600_000), false);
  state.dbTime = at(600_000);
  assert.equal(await check(first.code, 599_999), false);
  assert.equal(state.writes, 1);
});

it('does not issue for owners, verified accounts, changed addresses or invalid IDs', async () => {
  const { start, state, store, first } = fixture();
  state.role = 'owner';
  assert.equal(await start(), false);
  state.role = 'customer';
  state.verified = true;
  assert.equal(await start(), false);
  state.verified = false;
  state.email = 'changed@example.invalid';
  assert.equal(await start(), false);
  assert.equal(await store.replace({ ...who, userId: 'bad' }, null, first.record), false);
  assert.equal(state.writes, 0);
});
