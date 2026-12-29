import { randomBytes } from 'node:crypto';
import { z } from 'zod/v4';
import { readJsonBody } from './handlers';
import { allowedOriginsOf } from './env';
import { checkRequestOrigin, clientIp } from './origin';
import { checkLimits } from './rate-limit';
import { emailSchema, passwordSchema, registerSchema } from './schemas';
import { bucketKey } from './tokens';
import type { AuthDeps } from './types';

const start = z.object({ email: emailSchema }).strict();
const finish = start.extend({
  code: z.string().trim().toUpperCase().regex(/^[A-F0-9]{20}$/),
  password: passwordSchema,
}).strict();
const input = z.union([start, finish]);
export type RecoveryStore = {
  issue(email: string, digest: string, expires: Date): Promise<boolean>;
  match(email: string, digest: string, now: Date): Promise<{name: string} | null>;
  consume(email: string, digest: string, now: Date, passwordHash: string): Promise<boolean>;
};

function reply(status: number, message: string, retry?: number) {
  return Response.json(status < 300 ? { message } : { error: { message } }, {
    status, headers: { 'Cache-Control': 'no-store', ...(retry ? { 'Retry-After': String(retry) } : {}) },
  });
}
const invalid = () => reply(400, 'Check your email and code or request a new code.');
const unavailable = () => reply(503, 'Password recovery is temporarily unavailable.');
const digestOf = (email: string, code: string) => bucketKey('customer-reset:' + email, code);

export async function recover(request: Request, deps: AuthDeps, store: RecoveryStore,
  schedule: (work: () => Promise<void>) => void) {
  if (!checkRequestOrigin(request.headers, allowedOriginsOf(deps.config))) return reply(403, 'Invalid origin.');
  const body = await readJsonBody(request);
  if (!body.ok) return Response.json(body.result.body, body.result);
  const parsed = input.safeParse(body.data);
  if (!parsed.success) return reply(400, 'Check the email, code and password. Avoid common or repetitive passwords.');
  const data = parsed.data;
  const { email } = data;
  const confirming = 'code' in data;
  const prefix = confirming ? 'reset-confirm' : 'reset-request';
  const windowMs = 15 * 60_000;
  const limit = await checkLimits(deps.limiter, [
    { rule: { name: prefix + '-ip', limit: 20, windowMs }, value: clientIp(request.headers, deps.config.trustProxy) },
    { rule: { name: prefix + '-account', limit: confirming ? 6 : 3, windowMs }, value: email },
  ], deps.now().getTime());
  if (!limit.allowed) return reply(429, 'Too many attempts. Please try again later.', limit.retryAfterSec);
  if (!confirming) {
    const mail = deps.otp?.email;
    if (!mail) return unavailable();
    const code = randomBytes(10).toString('hex').toUpperCase();
    const eligible = await store.issue(email, digestOf(email, code), new Date(deps.now().getTime() + 600_000));
    // Keep SMTP latency and provider errors out of the public response.
    if (eligible) schedule(async () => {
      try {
        await mail.send({ to: email, subject: 'Reset your Unbox Love password',
          text: 'Your password reset code is\n\n' + code + '\n\nIt expires in 10 minutes. Never share it. If you did not request this, ignore this email.' });
      } catch { console.warn('[auth] recovery delivery failed'); }
    });
    return reply(202, 'If this is a verified customer account, check your inbox and spam for a code.');
  }
  const digest = digestOf(email, data.code);
  const customer = await store.match(email, digest, deps.now());
  if (!customer) return invalid();
  if (!registerSchema.safeParse({ name: customer.name, email, password: data.password }).success)
    return reply(400, 'Choose a stronger password that differs from your name and email.');
  const hash = await deps.hasher.hash(data.password);
  if (!await store.consume(email, digest, deps.now(), hash)) return invalid();
  return reply(200, 'Password updated. Log in with your new password.');
}
