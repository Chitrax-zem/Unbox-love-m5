import assert from 'node:assert/strict';
import { it } from 'node:test';
import { chooseOtpEmail } from '../../src/lib/auth/verification/providers';
import { makeOtpDeps } from '../helpers/otp-fixtures';
import { registerAndVerify } from '../helpers/otp-http';
import { recover } from '../../src/lib/auth/recovery';
import { req } from '../helpers/auth-fixtures';
import { serverOtpEmail } from '../../src/server/auth/otp-email';

const settings = { UNBOX_EMAIL_PROVIDER: 'brevo', BREVO_FROM_EMAIL: 'store@example.invalid',
  BREVO_API_KEY: 'mock', RESEND_API_KEY: 'mock', RESEND_FROM_EMAIL: 'store@example.invalid' };
const ignore = () => {};
it('requires explicit production selection and complete Brevo configuration', () => {
  assert.equal(chooseOtpEmail({...settings, UNBOX_EMAIL_PROVIDER: undefined}, false, ignore)?.name, 'resend');
  for (const change of [{BREVO_API_KEY:''}, {BREVO_FROM_EMAIL:''}, {BREVO_FROM_EMAIL:'bad'}])
    assert.equal(chooseOtpEmail({...settings,...change},false,ignore),null);
  assert.equal(serverOtpEmail(settings,false,ignore)?.name, 'brevo');
});
it('uses the mock Brevo transport for registration and reset', async () => {
  const t = makeOtpDeps();
  const email = 'buyer@example.org';
  t.deps.otp.email = chooseOtpEmail(settings,false,ignore,async (url,init) => {
    assert.equal(url,'https://api.brevo.com/v3/smtp/email');
    const payload = JSON.parse(String(init?.body));
    assert.equal(payload.to[0].email,email);
    assert.equal(payload.sender.email,settings.BREVO_FROM_EMAIL);
    t.messages.push({to:email, subject:payload.subject,text:payload.textContent});
    return new Response(null,{status:201});
  })!;
  await registerAndVerify(t,email);
  const jobs: Promise<void>[] = [];
  await recover(req('/api/auth/recovery',{body:{email}}),t.deps,{
    async issue(){return true;},async match(){return null;},async consume(){return false;}
  },f=>jobs.push(f()));
  await Promise.all(jobs);
  assert.equal(t.messages.length,2);
  assert.match(t.messages[1].subject,/Reset/);
});
it('does not retry through Resend after a rejected request',async()=>{
  let calls=0;
  const mail=chooseOtpEmail(settings,false,ignore,async()=>{calls++;return new Response(null,{status:403});});
  await assert.rejects(mail!.send({to:'buyer@example.invalid',subject:'mock',text:'mock'}));
  assert.equal(calls,1);
});
