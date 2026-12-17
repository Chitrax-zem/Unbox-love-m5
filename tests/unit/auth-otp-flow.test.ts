import assert from 'node:assert/strict';
import { it } from 'node:test';
import { authenticateToken, beginOtpLogin, beginOtpRegistration, completeOtpLogin } from '../../src/lib/auth/service';
import { resendOtp } from '../../src/lib/auth/verification/challenge';
import { PASSWORD, validRegistration } from '../helpers/auth-fixtures';
import { makeOtpDeps } from '../helpers/otp-fixtures';

const input = validRegistration();
const { email } = input;
async function start() {
  const t = makeOtpDeps();
  const result = await beginOtpRegistration(t.deps, input);
  assert.ok(result.kind === 'otp_required');
  return { ...t, pending: result };
}

it('registration sends a code but returns no user, token or session', async () => {
  const t = await start();
  assert.deepEqual(Object.keys(t.pending).sort(), ['challenge', 'kind', 'resendAfterSec']);
  assert.equal(t.pending.resendAfterSec, 30);
  assert.equal(t.messages.length, 1);
  assert.ok(t.messages[0].to === email && t.latestCode().length === 6);
  assert.equal([...t.store.users.values()][0].emailVerified, false);
  assert.equal(t.store.sessions.size, 0);
});

it('a verified code creates one usable session even with simultaneous submissions', async () => {
  const t = await start();
  const submit = () => completeOtpLogin(t.deps, email, t.pending.challenge, t.latestCode());
  const results = await Promise.all([submit(), submit(), submit()]);
  const winner = results.find(r => r.kind === 'signed_in');
  assert.ok(winner && winner.kind === 'signed_in' && winner.user.emailVerified);
  assert.ok(!('passwordHash' in winner.user));
  assert.ok((await authenticateToken(t.deps, winner.token))?.user.emailVerified);
  assert.equal((await submit()).kind, 'invalid_or_expired');
  assert.equal(t.store.sessions.size, 1);
});

it('duplicate registration cannot verify or rotate the actual customer code', async () => {
  const t = await start();
  const duplicate = await beginOtpRegistration(t.deps, { ...input, password: 'Different-Fake-Password-7' });
  assert.ok(duplicate.kind === 'otp_required');
  assert.deepEqual(Object.keys(duplicate).sort(), Object.keys(t.pending).sort());
  assert.ok(duplicate.challenge.length === t.pending.challenge.length);
  t.advance(30_000);
  await resendOtp(t.deps, email, duplicate.challenge);
  assert.equal(t.messages.length, 1);
  assert.equal((await completeOtpLogin(t.deps, email, duplicate.challenge, t.latestCode())).kind, 'invalid_or_expired');
  assert.equal(t.store.sessions.size, 0);
  assert.equal((await completeOtpLogin(t.deps, email, t.pending.challenge, t.latestCode())).kind, 'signed_in');
});

it('unknown email and wrong password have the same outcome without OTP or session', async () => {
  const t = await start();
  t.advance(30_000);
  const wrong = await beginOtpLogin(t.deps, { email, password: 'wrong' });
  const unknown = await beginOtpLogin(t.deps, { email: 'absent@example.invalid', password: PASSWORD });
  assert.equal(wrong.kind, 'invalid_credentials');
  assert.equal(unknown.kind, wrong.kind);
  assert.equal(t.messages.length, 1);
  assert.equal(t.store.sessions.size, 0);
});

it('unverified login honors cooldown then replaces the issue and requires the new proof', async () => {
  const t = await start();
  const oldCode = t.latestCode();
  assert.equal((await beginOtpLogin(t.deps, input)).kind, 'otp_required');
  assert.equal(t.messages.length, 1);
  t.advance(30_000);
  const next = await beginOtpLogin(t.deps, input);
  assert.ok(next.kind === 'otp_required');
  assert.equal(t.messages.length, 2);
  assert.equal((await completeOtpLogin(t.deps, email, t.pending.challenge, t.latestCode())).kind, 'invalid_or_expired');
  assert.equal((await completeOtpLogin(t.deps, email, next.challenge, oldCode)).kind, 'invalid_or_expired');
  assert.equal(t.store.sessions.size, 0);
  assert.equal((await completeOtpLogin(t.deps, email, next.challenge, t.latestCode())).kind, 'signed_in');
});

