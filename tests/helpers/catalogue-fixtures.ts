/**
 * Test-only fixtures and an in-memory CatalogueRepo. Everything here is obviously fake
 * ("Fixture ...", "FIX-..."): none of it is, or may become, real inventory.
 */
import type { CategoryRecord, ProductRecord } from '../../src/lib/catalogue/dto';
import { buildSort, type ProductCriteria } from '../../src/lib/catalogue/filter';
import type { CatalogueRepo } from '../../src/lib/catalogue/service';

export const CAT_A = 'aaaaaaaaaaaaaaaaaaaaaaaa';
export const CAT_B = 'bbbbbbbbbbbbbbbbbbbbbbbb';
export const CAT_HIDDEN = 'cccccccccccccccccccccccc';

export const categories: (CategoryRecord & { visible: boolean })[] = [
  { id: CAT_A, slug: 'fixture-cat-a', name: 'Fixture Category A', description: '', order: 1, visible: true },
  { id: CAT_B, slug: 'fixture-cat-b', name: 'Fixture Category B', description: '', order: 2, visible: true },
  { id: CAT_HIDDEN, slug: 'fixture-hidden', name: 'Fixture Hidden', description: '', order: 3, visible: false },
];

let counter = 0;
export function product(over: Partial<ProductRecord> = {}): ProductRecord {
  counter += 1;
  const n = String(counter).padStart(3, '0');
  return {
    id: counter.toString(16).padStart(24, '0'),
    slug: `fixture-product-${n}`,
    name: `Fixture Product ${n}`,
    sku: `FIX-${n}`,
    description: 'Fixture description for tests only.',
    categoryId: CAT_A,
    occasions: [],
    pricePaise: 10000 + counter * 100,
    comparePricePaise: null,
    stock: 10,
    status: 'published',
    featured: false,
    isNewArrival: false,
    customizable: false,
    variants: [],
    details: { materials: '', dimensions: '', contents: '', care: '' },
    images: [{ url: 'https://example.com/fixture.jpg', alt: 'fixture', publicId: 'secret/public-id' }],
    ...over,
  };
}

/**
 * Honest in-memory implementation of the repo contract: published only, visible categories only,
 * same filter/sort semantics as the Mongo builders. `leaky: true` simulates a buggy repo that
 * returns every product, to prove the service never emits a non-public one.
 */
export function memoryRepo(products: ProductRecord[], opts: { leaky?: boolean } = {}): CatalogueRepo {
  const visibleIds = () => new Set(categories.filter((c) => c.visible).map((c) => c.id));
  return {
    async listVisibleCategories() {
      return categories.filter((c) => c.visible).map(({ visible: _v, ...c }) => c).sort((a, b) => a.order - b.order);
    },
    async listPublishedProducts(c: ProductCriteria) {
      const sortSpec = buildSort(c.sort);
      let list = products.filter((p) => opts.leaky || (p.status === 'published' && c.categoryIds.includes(p.categoryId)));
      if (!opts.leaky) list = list.filter((p) => visibleIds().has(p.categoryId));
      if (c.occasion) list = list.filter((p) => p.occasions.includes(c.occasion!));
      if (c.minPaise !== undefined) list = list.filter((p) => p.pricePaise >= c.minPaise!);
      if (c.maxPaise !== undefined) list = list.filter((p) => p.pricePaise <= c.maxPaise!);
      if (c.inStock) list = list.filter((p) => p.stock > 0);
      for (const t of c.tokens) {
        list = list.filter((p) => [p.name, p.description, ...p.occasions].some((s) => s.toLowerCase().includes(t)));
      }
      const val = (p: ProductRecord, k: string): number | string | boolean => {
        if (k === '_soldOut') return p.stock > 0 ? 0 : 1;
        if (k === '_id') return p.id;
        return (p as unknown as Record<string, number | string | boolean>)[k] ?? 0;
      };
      list = [...list].sort((a, b) => {
        for (const [k, dir] of Object.entries(sortSpec)) {
          const x = val(a, k), y = val(b, k);
          if (x < y) return -dir;
          if (x > y) return dir;
        }
        return 0;
      });
      return { items: list.slice(c.skip, c.skip + c.limit), total: list.length };
    },
    async findPublishedProduct(key) {
      const p = products.find((x) => ('id' in key ? x.id === key.id : x.slug === key.slug));
      return p && (opts.leaky || p.status === 'published') ? p : null;
    },
  };
}
