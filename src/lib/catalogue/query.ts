/**
 * Parsing and validation of the public catalogue query string. Pure.
 *
 *   GET /api/products?page=2&limit=12&category=gift-hampers&occasion=diwali
 *                    &q=pearl+charm&minPrice=10000&maxPrice=50000&inStock=true&sort=price-asc
 *
 * Rules: known parameters are validated strictly; unknown parameters are ignored; a known
 * parameter repeated twice is an error; an empty value counts as "not provided".
 */
import { z } from 'zod/v4';
import {
  DEFAULT_PAGE_SIZE, MAX_PAGE, MAX_PAGE_SIZE, MAX_PRICE_PAISE, MAX_SEARCH_LENGTH, MAX_SEARCH_WORDS,
  OCCASIONS, SORTS, type Occasion, type Sort,
} from './constants';
import { problemsFrom, SLUG_RE, type Problem } from './schemas';

export type CatalogueQuery = {
  page: number;
  limit: number;
  sort: Sort;
  category?: string;
  occasion?: Occasion;
  /** Search words, lower-cased. Every word must match. */
  tokens: string[];
  minPaise?: number;
  maxPaise?: number;
  inStock: boolean;
};

const KNOWN = ['page', 'limit', 'sort', 'category', 'occasion', 'q', 'minPrice', 'maxPrice', 'inStock'] as const;

const intParam = (min: number, max: number, msg: string) =>
  z.string().regex(/^\d{1,9}$/, msg).transform(Number).pipe(z.number().int().min(min, msg).max(max, msg));

const schema = z.object({
  page: intParam(1, MAX_PAGE, `must be a whole number from 1 to ${MAX_PAGE}`).optional(),
  limit: intParam(1, MAX_PAGE_SIZE, `must be a whole number from 1 to ${MAX_PAGE_SIZE}`).optional(),
  sort: z.enum(SORTS, `must be one of: ${SORTS.join(', ')}`).optional(),
  category: z.string().max(100, 'is not a valid slug').regex(SLUG_RE, 'is not a valid slug').optional(),
  occasion: z.enum(OCCASIONS, `must be one of: ${OCCASIONS.join(', ')}`).optional(),
  q: z.string().max(MAX_SEARCH_LENGTH, `must be at most ${MAX_SEARCH_LENGTH} characters`).optional(),
  minPrice: intParam(0, MAX_PRICE_PAISE, 'must be a whole number of paise').optional(),
  maxPrice: intParam(0, MAX_PRICE_PAISE, 'must be a whole number of paise').optional(),
  inStock: z.literal('true', 'must be "true" (or omitted)').optional(),
});

export function parseCatalogueQuery(
  params: URLSearchParams,
): { ok: true; query: CatalogueQuery } | { ok: false; problems: Problem[] } {
  const problems: Problem[] = [];
  const raw: Record<string, string> = {};

  for (const key of KNOWN) {
    const values = params.getAll(key);
    if (values.length > 1) { problems.push({ field: key, reason: 'must be given only once' }); continue; }
    const v = values[0]?.trim();
    if (v) raw[key] = v;
  }
  if (problems.length) return { ok: false, problems };

  const r = schema.safeParse(raw);
  if (!r.success) return { ok: false, problems: problemsFrom(r.error) };
  const d = r.data;

  const tokens = (d.q ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (tokens.length > MAX_SEARCH_WORDS) problems.push({ field: 'q', reason: `must have at most ${MAX_SEARCH_WORDS} words` });
  if (d.minPrice !== undefined && d.maxPrice !== undefined && d.minPrice > d.maxPrice) {
    problems.push({ field: 'minPrice', reason: 'must not be greater than maxPrice' });
  }
  if (problems.length) return { ok: false, problems };

  return {
    ok: true,
    query: {
      page: d.page ?? 1,
      limit: d.limit ?? DEFAULT_PAGE_SIZE,
      sort: d.sort ?? 'featured',
      category: d.category,
      occasion: d.occasion,
      tokens,
      minPaise: d.minPrice,
      maxPaise: d.maxPrice,
      inStock: d.inStock === 'true',
    },
  };
}
