import { z } from 'zod/v4';
import { requireCsrf, requireUser } from '../auth/authz';
import { readJsonBody, type ApiResult } from '../auth/handlers';
import type { AuthDeps } from '../auth/types';
import { checkoutSchema } from './schemas';

export const BOOK_LIMIT = 5;
const recipient = checkoutSchema.pick({ name: true, phone: true, address: true });
const change = z.object({ action: z.enum(['save', 'remove']), entry: recipient }).strict();
export type Recipient = z.infer<typeof recipient>;
export interface AddressBook {
  list(customer: string): Promise<Recipient[]>;
  save(customer: string, entry: Recipient): Promise<boolean>;
  remove(customer: string, entry: Recipient): Promise<void>;
}

const json = (status: number, body: unknown): ApiResult =>
  ({ status, body, headers: { 'Cache-Control': 'private, no-store' } });
const fail = (status: number, code: string, message: string) => json(status, { error: { code, message } });

export async function handleAddresses(getAuth: () => Promise<AuthDeps>, book: AddressBook, request: Request): Promise<ApiResult> {
  try {
    const deps = await getAuth();
    const session = await requireUser(deps, request);
    if (!session.ok) return fail(401, 'unauthenticated', 'Please sign in again.');
    const user = session.ctx.user;
    if (user.role !== 'customer' || !user.emailVerified)
      return fail(403, 'forbidden', 'A verified customer account is required.');
    if (request.method !== 'GET') {
      if (request.method !== 'POST') return fail(405, 'method', 'Unsupported method.');
      if (requireCsrf(deps, request, session)) return fail(403, 'csrf_failed', 'Refresh checkout and try again.');
      const body = await readJsonBody(request, 4096);
      if (!body.ok) return body.result;
      const parsed = change.safeParse(body.data);
      if (!parsed.success) return fail(400, 'invalid_input', 'Check the recipient and delivery address.');
      const { action, entry } = parsed.data;
      if (action === 'remove') await book.remove(user.id, entry);
      else if (!await book.save(user.id, entry))
        return fail(409, 'book_full', 'You have five saved addresses. Remove one to save another.');
    }
    return json(200, { customerId: user.id, entries: await book.list(user.id) });
  } catch {
    return fail(503, 'unavailable', 'Saved addresses are unavailable. You can still enter an address manually.');
  }
}
