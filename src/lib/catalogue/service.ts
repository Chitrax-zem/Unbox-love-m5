/**
 * Public catalogue service. Pure orchestration over a `CatalogueRepo` so every rule here can be
 * tested with an in-memory repo. The MongoDB repo lives in src/server/catalogue/mongo-repo.ts.
 *
 * Only PUBLISHED products in VISIBLE categories are ever reachable from here. The repository
 * contract exposes no way to ask for anything else, and the service re-checks the status of
 * whatever comes back (defence in depth).
 */
import { MAX_PAGE_SIZE, type ProductStatus } from './constants';
import { toPublicCategory, toPublicProduct, type CategoryRecord, type ProductRecord, type PublicCategory, type PublicProduct } from './dto';
import type { ProductCriteria } from './filter';
import { parseCatalogueQuery } from './query';
import { isObjectIdString, SLUG_RE, type Problem } from './schemas';

export interface CatalogueRepo {
  /** Visible categories, ordered by `order` then name. */
  listVisibleCategories(): Promise<CategoryRecord[]>;
  /** Published products matching the criteria (the repo hard-codes status = published). */
  listPublishedProducts(c: ProductCriteria): Promise<{ items: ProductRecord[]; total: number }>;
  /** A published product by id or slug, or null. */
  findPublishedProduct(key: { id: string } | { slug: string }): Promise<ProductRecord | null>;
}

export type Pagination = { page: number; limit: number; total: number; totalPages: number };
export type ServiceFailure =
  | { ok: false; code: 'invalid_query'; problems: Problem[] }
  | { ok: false; code: 'invalid_identifier'; problems: Problem[] }
  | { ok: false; code: 'not_found' };

const isPublished = (s: ProductStatus) => s === 'published';

export async function listPublishedProducts(
  repo: CatalogueRepo,
  params: URLSearchParams,
): Promise<{ ok: true; data: { items: PublicProduct[]; pagination: Pagination } } | ServiceFailure> {
  const parsed = parseCatalogueQuery(params);
  if (!parsed.ok) return { ok: false, code: 'invalid_query', problems: parsed.problems };
  const q = parsed.query;

  const categories = await repo.listVisibleCategories();
  const byId = new Map(categories.map((c) => [c.id, c]));
  const scoped = q.category ? categories.filter((c) => c.slug === q.category) : categories;

  const empty = { page: q.page, limit: q.limit, total: 0, totalPages: 0 };
  if (scoped.length === 0) return { ok: true, data: { items: [], pagination: empty } };

  const { items, total } = await repo.listPublishedProducts({
    categoryIds: scoped.map((c) => c.id),
    occasion: q.occasion,
    tokens: q.tokens,
    minPaise: q.minPaise,
    maxPaise: q.maxPaise,
    inStock: q.inStock,
    sort: q.sort,
    skip: (q.page - 1) * q.limit,
    limit: q.limit,
  });

  const visible: PublicProduct[] = [];
  for (const p of items.slice(0, MAX_PAGE_SIZE)) {
    const cat = byId.get(p.categoryId);
    if (!isPublished(p.status) || !cat) continue; // defence in depth: never emit a non-public product
    visible.push(toPublicProduct(p, cat));
  }
  return { ok: true, data: { items: visible, pagination: { page: q.page, limit: q.limit, total, totalPages: Math.ceil(total / q.limit) } } };
}

export async function getPublishedProduct(
  repo: CatalogueRepo,
  idOrSlug: string,
): Promise<{ ok: true; data: { product: PublicProduct } } | ServiceFailure> {
  const key = idOrSlug.trim();
  let lookup: { id: string } | { slug: string };
  if (key.length > 100) return { ok: false, code: 'invalid_identifier', problems: [{ field: 'idOrSlug', reason: 'is too long' }] };
  if (isObjectIdString(key)) lookup = { id: key.toLowerCase() };
  else if (SLUG_RE.test(key)) lookup = { slug: key };
  else return { ok: false, code: 'invalid_identifier', problems: [{ field: 'idOrSlug', reason: 'must be a product id or a lowercase slug' }] };

  const record = await repo.findPublishedProduct(lookup);
  if (!record || !isPublished(record.status)) return { ok: false, code: 'not_found' };

  const category = (await repo.listVisibleCategories()).find((c) => c.id === record.categoryId);
  if (!category) return { ok: false, code: 'not_found' }; // hidden or deleted category => not public

  return { ok: true, data: { product: toPublicProduct(record, category) } };
}

export async function listVisibleCategories(repo: CatalogueRepo): Promise<{ items: PublicCategory[] }> {
  return { items: (await repo.listVisibleCategories()).map(toPublicCategory) };
}
