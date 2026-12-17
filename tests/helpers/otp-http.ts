import assert from 'node:assert/strict';
import { handleConfirmEmailVerification, handleRegister } from '../../src/lib/auth/handlers';
import { req, validRegistration } from './auth-fixtures';
import type { makeOtpDeps } from './otp-fixtures';

export async function registerAndVerify(t: ReturnType<typeof makeOtpDeps>, email = 'asha@example.com') {
  const pending = await handleRegister(t.provider, req('/api/auth/register', { body: validRegistration({ email }) }));
  assert.equal(pending.status, 202);
  assert.equal(pending.headers['Set-Cookie'], undefined);
  assert.equal(t.store.sessions.size, 0);
  const { challenge } = pending.body as { challenge: string };
  const signed = await handleConfirmEmailVerification(t.provider, req('/api/auth/verification/confirm', {
    body: { email, challenge, code: t.latestCode() },
  }));
  assert.equal(signed.status, 200);
  assert.ok(signed.headers['Set-Cookie']);
  return signed;
}
