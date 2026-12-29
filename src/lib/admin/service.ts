/**
 * Owner-dashboard business rules, framework-free and HTTP-agnostic. Every function assumes the
 * CALLER (handlers.ts) has already established that the request is from the owner; nothing here
 * decides authorization. Validation is the shared catalogue schemas; persistence is `AdminRepo`.
 */
import { parseCategoryInput, parseProductInput, isObjectIdString, type Problem } from '../catalogue/schemas';
import { isStorePhoto, type CategoryImage } from '../catalogue/dto';
import { isOwnedImage, checkImages, removedPublicIds, type ImagePolicy } from './cloudinary';
import { toAdminCategory, toAdminProduct } from './dto';
import { buildPagination, type Pagination } from './pagination';
import {
  EDITABLE_CATEGORY_KEYS, EDITABLE_PRODUCT_KEYS, editableCategory, editableProduct, mergePatch,
  parseAdminCategoryQuery, parseAdminProductQuery, parseStockUpdate,
} from './schemas';
import type { AdminCategory, AdminProduct, AdminRepo, DashboardCounts } from './types';

export type Fail = { ok: false; kind: 'invalid' | 'not_found' | 'conflict'; code: string; message: string; problems?: Problem[] };
export type Done<T> = { ok: true; data: T };
export type Result<T> = Done<T> | Fail;

const done = <T>(data: T): Done<T> => ({ ok: true, data });
const invalid = (problems: Problem[]): Fail => ({ ok: false, kind: 'invalid', code: 'invalid_input', message: 'Some fields need attention.', problems });
const notFound = (what: string): Fail => ({ ok: false, kind: 'not_found', code: 'not_found', message: `${what} not found.` });
const conflict = (code: string, message: string, problems?: Problem[]): Fail => ({ ok: false, kind: 'conflict', code, message, ...(problems ? { problems } : {}) });

const takenProblem = (reason: 'slug_taken' | 'sku_taken'): Problem =>
  reason === 'slug_taken' ? { field: 'slug', reason: 'is already used by another item' } : { field: 'sku', reason: 'is already used by another product' };
const takenConflict = (reason: 'slug_taken' | 'sku_taken'): Fail =>
  conflict(reason, reason === 'slug_taken' ? 'That slug is already in use.' : 'That SKU is already in use.', [takenProblem(reason)]);

const invalidQuery = (problems: Problem[]): Fail => ({ ok: false, kind: 'invalid', code: 'invalid_query', message: 'One or more query parameters are invalid.', problems });
const badId = (): Fail => ({ ok: false, kind: 'invalid', code: 'invalid_identifier', message: 'The identifier is not valid.', problems: [{ field: 'id', reason: 'must be a valid id' }] });
export const normaliseId = (id: string): string | null => (isObjectIdString(id) ? id.toLowerCase() : null);

export type Ctx = { repo: AdminRepo; policy: ImagePolicy; now: () => Date };

// ---------------------------------------------------------------- dashboard
export async function getDashboard(repo: AdminRepo): Promise<Result<{ counts: DashboardCounts }>> {
  return done({ counts: await repo.dashboardCounts() });
}

// ---------------------------------------------------------------- products
export async function listProducts(repo: AdminRepo, params: URLSearchParams): Promise<Result<{ items: AdminProduct[]; pagination: Pagination }>> {
  const result = await listProductsWithCategories(repo, params);
  if (!result.ok) return result;
  return done({ items: result.data.items, pagination: result.data.pagination });
}

/** Explain why a published listing can still be hidden or unavailable at checkout. */
export function catalogueWarnings(items: AdminProduct[], categories: { id: string; visible: boolean }[]) {
  const visibility = new Map(categories.map(c => [c.id, c.visible]));
  return items.flatMap(p => {
    if (p.status !== 'published') return [];
    const reasons: string[] = [];
    const visible = visibility.get(p.categoryId);
    if (visible === undefined) reasons.push('Choose an existing category.');
    else if (!visible) reasons.push('The category is hidden from shoppers.');
    if (p.variants.length) reasons.push('Online checkout cannot accept product options yet.');
    if (!p.images.some(isStorePhoto)) reasons.push('Add a cover photo.');
    if (p.images.some(image => !isStorePhoto(image))) reasons.push('Replace the image hidden from shoppers.');
    return reasons.length ? [{ id: p.id, name: p.name, sku: p.sku, reasons }] : [];
  });
}

/** The owner pages also need the same categories for their filter. Keep the API response unchanged. */
export async function listProductsWithCategories(repo: AdminRepo, params: URLSearchParams): Promise<Result<{
  items: AdminProduct[]; pagination: Pagination; categories: { id: string; name: string; visible: boolean }[];
}>> {
  const q = parseAdminProductQuery(params);
  if (!q.ok) return invalidQuery(q.problems);
  const { query } = q;
  const [{ items, total }, categories] = await Promise.all([
    repo.listProducts({ tokens: query.tokens, categoryId: query.categoryId, status: query.status, stock: query.stock, skip: (query.page - 1) * query.limit, limit: query.limit }),
    repo.allCategories(),
  ]);
  const names = new Map(categories.map((c) => [c.id, c.name]));
  return done({
    items: items.map((p) => toAdminProduct(p, names.get(p.categoryId) ?? null)),
    pagination: buildPagination(query.page, query.limit, total),
    categories: categories.map(({ id, name, visible }) => ({ id, name, visible })),
  });
}

