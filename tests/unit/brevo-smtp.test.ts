import assert from 'node:assert/strict';
import { it } from 'node:test';
import { serverOtpEmail } from '../../src/server/auth/otp-email';

const env = {
  BREVO_SMTP_LOGIN: 'login@example.org', BREVO_SMTP_KEY: 'smtp-test',
  BREVO_FROM_EMAIL: 'sender@example.org', BREVO_API_KEY: 'api-test',
  RESEND_API_KEY: 'resend-test', RESEND_FROM_EMAIL: 'sender@example.org',
};
const message = { to: 'recipient@example.org', subject: 'Verification', text: 'sample code' };

it('uses SMTP only on configured preview and keeps existing HTTP providers otherwise', () => {
  const report = () => assert.fail('unexpected report');
  assert.equal(serverOtpEmail(env, false, report)?.name, 'resend');
  assert.equal(serverOtpEmail({ ...env, BREVO_SMTP_KEY: '' }, true, report)?.name, 'brevo');
  assert.equal(serverOtpEmail(env, true, report)?.name, 'brevo_smtp');
});

it('rejects incomplete SMTP configuration without trying an API', () => {
  for (const override of [{ BREVO_SMTP_LOGIN: '' }, { BREVO_FROM_EMAIL: 'bad\r\nvalue' }]) {
    const labels: string[] = [];
    assert.equal(serverOtpEmail({ ...env, ...override }, true, x => labels.push(x)), null);
    assert.deepEqual(labels, ['smtp_config_invalid']);
  }
});

it('requires STARTTLS and sends once to the requested recipient', async () => {
  const labels: string[] = [];
  let calls = 0;
  const provider = serverOtpEmail(env, true, x => labels.push(x), async (options, mail) => {
    calls++;
    assert.equal(options.host, 'smtp-relay.brevo.com');
    assert.equal(options.port, 587);
    assert.equal(options.requireTLS, true);
    assert.equal(options.tls?.rejectUnauthorized, true);
    assert.deepEqual(options.auth, { user: env.BREVO_SMTP_LOGIN, pass: env.BREVO_SMTP_KEY });
    assert.deepEqual(mail.from, { name: 'Unbox Love', address: env.BREVO_FROM_EMAIL });
    assert.deepEqual(mail.to, [{ name: '', address: message.to }]);
    assert.equal(mail.text, message.text);
    assert.ok(mail.signal);
  });
  await provider!.send(message);
  assert.equal(calls, 1);
  assert.deepEqual(labels, ['smtp_accepted']);
});

it('redacts SMTP failures and never retries via HTTP', async () => {
  const labels: string[] = [];
  let calls = 0;
  const provider = serverOtpEmail(env, true, x => labels.push(x), async () => {
    calls++;
    throw Object.assign(new Error('private recipient and secret'), { code: 'EAUTH' });
  });
  await assert.rejects(provider!.send(message), { message: 'message delivery failed' });
  assert.equal(calls, 1);
  assert.deepEqual(labels, ['smtp_auth_failed']);
});