it('verified customers can log in with only a password even when mail is unavailable', async () => {
  const t = await start();
  await completeOtpLogin(t.deps, email, t.pending.challenge, t.latestCode());
  t.deps.otp.email = null;
  const result = await beginOtpLogin(t.deps, input);
  assert.ok(result.kind === 'signed_in' && result.user.emailVerified && !('passwordHash' in result.user));
  assert.equal(t.messages.length, 1);
  assert.equal(t.store.sessions.size, 2);
});

it('keeps the provisioned owner login separate from customer OTP', async () => {
  const t = makeOtpDeps();
  const passwordHash = await t.deps.hasher.hash(PASSWORD);
  await t.deps.repo.createOwner({ name: 'Test Owner', email, passwordHash });
  const result = await beginOtpLogin(t.deps, input);
  assert.ok(result.kind === 'signed_in' && result.user.role === 'owner');
  assert.equal(t.messages.length, 0);
});

it('missing provider prevents new registrations and unverified login sessions', async () => {
  const t = await start();
  t.deps.otp.email = null;
  assert.equal((await beginOtpRegistration(t.deps, { ...input, email: 'new@example.invalid' })).kind, 'unavailable');
  assert.equal((await beginOtpLogin(t.deps, input)).kind, 'unavailable');
  assert.equal(t.store.users.size, 1);
  assert.equal(t.store.sessions.size, 0);
});

it('recovers from delivery failure through a resend after cooldown', async () => {
  const t = makeOtpDeps();
  t.delivery.fail = true;
  const pending = await beginOtpRegistration(t.deps, input);
  assert.ok(pending.kind === 'otp_required');
  assert.equal(t.store.sessions.size, 0);
  assert.equal([...t.records.values()][0].failedAttempts, 5);
  t.delivery.fail = false;
  t.advance(30_000);
  const next = await resendOtp(t.deps, email, pending.challenge);
  assert.equal(t.messages.length, 1);
  assert.equal((await completeOtpLogin(t.deps, email, next.challenge, t.latestCode())).kind, 'signed_in');
});

it('a changed password, wrong address or altered challenge cannot authorize a code', async () => {
  const t = await start();
  const submit = (address: string, proof: string) => completeOtpLogin(t.deps, address, proof, t.latestCode());
  const proof = t.pending.challenge;
  const modified = (proof[0] === 'a' ? 'b' : 'a') + proof.slice(1);
  assert.equal((await submit(email, modified)).kind, 'invalid_or_expired');
  assert.equal((await submit('other@example.invalid', proof)).kind, 'invalid_or_expired');
  const user = [...t.store.users.values()][0];
  await t.deps.repo.updatePasswordHash(user.id, await t.deps.hasher.hash('new-fixture-password'));
  assert.equal((await submit(email, proof)).kind, 'invalid_or_expired');
  assert.equal([...t.records.values()][0].failedAttempts, 0);
  assert.equal(t.store.sessions.size, 0);
});

it('expiry blocks completion and a fresh resend requires a current challenge', async () => {
  const t = await start();
  t.advance(600_000);
  assert.equal((await completeOtpLogin(t.deps, email, t.pending.challenge, t.latestCode())).kind, 'invalid_or_expired');
  const next = await resendOtp(t.deps, email, t.pending.challenge);
  assert.equal(t.messages.length, 2);
  t.advance(1_200_000);
  await resendOtp(t.deps, email, next.challenge);
  assert.equal(t.messages.length, 2);
  assert.equal(t.store.sessions.size, 0);
});

it('five failed attempts cannot be reset by a login during the cooldown', async () => {
  const t = await start();
  for (let i = 0; i < 5; i++) await completeOtpLogin(t.deps, email, t.pending.challenge, null);
  const next = await beginOtpLogin(t.deps, input);
  assert.ok(next.kind === 'otp_required');
  assert.equal((await completeOtpLogin(t.deps, email, next.challenge, t.latestCode())).kind, 'invalid_or_expired');
  assert.equal(t.store.sessions.size, 0);
  assert.equal(t.messages.length, 1);
});