export async function getProduct(repo: AdminRepo, rawId: string): Promise<Result<{ product: AdminProduct }>> {
  const id = normaliseId(rawId);
  if (!id) return badId();
  const p = await repo.findProduct(id);
  if (!p) return notFound('Product');
  const cat = await repo.findCategory(p.categoryId);
  return done({ product: toAdminProduct(p, cat?.name ?? null) });
}

const categoryBusy = (): Fail =>
  conflict('category_unavailable', 'That category is being deleted or no longer exists. Choose another category.', [{ field: 'categoryId', reason: 'category is not available' }]);

export async function createProduct(ctx: Ctx, body: unknown): Promise<Result<{ product: AdminProduct }>> {
  const parsed = parseProductInput(body);
  if (!parsed.ok) return invalid(parsed.problems);
  const input = parsed.value;
  const problems = checkImages(input.images, [], ctx.policy);
  const cat = await ctx.repo.findCategory(input.categoryId);
  if (!cat) problems.push({ field: 'categoryId', reason: 'category does not exist' });
  if (problems.length) return invalid(problems);
  if (!(await ctx.repo.categoryAcceptsProducts(input.categoryId, ctx.now()))) return categoryBusy();

  const r = await ctx.repo.createProduct(input);
  if (!r.ok) return takenConflict(r.reason);
  // Concurrency guard: a category deletion that started after the check above may already have counted
  // its products. Re-check AFTER the insert; if the category is going away, undo this product.
  if (!(await ctx.repo.categoryAcceptsProducts(input.categoryId, ctx.now()))) {
    await ctx.repo.removeCreatedProduct(r.product.id);
    return categoryBusy();
  }
  return done({ product: toAdminProduct(r.product, cat!.name) });
}

export async function updateProduct(ctx: Ctx, rawId: string, patch: unknown): Promise<Result<{ product: AdminProduct; removedPublicIds: string[] }>> {
  const id = normaliseId(rawId);
  if (!id) return badId();
  const current = await ctx.repo.findProduct(id);
  if (!current) return notFound('Product');

  const m = mergePatch(editableProduct(current), patch, EDITABLE_PRODUCT_KEYS);
  if (!m.ok) return invalid(m.problems);
  const parsed = parseProductInput(m.merged); // the FULL schema runs on the merged result
  if (!parsed.ok) return invalid(parsed.problems);
  const input = parsed.value;

  const problems = checkImages(input.images, current.images, ctx.policy);
  const cat = await ctx.repo.findCategory(input.categoryId);
  if (!cat) problems.push({ field: 'categoryId', reason: 'category does not exist' });
  if (problems.length) return invalid(problems);

  const moving = input.categoryId !== current.categoryId;
  if (moving && !(await ctx.repo.categoryAcceptsProducts(input.categoryId, ctx.now()))) return categoryBusy();

  const r = await ctx.repo.updateProduct(id, input);
  if (!r.ok) return r.reason === 'not_found' ? notFound('Product') : takenConflict(r.reason);
  if (moving && !(await ctx.repo.categoryAcceptsProducts(input.categoryId, ctx.now()))) {
    await ctx.repo.setProductCategory(id, current.categoryId); // undo the move; the old category still holds the product
    return categoryBusy();
  }
  return done({ product: toAdminProduct(r.product, cat!.name), removedPublicIds: removedPublicIds(current.images, r.product.images) });
}

/**
 * Deletion policy: a PUBLISHED product cannot be deleted — archive it first. Draft and archived
 * products can be removed permanently. (Milestone 5 must snapshot name/price/SKU into order lines
 * and refuse deletion of any product that has orders; archiving is the safe default until then.)
 */
export async function deleteProduct(repo: AdminRepo, rawId: string): Promise<Result<{ id: string; removedPublicIds: string[] }>> {
  const id = normaliseId(rawId);
  if (!id) return badId();
  const p = await repo.findProduct(id);
  if (!p) return notFound('Product');
  if (p.status === 'published') return conflict('archive_first', 'A published product cannot be deleted. Archive it first (this keeps it out of the store but preserves the record).');
  // Milestone 5 hook: once orders exist, a product that any order item references can never be deleted.
  if (await repo.productReferencedByOrders(id)) return conflict('product_in_orders', 'This product appears in orders and cannot be deleted. Archive it instead.');
  const removed = await repo.deleteProductIfNotPublished(id);
  if (!removed) return conflict('not_deletable', 'The product could not be deleted because it changed. Reload and try again.');
  return done({ id, removedPublicIds: removedPublicIds(p.images, []) });
}

