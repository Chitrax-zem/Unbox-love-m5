/**
 * Verifies the catalogue indexes the admin writes rely on. The app runs with autoIndex OFF in
 * production, so it checks (never creates) them: without the unique slug/SKU indexes the owner
 * could silently create duplicates. Create them with:  npm run db:indexes
 *
 * STATUS (Milestone 4): not yet type-checked or run in the build workspace.
 */
import { Category } from '../models/category';
import { Product } from '../models/product';

type IndexInfo = { key?: Record<string, unknown>; unique?: boolean };
const hasUnique = (list: IndexInfo[], field: string) => list.some((i) => i.unique && i.key?.[field] === 1 && Object.keys(i.key).length === 1);

/** Names of required indexes that are missing (empty array = all present). */
export async function findMissingCatalogueIndexes(): Promise<string[]> {
  const [products, categories] = await Promise.all([
    Product.collection.indexes() as Promise<IndexInfo[]>,
    Category.collection.indexes() as Promise<IndexInfo[]>,
  ]);
  const missing: string[] = [];
  if (!hasUnique(products, 'slug')) missing.push('products.slug (unique)');
  if (!hasUnique(products, 'sku')) missing.push('products.sku (unique)');
  if (!hasUnique(categories, 'slug')) missing.push('categories.slug (unique)');
  return missing;
}
