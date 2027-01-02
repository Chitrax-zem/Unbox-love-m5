/**
 * MongoDB implementation of the owner-dashboard repository.
 *
 * It does not open the connection (see ./index.ts) and it never decides authorization: it is only
 * reachable through the owner-guarded handlers in src/lib/admin/handlers.ts. Every filter is built
 * from validated, typed criteria (`buildAdminProductMatch`); every write maps explicit, already
 * validated fields, so a client-supplied object can never become part of a query or an update.
 *
 * STATUS (Milestone 4): not yet type-checked or run in the build workspace (mongoose/next could not
 * be installed there). Verify with `npm run typecheck` and `npm run test:integration`.
 */
import { Types } from 'mongoose';
import { CATEGORY_LOCK_TTL_MS } from '@/lib/admin/constants';
import { LOW_STOCK_THRESHOLD } from '@/lib/catalogue/constants';
import type { CategoryInput, ProductInput } from '@/lib/catalogue/schemas';
import { buildAdminCategoryMatch, buildAdminProductMatch } from '@/lib/admin/filter';
import type { AdminRepo, DashboardCounts, StoredCategory, StoredProduct } from '@/lib/admin/types';
import { toCategory, toProduct, type Lean } from '../catalogue/mongo-repo';
import { Category } from '../models/category';
import { Order } from '../models/order';
import { Product } from '../models/product';

const toObjectId = (id: string) => new Types.ObjectId(id);
const epoch = new Date(0);

/** A category is lockable / accepts products when it has no lock, or the lock is older than the TTL (abandoned). */
const notLocked = (now: Date) => ({ $or: [{ deleteLockedAt: null }, { deleteLockedAt: { $lt: new Date(now.getTime() - CATEGORY_LOCK_TTL_MS) } }] });

const storedProduct = (d: Lean): StoredProduct => ({ ...toProduct(d), createdAt: d.createdAt ?? epoch, updatedAt: d.updatedAt ?? epoch });
const storedCategory = (d: Lean): StoredCategory => ({ ...toCategory(d), visible: d.visible !== false, createdAt: d.createdAt ?? epoch, updatedAt: d.updatedAt ?? epoch });

/** Which unique index rejected the write (MongoDB error 11000), or null if it was something else. */
function duplicateOf(err: unknown): 'slug' | 'sku' | null {
  const e = err as { code?: number; keyPattern?: Record<string, unknown> } | null;
  if (e?.code !== 11000) return null;
  if (e.keyPattern && 'slug' in e.keyPattern) return 'slug';
  if (e.keyPattern && 'sku' in e.keyPattern) return 'sku';
  return null;
}

