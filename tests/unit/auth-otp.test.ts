import assert from 'node:assert/strict';
import { it } from 'node:test';
import { randomBytes } from 'node:crypto';
import { checkEmailOtp, emailOtpText, issueEmailOtp } from '../../src/lib/auth/verification/otp';

const key = randomBytes(32).toString('hex');
const who = { userId: 'fixture-1', email: 'test@example.invalid' };
const start = new Date('2026-01-01T00:00:00Z');
const at = (ms: number) => new Date(start.getTime() + ms);
const fresh = () => issueEmailOtp(key, who, start, null)!;

it('generates six decimal digits and keeps the plaintext out of the record', () => {
  const { code, record } = fresh();
  assert.ok(/^[0-9]{6}$/.test(code));
  assert.ok(/^[a-f0-9]{64}$/.test(record.codeHash));
  assert.deepEqual(Object.keys(record).sort(), ['codeHash', 'expiresAt', 'failedAttempts', 'issueId', 'sentAt']);
  assert.equal(record.failedAttempts, 0);
  assert.equal(checkEmailOtp(key, who, record, code, start), 'match');
});

it('uses the requested message and preserves leading zeros', () => {
  assert.equal(emailOtpText('000123'), 'Your Unbox Love verification code is 000123. It expires in 10 minutes.');
  assert.throws(() => emailOtpText('123'));
});

it('rejects wrong guesses, malformed input and missing state', () => {
  const { code, record } = fresh();
  const other = code === '000000' ? '000001' : '000000';
  for (const value of [other, Number(code), null, {}, '', '12345', '1234567', ' 123456', '123456\n']) {
    assert.equal(checkEmailOtp(key, who, record, value, start), 'wrong');
  }
  assert.equal(checkEmailOtp(key, who, null, code, start), 'blocked');
  assert.equal(checkEmailOtp(key, who, { ...record, codeHash: 'bad' }, code, start), 'wrong');
});

it('binds the digest to the secret, user, email and issuance', () => {
  const { code, record } = fresh();
  assert.throws(() => issueEmailOtp('', who, start, null));
  assert.equal(checkEmailOtp(key + 'x', who, record, code, start), 'wrong');
  assert.equal(checkEmailOtp(key, { ...who, userId: 'other' }, record, code, start), 'wrong');
  assert.equal(checkEmailOtp(key, { ...who, email: 'other@example.invalid' }, record, code, start), 'wrong');
  assert.equal(checkEmailOtp(key, who, { ...record, issueId: 'other' }, code, start), 'wrong');
});

it('expires exactly at ten minutes', () => {
  const { code, record } = fresh();
  assert.equal(checkEmailOtp(key, who, record, code, at(599_999)), 'match');
  assert.equal(checkEmailOtp(key, who, record, code, at(600_000)), 'blocked');
});

it('allows the fifth try but blocks even the right code after five failures', () => {
  const { code, record } = fresh();
  assert.equal(checkEmailOtp(key, who, { ...record, failedAttempts: 4 }, code, start), 'match');
  assert.equal(checkEmailOtp(key, who, { ...record, failedAttempts: 5 }, code, start), 'blocked');
});

it('enforces the resend boundary and rejects the previous code against the replacement', () => {
  const first = fresh();
  assert.ok(issueEmailOtp(key, who, at(29_999), first.record) === null);
  const next = issueEmailOtp(key, who, at(30_000), first.record)!;
  assert.ok(next && next.record.issueId !== first.record.issueId);
  assert.equal(checkEmailOtp(key, who, next.record, first.code, at(30_000)), 'wrong');
  assert.equal(checkEmailOtp(key, who, next.record, next.code, at(30_000)), 'match');
});
