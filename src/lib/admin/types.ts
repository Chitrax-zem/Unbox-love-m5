/**
 * Records, DTOs and the persistence contract for the owner dashboard. Pure types.
 * The MongoDB implementation lives in src/server/admin/mongo-repo.ts; tests use an in-memory one.
 */
import type { ProductStatus } from '../catalogue/constants';
import type { CategoryRecord, ProductRecord } from '../catalogue/dto';
import type { CategoryInput, ProductInput } from '../catalogue/schemas';
import type { StatusFilter, StockFilter } from './constants';

export type StockStatus = 'in_stock' | 'low_stock' | 'out_of_stock';

export type StoredProduct = ProductRecord & { createdAt: Date; updatedAt: Date };
export type StoredCategory = CategoryRecord & { visible: boolean; createdAt: Date; updatedAt: Date };

/** What the owner's API/UI sees. Built field by field (never spread from a record). */
export type AdminProduct = {
  id: string; slug: string; name: string; sku: string; description: string;
  categoryId: string; categoryName: string | null;
  occasions: ProductRecord['occasions'];
  pricePaise: number; comparePricePaise: number | null;
  stock: number; stockStatus: StockStatus; status: ProductStatus;
  featured: boolean; isNewArrival: boolean; customizable: boolean;
  variants: ProductRecord['variants']; details: ProductRecord['details'];
  images: { url: string; alt: string; publicId?: string }[];
  createdAt: string; updatedAt: string;
};

export type AdminCategory = {
  image?: CategoryRecord['image'];
  id: string; slug: string; name: string; description: string; order: number; visible: boolean;
  productCount: number; createdAt: string; updatedAt: string;
};

export type DashboardCounts = {
  totalProducts: number; published: number; draft: number; archived: number;
  /** Non-archived products with 1..LOW_STOCK_THRESHOLD units. */
  lowStock: number;
  /** Non-archived products with 0 units. */
  outOfStock: number;
  totalCategories: number;
};

export type AdminProductCriteria = {
  tokens: string[]; categoryId?: string; status?: StatusFilter; stock?: StockFilter; skip: number; limit: number;
};
export type AdminCategoryCriteria = { tokens: string[]; skip: number; limit: number };

export type CreateFailure = { ok: false; reason: 'slug_taken' | 'sku_taken' };

export interface AdminRepo {
  dashboardCounts(): Promise<DashboardCounts>;

  listProducts(c: AdminProductCriteria): Promise<{ items: StoredProduct[]; total: number }>;
  findProduct(id: string): Promise<StoredProduct | null>;
  createProduct(input: ProductInput): Promise<{ ok: true; product: StoredProduct } | CreateFailure>;
  updateProduct(id: string, input: ProductInput): Promise<{ ok: true; product: StoredProduct } | CreateFailure | { ok: false; reason: 'not_found' }>;
  /** Deletes only if the product is NOT published (atomic). Returns whether a document was removed. */
  deleteProductIfNotPublished(id: string): Promise<boolean>;
  /** Atomic absolute stock update; null when the product does not exist. */
  setStock(id: string, stock: number, expectedStock?: number): Promise<StoredProduct | null>;

  listCategories(c: AdminCategoryCriteria): Promise<{ items: StoredCategory[]; total: number }>;
  /** Every category (small collection) — used for name lookups and existence checks. */
  allCategories(): Promise<StoredCategory[]>;
  findCategory(id: string): Promise<StoredCategory | null>;
  createCategory(input: CategoryInput): Promise<{ ok: true; category: StoredCategory } | { ok: false; reason: 'slug_taken' }>;
  updateCategory(id: string, input: CategoryInput): Promise<{ ok: true; category: StoredCategory } | { ok: false; reason: 'slug_taken' | 'not_found' }>;
  /**
   * Category-deletion protocol (no multi-document transaction needed):
   *   1. beginCategoryDeletion  — atomic: stamps a lock on the category ('busy' if another deletion holds a live lock).
   *   2. countProductsInCategory — products created/moved into the category after this point are rolled back by
   *      the product service, because categoryAcceptsProducts() is false while the lock is live (or the category is gone).
   *   3. deleteLockedCategory   — removes the category only while the lock is held; otherwise releaseCategoryDeletion.
   */
  beginCategoryDeletion(id: string, now: Date): Promise<'locked' | 'busy' | 'not_found'>;
  releaseCategoryDeletion(id: string): Promise<void>;
  deleteLockedCategory(id: string): Promise<boolean>;
  /** True when the category exists and is not being deleted. Used before AND after every product write that assigns a category. */
  categoryAcceptsProducts(id: string, now: Date): Promise<boolean>;
  /** Roll back a product that was just created in a category that turned out to be deleting. */
  removeCreatedProduct(id: string): Promise<void>;
  /** Roll back a category move. */
  setProductCategory(id: string, categoryId: string): Promise<void>;

  /** Count all references for product cleanup, including hidden categories. */
  countProductsReferencingImage(publicId: string): Promise<number>;
  /**
   * MILESTONE 5 SEAM. True when any order item references this product. Milestone 4 has no orders, so the
   * MongoDB implementation returns false (order-history protection is NOT active yet); Milestone 5 replaces it
   * with a query on order items (which must snapshot name, SKU and price) and `deleteProduct` already refuses on true.
   */
  productReferencedByOrders(id: string): Promise<boolean>;
  /** Product count per category id (only categories that have products appear). */
  productCountsByCategory(): Promise<Record<string, number>>;
  countProductsInCategory(id: string): Promise<number>;
}
