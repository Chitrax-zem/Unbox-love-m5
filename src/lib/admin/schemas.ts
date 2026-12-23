/**
 * Admin-only validation helpers. They REUSE `productInputSchema` / `categoryInputSchema`
 * (src/lib/catalogue/schemas.ts) as the single definition of what a valid product/category is:
 *   - create  -> the full schema.
 *   - update  -> the editable fields of the stored record are merged with the submitted patch and
 *                the MERGED object goes through the full schema again, so every rule (price,
 *                compare price > price, published needs an image, strict keys...) applies to
 *                updates exactly as to creates, with no second copy of the rules.
 * Unknown keys (role, _id, createdAt, status injected via nested objects...) are rejected.
 */
import { z } from 'zod/v4';
import { MAX_SEARCH_LENGTH, MAX_SEARCH_WORDS, MAX_STOCK, MAX_PAGE } from '../catalogue/constants';
import type { ProductRecord } from '../catalogue/dto';
import { isObjectIdString, problemsFrom, type Problem } from '../catalogue/schemas';
import { ADMIN_DEFAULT_PAGE_SIZE, ADMIN_MAX_PAGE_SIZE, STATUS_FILTERS, STOCK_FILTERS, type StatusFilter, type StockFilter } from './constants';
import type { StoredCategory } from './types';

export const stockUpdateSchema = z
  .object({
    expectedStock: z.number().int().min(0).max(MAX_STOCK),
    stock: z.number('must be a number').int('must be a whole number').min(0, 'cannot be negative').max(MAX_STOCK, `must be at most ${MAX_STOCK}`),
  })
  .strict();

export function parseStockUpdate(data: unknown): { ok: true; stock: number; expectedStock: number } | { ok: false; problems: Problem[] } {
  const r = stockUpdateSchema.safeParse(data);
  return r.success ? { ok: true, stock: r.data.stock, expectedStock: r.data.expectedStock } : { ok: false, problems: problemsFrom(r.error) };
}

export const EDITABLE_PRODUCT_KEYS = [
  'name', 'slug', 'sku', 'description', 'categoryId', 'occasions', 'pricePaise', 'comparePricePaise', 'status',
  'featured', 'isNewArrival', 'customizable', 'variants', 'details', 'images',
] as const;
export const EDITABLE_CATEGORY_KEYS = ['name', 'slug', 'description', 'visible', 'order', 'image'] as const;

const isPlainObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v) && Object.getPrototypeOf(v) === Object.prototype;

/** The editable part of a stored product, in the shape `productInputSchema` expects. */
export function editableProduct(p: ProductRecord): Record<string, unknown> {
  return {
    name: p.name, slug: p.slug, sku: p.sku, description: p.description, categoryId: p.categoryId,
    occasions: [...p.occasions], pricePaise: p.pricePaise, comparePricePaise: p.comparePricePaise, stock: p.stock,
    status: p.status, featured: p.featured, isNewArrival: p.isNewArrival, customizable: p.customizable,
    variants: p.variants.map((v) => ({ label: v.label, options: [...v.options] })),
    details: { ...p.details },
    images: p.images.map((i) => (i.publicId ? { url: i.url, alt: i.alt, publicId: i.publicId } : { url: i.url, alt: i.alt })),
  };
}

export function editableCategory(c: StoredCategory): Record<string, unknown> {
  return { name: c.name, slug: c.slug, description: c.description, visible: c.visible, order: c.order, ...(c.image ? { image: c.image } : {}) };
}

type Merge = { ok: true; merged: Record<string, unknown> } | { ok: false; problems: Problem[] };

/** Validates the SHAPE of a patch (plain object, non-empty, allowed keys only) and merges it over the current values. */
export function mergePatch(current: Record<string, unknown>, patch: unknown, allowed: readonly string[]): Merge {
  if (!isPlainObject(patch)) return { ok: false, problems: [{ field: '(root)', reason: 'must be a JSON object' }] };
  const keys = Object.keys(patch);
  if (keys.length === 0) return { ok: false, problems: [{ field: '(root)', reason: 'must contain at least one field to change' }] };
  const bad = keys.filter((k) => !allowed.includes(k));
  if (bad.length) return { ok: false, problems: bad.map((k) => ({ field: k, reason: 'is not an allowed field' })) };
  const merged: Record<string, unknown> = { ...current };
  for (const k of keys) merged[k] = patch[k];
  return { ok: true, merged };
}

// ---------------------------------------------------------------- list queries

export type AdminProductQuery = {
  tokens: string[]; q: string; categoryId?: string; status?: StatusFilter; stock?: StockFilter; page: number; limit: number;
};
export type AdminCategoryQuery = { tokens: string[]; q: string; page: number; limit: number };

const tokensOf = (q: string) => q.split(/\s+/).filter(Boolean).slice(0, MAX_SEARCH_WORDS);

function readInt(params: URLSearchParams, name: string, def: number, min: number, max: number, problems: Problem[]): number {
  const raw = params.get(name);
  if (raw === null || raw === '') return def;
  if (!/^\d{1,6}$/.test(raw) || Number(raw) < min || Number(raw) > max) {
    problems.push({ field: name, reason: `must be a whole number from ${min} to ${max}` });
    return def;
  }
  return Number(raw);
}

function readSearch(params: URLSearchParams, problems: Problem[]): string {
  const q = (params.get('q') ?? '').trim();
  if (q.length > MAX_SEARCH_LENGTH) { problems.push({ field: 'q', reason: `must be at most ${MAX_SEARCH_LENGTH} characters` }); return ''; }
  return q;
}

export function parseAdminProductQuery(params: URLSearchParams): { ok: true; query: AdminProductQuery } | { ok: false; problems: Problem[] } {
  const problems: Problem[] = [];
  const q = readSearch(params, problems);
  const category = params.get('category');
  const status = params.get('status');
  const stock = params.get('stock');
  if (category && !isObjectIdString(category)) problems.push({ field: 'category', reason: 'must be a valid id' });
  if (status && !(STATUS_FILTERS as readonly string[]).includes(status)) problems.push({ field: 'status', reason: 'must be draft, published, archived or active' });
  if (stock && !(STOCK_FILTERS as readonly string[]).includes(stock)) problems.push({ field: 'stock', reason: 'must be in, low, out or restock' });
  const page = readInt(params, 'page', 1, 1, MAX_PAGE, problems);
  const limit = readInt(params, 'limit', ADMIN_DEFAULT_PAGE_SIZE, 1, ADMIN_MAX_PAGE_SIZE, problems);
  if (problems.length) return { ok: false, problems };
  return {
    ok: true,
    query: {
      tokens: tokensOf(q), q, page, limit,
      ...(category ? { categoryId: category.toLowerCase() } : {}),
      ...(status ? { status: status as StatusFilter } : {}),
      ...(stock ? { stock: stock as StockFilter } : {}),
    },
  };
}

export function parseAdminCategoryQuery(params: URLSearchParams): { ok: true; query: AdminCategoryQuery } | { ok: false; problems: Problem[] } {
  const problems: Problem[] = [];
  const q = readSearch(params, problems);
  const page = readInt(params, 'page', 1, 1, MAX_PAGE, problems);
  const limit = readInt(params, 'limit', ADMIN_MAX_PAGE_SIZE, 1, ADMIN_MAX_PAGE_SIZE, problems);
  if (problems.length) return { ok: false, problems };
  return { ok: true, query: { tokens: tokensOf(q), q, page, limit } };
}