export const mongoAdminRepo: AdminRepo = {
  async dashboardCounts() {
    // One product scan keeps all six figures consistent with each other.
    type Totals = Omit<DashboardCounts, 'totalCategories'>;
    const active = { $ne: ['$status', 'archived'] };
    const [rows, totalCategories] = await Promise.all([
      Product.aggregate<Totals>([{ $group: {
        _id: null,
        totalProducts: { $sum: 1 },
        published: { $sum: { $cond: [{ $eq: ['$status', 'published'] }, 1, 0] } },
        draft: { $sum: { $cond: [{ $eq: ['$status', 'draft'] }, 1, 0] } },
        archived: { $sum: { $cond: [{ $eq: ['$status', 'archived'] }, 1, 0] } },
        lowStock: { $sum: { $cond: [{ $and: [active, { $gte: ['$stock', 1] }, { $lte: ['$stock', LOW_STOCK_THRESHOLD] }] }, 1, 0] } },
        outOfStock: { $sum: { $cond: [{ $and: [active, { $isNumber: '$stock' }, { $lte: ['$stock', 0] }] }, 1, 0] } },
      } }]),
      Category.countDocuments({}),
    ]);
    const { totalProducts = 0, published = 0, draft = 0, archived = 0, lowStock = 0, outOfStock = 0 } = rows[0] ?? {};
    return { totalProducts, published, draft, archived, lowStock, outOfStock, totalCategories };
  },

  async listProducts(c) {
    const match = buildAdminProductMatch(c, toObjectId);
    const [docs, total] = await Promise.all([
      Product.find(match).sort(c.stock === 'restock' ? { stock: 1, _id: 1 } : { updatedAt: -1, _id: -1 }).skip(c.skip).limit(c.limit).lean(),
      Product.countDocuments(match),
    ]);
    return { items: (docs as Lean[]).map(storedProduct), total };
  },

  async findProduct(id) {
    const doc = await Product.findById(toObjectId(id)).lean();
    return doc ? storedProduct(doc as Lean) : null;
  },

  async createProduct(input: ProductInput) {
    try {
      const doc = await Product.create(input);
      return { ok: true as const, product: storedProduct(doc.toObject() as Lean) };
    } catch (err) {
      const dup = duplicateOf(err);
      if (dup) return { ok: false as const, reason: dup === 'slug' ? ('slug_taken' as const) : ('sku_taken' as const) };
      throw err;
    }
  },

  async updateProduct(id, input: ProductInput) {
    try {
      const { stock: _stock, ...fields } = input;
      const doc = await Product.findOneAndUpdate({ _id: toObjectId(id) }, { $set: fields }, { returnDocument: 'after', runValidators: true }).lean();
      if (!doc) return { ok: false as const, reason: 'not_found' as const };
      return { ok: true as const, product: storedProduct(doc as Lean) };
    } catch (err) {
      const dup = duplicateOf(err);
      if (dup) return { ok: false as const, reason: dup === 'slug' ? ('slug_taken' as const) : ('sku_taken' as const) };
      throw err;
    }
  },

  async deleteProductIfNotPublished(id) {
    // One atomic statement: a product that became published in the meantime is NOT deleted.
    const r = await Product.deleteOne({ _id: toObjectId(id), status: { $ne: 'published' } });
    return r.deletedCount === 1;
  },

  async setStock(id, stock, expectedStock) {
    const doc = await Product.findOneAndUpdate({ _id: toObjectId(id), ...(expectedStock === undefined ? {} : { stock: expectedStock }) }, {
      $set: { stock },
      $push: { stockLog: { $each: [{ at: new Date(), reason: 'Owner adjustment', balance: stock,
        delta: expectedStock === undefined ? undefined : stock - expectedStock }], $slice: -20 } },
    }, { returnDocument: 'after', runValidators: true }).lean();
    return doc ? storedProduct(doc as Lean) : null;
  },

  async listCategories(c) {
    const match = buildAdminCategoryMatch(c.tokens);
    const [docs, total] = await Promise.all([
      Category.find(match).sort({ order: 1, name: 1 }).skip(c.skip).limit(c.limit).lean(),
      Category.countDocuments(match),
    ]);
    return { items: (docs as Lean[]).map(storedCategory), total };
  },

  async allCategories() {
    return ((await Category.find({}).sort({ order: 1, name: 1 }).lean()) as Lean[]).map(storedCategory);
  },

  async findCategory(id) {
    const doc = await Category.findById(toObjectId(id)).lean();
    return doc ? storedCategory(doc as Lean) : null;
  },

  async createCategory(input: CategoryInput) {
    try {
      const doc = await Category.create(input);
      return { ok: true as const, category: storedCategory(doc.toObject() as Lean) };
    } catch (err) {
      if (duplicateOf(err) === 'slug') return { ok: false as const, reason: 'slug_taken' as const };
      throw err;
    }
  },

  async updateCategory(id, input: CategoryInput) {
    try {
      const doc = await Category.findOneAndUpdate({ _id: toObjectId(id) }, { $set: { ...input } }, { returnDocument: 'after', runValidators: true }).lean();
      if (!doc) return { ok: false as const, reason: 'not_found' as const };
      return { ok: true as const, category: storedCategory(doc as Lean) };
    } catch (err) {
      if (duplicateOf(err) === 'slug') return { ok: false as const, reason: 'slug_taken' as const };
      throw err;
    }
  },

  async beginCategoryDeletion(id, now) {
    // One atomic statement: only one request can stamp the lock; a live lock held by someone else makes this return null.
    const locked = await Category.findOneAndUpdate({ _id: toObjectId(id), ...notLocked(now) }, { $set: { deleteLockedAt: now } }, { returnDocument: 'after' }).lean();
    if (locked) return 'locked' as const;
    return (await Category.exists({ _id: toObjectId(id) })) ? ('busy' as const) : ('not_found' as const);
  },

  async releaseCategoryDeletion(id) {
    await Category.updateOne({ _id: toObjectId(id) }, { $set: { deleteLockedAt: null } });
  },

  async deleteLockedCategory(id) {
    // Deletes ONLY while a lock is present, so an unlocked category can never be removed by this path.
    const r = await Category.deleteOne({ _id: toObjectId(id), deleteLockedAt: { $ne: null } });
    return r.deletedCount === 1;
  },

  async categoryAcceptsProducts(id, now) {
    return !!(await Category.exists({ _id: toObjectId(id), ...notLocked(now) }));
  },

  async removeCreatedProduct(id) {
    await Product.deleteOne({ _id: toObjectId(id) });
  },

  async setProductCategory(id, categoryId) {
    await Product.updateOne({ _id: toObjectId(id) }, { $set: { categoryId: toObjectId(categoryId) } });
  },

  async countProductsReferencingImage(publicId) {
    const [products, categories] = await Promise.all([
      Product.countDocuments({ 'images.publicId': publicId }),
      Category.countDocuments({ 'image.publicId': publicId }),
    ]);
    return products + categories;
  },

  /** Milestone 5: true when ANY order (whatever its status) has this product as an item. Such a product can only be archived, never permanently deleted. */
  async productReferencedByOrders(id) {
    return (await Order.exists({ 'items.productId': toObjectId(id) })) !== null;
  },

  async productCountsByCategory() {
    const rows = (await Product.aggregate([{ $group: { _id: '$categoryId', n: { $sum: 1 } } }])) as { _id: Types.ObjectId; n: number }[];
    return Object.fromEntries(rows.map((r) => [String(r._id), r.n]));
  },

  async countProductsInCategory(id) {
    return Product.countDocuments({ categoryId: toObjectId(id) });
  },
};
