/** Owner-facing payment issues: mismatches, unknown payments, refunds needed, failed stock restores. Never dropped, only resolved by the owner. */
import { ADMIN_ISSUES_PAGE_SIZE } from './constants';
import { buildPagination, type Pagination } from '../admin/pagination';
import { done, invalid, notFound, type Result } from './result';
import { normaliseOrderId, parseIssueResolution } from './schemas';
import type { PaymentIssueRecord, ShopRepo } from './types';

export type AdminIssue = Omit<PaymentIssueRecord, 'createdAt' | 'lastSeenAt' | 'resolvedAt'> & { createdAt: string; lastSeenAt: string; resolvedAt: string | null };
const toAdminIssue = (i: PaymentIssueRecord): AdminIssue => ({ ...i, createdAt: i.createdAt.toISOString(), lastSeenAt: i.lastSeenAt.toISOString(), resolvedAt: i.resolvedAt ? i.resolvedAt.toISOString() : null });

export type IssuesCtx = { repo: ShopRepo; now: () => Date };

export async function listIssues(ctx: IssuesCtx, params: URLSearchParams): Promise<Result<{ items: AdminIssue[]; pagination: Pagination }>> {
  const s = params.get('status') ?? 'open';
  const p = params.get('page') ?? '1';
  if ((s !== 'open' && s !== 'resolved') || !/^\d{1,4}$/.test(p) || Number(p) < 1) return invalid([{ field: 'status', reason: 'must be open or resolved (page must be a positive number)' }], 'invalid_query', 'One or more query parameters are invalid.');
  const page = Number(p);
  const { items, total } = await ctx.repo.listPaymentIssues({ status: s, skip: (page - 1) * ADMIN_ISSUES_PAGE_SIZE, limit: ADMIN_ISSUES_PAGE_SIZE });
  return done({ items: items.map(toAdminIssue), pagination: buildPagination(page, ADMIN_ISSUES_PAGE_SIZE, total) });
}

export async function resolveIssue(ctx: IssuesCtx, rawId: string, input: unknown): Promise<Result<{ issue: AdminIssue }>> {
  const id = normaliseOrderId(rawId);
  if (!id) return notFound();
  const p = parseIssueResolution(input);
  if (!p.ok) return invalid(p.problems);
  const r = await ctx.repo.resolvePaymentIssue({ id, note: p.value.note, now: ctx.now() });
  return r ? done({ issue: toAdminIssue(r) }) : notFound();
}
