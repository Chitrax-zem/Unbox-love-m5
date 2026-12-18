/**
 * MongoDB implementation of the public CatalogueRepo.
 *
 * It does NOT open the connection (the caller does: see ./index.ts), so integration tests and
 * scripts can use it with their own connection. Every query here is built from validated,
 * typed criteria; `status: 'published'` comes from `buildMatch`/`findPublished*` and cannot be
 * overridden by callers.
 *
 * STATUS (Milestone 2): not yet type-checked or run in the build workspace (mongoose could not
 * be installed). Verify with `npm run typecheck` and `npm run test:integration`.
 */
import { Types, type PipelineStage } from 'mongoose';
import type { CategoryRecord, ProductRecord } from '@/lib/catalogue/dto';
import { buildListPipeline, buildMatch, type ListPipelineStage, type ProductCriteria } from '@/lib/catalogue/filter';
import type { CatalogueRepo } from '@/lib/catalogue/service';
import { Category } from '../models/category';
import { Product } from '../models/product';

// Loosely typed on purpose: `lean()` documents are plain objects whose exact generic type differs
// between Mongoose versions; everything is normalised in the mappers below.
export type Lean = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const toObjectId = (id: string) => new Types.ObjectId(id);

/**
 * The single adapter between the framework-free pipeline builder and Mongoose.
 * `ListPipelineStage` is deliberately independent of Mongoose (so the builder stays pure and
 * unit-testable), and Mongoose's `PipelineStage` is a much wider union that TypeScript cannot
 * match structurally against it, hence the one explicit conversion. It is safe because the
 * builder only ever emits $match / $addFields / $sort / $skip / $limit, which its unit tests pin.
 */
const asMongoosePipeline = (stages: ListPipelineStage[]): PipelineStage[] => stages as unknown as PipelineStage[];

export function toCategory(d: Lean): CategoryRecord {
  return {
    id: String(d._id), slug: d.slug, name: d.name, description: d.description ?? '', order: d.order ?? 0,
    ...(d.image ? { image: { url: d.image.url, publicId: d.image.publicId, alt: d.image.alt ?? '' } } : {}),
  };
}

export function toProduct(d: Lean): ProductRecord {
  return {
    id: String(d._id),
    slug: d.slug,
    name: d.name,
    sku: d.sku,
    description: d.description,
    categoryId: String(d.categoryId),
    occasions: d.occasions ?? [],
    pricePaise: d.pricePaise,
    comparePricePaise: d.comparePricePaise ?? null,
    stock: d.stock ?? 0,
    status: d.status,
    featured: !!d.featured,
    isNewArrival: !!d.isNewArrival,
    customizable: !!d.customizable,
    variants: (d.variants ?? []).map((v: Lean) => ({ label: v.label, options: v.options ?? [] })),
    details: {
      materials: d.details?.materials ?? '', dimensions: d.details?.dimensions ?? '',
      contents: d.details?.contents ?? '', care: d.details?.care ?? '',
    },
    images: (d.images ?? []).map((i: Lean) => ({ url: i.url, alt: i.alt, publicId: i.publicId })),
  };
}

export const mongoCatalogueRepo: CatalogueRepo = {
  async listVisibleCategories() {
    const docs = await Category.find({ visible: true }).sort({ order: 1, name: 1 }).lean();
    return (docs as Lean[]).map(toCategory);
  },

  async listPublishedProducts(c: ProductCriteria) {
    const pipeline = asMongoosePipeline(buildListPipeline(c, toObjectId));
    const [docs, total] = await Promise.all([
      Product.aggregate(pipeline).collation({ locale: 'en', strength: 2 }), // case-insensitive name sort
      Product.countDocuments(buildMatch(c, toObjectId)),
    ]);
    return { items: (docs as Lean[]).map(toProduct), total };
  },

  async findPublishedProduct(key) {
    // `key.id` was validated as 24 hex characters and `key.slug` against the slug pattern by the service.
    // Object literals are written inline so `status` keeps the literal type 'published'
    // (a shared `filter` variable would widen it to `string`).
    const doc = 'id' in key
      ? await Product.findOne({ _id: toObjectId(key.id), status: 'published' }).lean()
      : await Product.findOne({ slug: key.slug, status: 'published' }).lean();
    return doc ? toProduct(doc as Lean) : null;
  },
};