// ---------------------------------------------------------------- inventory
export async function setStock(repo: AdminRepo, rawId: string, body: unknown): Promise<Result<{ product: AdminProduct }>> {
  const id = normaliseId(rawId);
  if (!id) return badId();
  const parsed = parseStockUpdate(body);
  if (!parsed.ok) return invalid(parsed.problems);
  const p = await repo.setStock(id, parsed.stock, parsed.expectedStock);
  if (!p && await repo.findProduct(id)) {
    return conflict("stock_changed", "Available stock changed. Reload Inventory before updating.");
  }
  if (!p) return notFound('Product');
  const cat = await repo.findCategory(p.categoryId);
  return done({ product: toAdminProduct(p, cat?.name ?? null) });
}

// ---------------------------------------------------------------- categories
export async function listCategories(repo: AdminRepo, params: URLSearchParams): Promise<Result<{ items: AdminCategory[]; pagination: Pagination }>> {
  const q = parseAdminCategoryQuery(params);
  if (!q.ok) return invalidQuery(q.problems);
  const { query } = q;
  const [{ items, total }, counts] = await Promise.all([
    repo.listCategories({ tokens: query.tokens, skip: (query.page - 1) * query.limit, limit: query.limit }),
    repo.productCountsByCategory(),
  ]);
  return done({ items: items.map((c) => toAdminCategory(c, counts[c.id] ?? 0)), pagination: buildPagination(query.page, query.limit, total) });
}

// Permit edits to an existing cover while uploads are offline. New assets must belong to this shop.
function categoryImageProblem(image: CategoryImage | null | undefined, policy: ImagePolicy, previous?: CategoryImage | null) {
  if (!image || (previous && image.url === previous.url && image.publicId === previous.publicId)) return;
  if (!policy.cloudName || !isOwnedImage(image, policy.cloudName, policy.preview) ||
      !['jpg', 'jpeg', 'png', 'webp'].some((ext) => image.url.endsWith('/' + image.publicId + '.' + ext))) {
    return invalid([{ field: 'image', reason: 'Choose a photo uploaded through this dashboard.' }]);
  }
}

export async function createCategory(repo: AdminRepo, body: unknown, policy: ImagePolicy = { cloudName: null }): Promise<Result<{ category: AdminCategory }>> {
  const parsed = parseCategoryInput(body);
  if (!parsed.ok) return invalid(parsed.problems);
  const problem = categoryImageProblem(parsed.value.image, policy);
  if (problem) return problem;
  const r = await repo.createCategory(parsed.value);
  if (!r.ok) return takenConflict('slug_taken');
  return done({ category: toAdminCategory(r.category, 0) });
}

export async function updateCategory(repo: AdminRepo, rawId: string, patch: unknown, policy: ImagePolicy = { cloudName: null }): Promise<Result<{ category: AdminCategory }>> {
  const id = normaliseId(rawId);
  if (!id) return badId();
  const current = await repo.findCategory(id);
  if (!current) return notFound('Category');
  const m = mergePatch(editableCategory(current), patch, EDITABLE_CATEGORY_KEYS);
  if (!m.ok) return invalid(m.problems);
  const parsed = parseCategoryInput(m.merged);
  if (!parsed.ok) return invalid(parsed.problems);
  const problem = categoryImageProblem(parsed.value.image, policy, current.image);
  if (problem) return problem;
  const r = await repo.updateCategory(id, parsed.value);
  if (!r.ok) return r.reason === 'not_found' ? notFound('Category') : takenConflict('slug_taken');
  return done({ category: toAdminCategory(r.category, await repo.countProductsInCategory(id)) });
}

/**
 * A category that still has products cannot be deleted (it would orphan them) -> 409. To stay correct under
 * concurrency without a multi-document transaction it uses a lock protocol (see AdminRepo):
 *   lock -> count -> (count > 0 ? unlock + 409 : delete-while-locked)
 * while product writes re-check `categoryAcceptsProducts` AFTER inserting/moving and undo themselves when the
 * category is locked or gone. Whichever side loses gets a 409; no product is ever left pointing at a deleted category.
 */
export async function deleteCategory(ctx: Pick<Ctx, 'repo' | 'now'>, rawId: string): Promise<Result<{ id: string }>> {
  const { repo } = ctx;
  const id = normaliseId(rawId);
  if (!id) return badId();
  const lock = await repo.beginCategoryDeletion(id, ctx.now());
  if (lock === 'not_found') return notFound('Category');
  if (lock === 'busy') return conflict('category_busy', 'This category is already being deleted. Please try again in a moment.');
  try {
    const n = await repo.countProductsInCategory(id);
    if (n > 0) {
      await repo.releaseCategoryDeletion(id);
      return conflict('category_in_use', `${n} product${n === 1 ? ' still uses' : 's still use'} this category. Move or delete them first, or hide the category instead.`);
    }
    if (!(await repo.deleteLockedCategory(id))) {
      await repo.releaseCategoryDeletion(id);
      return notFound('Category');
    }
    return done({ id });
  } catch (err) {
    await repo.releaseCategoryDeletion(id).catch(() => undefined); // never leave the category locked after a failure
    throw err;
  }
}
