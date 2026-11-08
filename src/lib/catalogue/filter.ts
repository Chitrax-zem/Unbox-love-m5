/**
 * Builds the MongoDB match/sort/pagination stages for the PUBLIC catalogue. Pure: returns plain
 * objects so the safety rules can be unit-tested without a database.
 *
 * Non-negotiable rules enforced here:
 *   1. `status: 'published'` is hard-coded into every match. There is no parameter that can
 *      change it, so no public code path can ask for drafts or archived products.
 *   2. Products are restricted to an explicit list of VISIBLE category ids.
 *   3. User text only ever appears as an escaped, case-insensitive substring regex.
 *   4. No client-supplied object ever reaches a query: every value comes from the validated
 *      CatalogueQuery (strings/numbers/enums).
 */
import type { Occasion, Sort } from './constants';

export type ProductCriteria = {
  /** Visible categories to search in (already narrowed by the `category` filter). */
  categoryIds: string[];
  occasion?: Occasion;
  tokens: string[];
  minPaise?: number;
  maxPaise?: number;
  inStock: boolean;
  sort: Sort;
  skip: number;
  limit: number;
};

export function escapeRegex(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');
}

/** `toId` lets the Mongo layer convert id strings to ObjectIds; tests use the identity function. */
export function buildMatch(c: ProductCriteria, toId: (id: string) => unknown = (id) => id): Record<string, unknown> {
  const match: Record<string, unknown> = {
    status: 'published',
    categoryId: { $in: c.categoryIds.map(toId) },
  };
  if (c.occasion) match.occasions = c.occasion;
  if (c.minPaise !== undefined || c.maxPaise !== undefined) {
    match.pricePaise = {
      ...(c.minPaise !== undefined ? { $gte: c.minPaise } : {}),
      ...(c.maxPaise !== undefined ? { $lte: c.maxPaise } : {}),
    };
  }
  if (c.inStock) match.stock = { $gt: 0 };
  if (c.tokens.length) {
    match.$and = c.tokens.map((t) => {
      const rx = { $regex: escapeRegex(t), $options: 'i' };
      return { $or: [{ name: rx }, { description: rx }, { occasions: rx }] };
    });
  }
  return match;
}

/** Sold-out products sink to the end of every list (same as the preview), then the chosen order. */
export function buildSort(sort: Sort): Record<string, 1 | -1> {
  switch (sort) {
    case 'newest': return { _soldOut: 1, createdAt: -1, _id: 1 };
    case 'price-asc': return { _soldOut: 1, pricePaise: 1, _id: 1 };
    case 'price-desc': return { _soldOut: 1, pricePaise: -1, _id: 1 };
    case 'name': return { _soldOut: 1, name: 1, _id: 1 };
    case 'featured':
    default: return { _soldOut: 1, featured: -1, isNewArrival: -1, createdAt: -1, _id: 1 };
  }
}

/**
 * Exactly the five stages the list query uses. Typed precisely (instead of `Record<string, unknown>[]`)
 * so the shape is checked here; the Mongo layer converts it to Mongoose's PipelineStage[] in one place.
 */
export type ListPipelineStage =
  | { $match: Record<string, unknown> }
  | { $addFields: { _soldOut: { $cond: [{ $gt: [string, number] }, number, number] } } }
  | { $sort: Record<string, 1 | -1> }
  | { $skip: number }
  | { $limit: number };

export function buildListPipeline(c: ProductCriteria, toId?: (id: string) => unknown): ListPipelineStage[] {
  return [
    { $match: buildMatch(c, toId) },
    { $addFields: { _soldOut: { $cond: [{ $gt: ['$stock', 0] }, 0, 1] } } },
    { $sort: buildSort(c.sort) },
    { $skip: c.skip },
    { $limit: c.limit },
  ];
}
