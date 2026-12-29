import { createHash } from 'node:crypto';
import { z } from 'zod/v4';
import { requireCsrf, requireOwner } from '../auth/authz';
import { readJsonBody, type DepsProvider } from '../auth/handlers';
import { checkRequestOrigin, clientIp } from '../auth/origin';
import { allowedOriginsOf } from '../auth/env';
import { checkLimits } from '../auth/rate-limit';
import { emailSchema, nameSchema } from '../auth/schemas';

const status = z.enum(['New', 'Contacted', 'Closed']);
const submission = z.strictObject({
  requestId: z.uuid(), name: nameSchema, email: emailSchema,
  phone: z.string().max(24).transform(s => s.replace(/[\s-]/g, '').replace(/^(\+91|91|0)(?=\d{10}$)/, ''))
    .pipe(z.string().regex(/^[6-9]\d{9}$/)),
  product: z.string().trim().max(240), occasion: z.string().trim().min(1).max(100),
  deliveryDate: z.iso.date(), budget: z.string().trim().max(60),
  notes: z.string().trim().min(10).max(1000), consent: z.literal(true),
});
const change = z.strictObject({
  reference: z.string().regex(/^ULG-[A-F0-9]{24}$/), status, version: z.number().int().nonnegative(),
});
export type GiftStatus = z.infer<typeof status>;
export type GiftEnquiry = Omit<z.infer<typeof submission>, 'requestId'> & {
  reference: string; created: string; status: GiftStatus; version: number;
};
export type GiftStore = {
  save(row: GiftEnquiry): Promise<void>;
  list(filter: GiftStatus, skip: number): Promise<GiftEnquiry[]>;
  change(data: z.infer<typeof change>): Promise<boolean>;
};
const reply = (body: unknown, code = 200) => Response.json(body, {
  status: code, headers: { 'Cache-Control': 'private, no-store' },
});
const fail = (message: string, code: number) => reply({ error: { message } }, code);

export async function submitGift(request: Request, provider: DepsProvider, store: Pick<GiftStore, 'save'>) {
  try {
    const deps = await provider();
    if (!checkRequestOrigin(request.headers, allowedOriginsOf(deps.config))) return fail('Refresh and retry.', 403);
    const body = await readJsonBody(request, 8192);
    if (!body.ok) return reply(body.result.body, body.result.status);
    const parsed = submission.safeParse(body.data);
    if (!parsed.success) return fail('Check the contact details, consent and gift requirements.', 400);
    const now = deps.now();
    const { requestId, ...details } = parsed.data;
    const today = new Date(+now + 330 * 60000).toISOString().slice(0, 10);
    if (details.deliveryDate < today) return fail('Choose today or a future date in India.', 400);
    const windowMs = 15 * 60000;
    const gate = await checkLimits(deps.limiter, [
      { rule: { name: 'gift-ip', limit: 15, windowMs }, value: clientIp(request.headers, deps.config.trustProxy) },
      { rule: { name: 'gift-email', limit: 5, windowMs }, value: details.email },
    ], +now);
    if (!gate.allowed) return fail('Too many enquiries. Please try again later.', 429);
    // Stable across retries of this form, including a lost response after a successful insert.
    const reference = 'ULG-' + createHash('sha256').update(JSON.stringify([requestId, details]))
      .digest('hex').slice(0, 24).toUpperCase();
    await store.save({ ...details, reference, status: 'New', version: 0, created: now.toISOString() });
    return reply({ reference }, 201);
  } catch { return fail('We could not confirm your enquiry. Retry here with the same details.', 503); }
}

export async function manageGifts(request: Request, provider: DepsProvider, store: GiftStore) {
  try {
    const deps = await provider();
    const auth = await requireOwner(deps, request);
    if (!auth.ok) return fail(auth.message, auth.status);
    if (request.method === 'GET') {
      const params = new URL(request.url).searchParams;
      const filter = status.safeParse(params.get('status'));
      const page = z.coerce.number().int().min(1).max(10000).safeParse(params.get('page') ?? 1);
      if (!page.success || !filter.success) return fail('Invalid filter.', 400);
      const items = await store.list(filter.data, (page.data - 1) * 10);
      return reply({ items: items.slice(0, 10), more: items.length > 10 });
    }
    if (requireCsrf(deps, request, auth)) return fail('Refresh and try again.', 403);
    const body = await readJsonBody(request);
    if (!body.ok) return reply(body.result.body, body.result.status);
    const input = change.safeParse(body.data);
    if (!input.success) return fail('Check the enquiry and status.', 400);
    return await store.change(input.data) ? reply({ updated: true }) : fail('Enquiry changed. Refresh the inbox.', 409);
  } catch { return fail('Enquiry inbox unavailable. Please refresh.', 503); }
}
