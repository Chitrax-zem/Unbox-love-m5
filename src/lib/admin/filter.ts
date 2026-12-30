/**
 * MongoDB match builder for the ADMIN product list. Pure (returns plain objects).
 * Rules: values only come from the validated query (strings/enums); user text appears solely as an
 * escaped case-insensitive substring regex; no client-supplied object ever becomes part of a query.
 * Unlike the public catalogue builder this one may show drafts/archived — and is only reachable from
 * owner-guarded handlers.
 */
import { LOW_STOCK_THRESHOLD } from '../catalogue/constants';
import { escapeRegex } from '../catalogue/filter';
import type { AdminProductCriteria } from './types';

export function buildAdminProductMatch(c: Pick<AdminProductCriteria, 'tokens' | 'categoryId' | 'status' | 'stock'>, toObjectId: (id: string) => unknown): Record<string, unknown> {
  const match: Record<string, unknown> = {};
  if (c.categoryId) match.categoryId = toObjectId(c.categoryId);
  if (c.status === 'active') match.status = { $ne: 'archived' };
  else if (c.status) match.status = c.status;
  if (c.stock === 'out') match.stock = { $lte: 0 };
  else if (c.stock === 'low') match.stock = { $gte: 1, $lte: LOW_STOCK_THRESHOLD };
  else if (c.stock === 'restock') match.stock = { $lte: LOW_STOCK_THRESHOLD };
  else if (c.stock === 'in') match.stock = { $gt: LOW_STOCK_THRESHOLD };
  if (c.tokens.length) {
    match.$and = c.tokens.map((t) => {
      const rx = { $regex: escapeRegex(t), $options: 'i' };
      return { $or: [{ name: rx }, { sku: rx }] };
    });
  }
  return match;
}

export function buildAdminCategoryMatch(tokens: string[]): Record<string, unknown> {
  if (!tokens.length) return {};
  return {
    $and: tokens.map((t) => {
      const rx = { $regex: escapeRegex(t), $options: 'i' };
      return { $or: [{ name: rx }, { slug: rx }] };
    }),
  };
}
