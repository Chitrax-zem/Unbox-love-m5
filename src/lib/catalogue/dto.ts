/**
 * Internal records (what the repository returns) and the PUBLIC shapes (what the API returns).
 * Public shapes are built field by field — never by spreading a record — so a field added to the
 * model later (cost price, supplier, internal notes...) cannot leak by accident.
 *
 * Deliberately NOT public: sku, status, categoryId, exact stock above the low-stock threshold,
 * timestamps, Cloudinary public ids.
 */
import { LOW_STOCK_THRESHOLD, type Occasion, type ProductStatus } from './constants';

export type CategoryImage = { url: string; publicId: string; alt: string };
export type CategoryRecord = { image?: CategoryImage | null; id: string; slug: string; name: string; description: string; order: number };

export type ProductRecord = {
  id: string;
  slug: string;
  name: string;
  sku: string;
  description: string;
  categoryId: string;
  occasions: Occasion[];
  pricePaise: number;
  comparePricePaise: number | null;
  stock: number;
  status: ProductStatus;
  featured: boolean;
  isNewArrival: boolean;
  customizable: boolean;
  variants: { label: string; options: string[] }[];
  details: { materials: string; dimensions: string; contents: string; care: string };
  images: { url: string; alt: string; publicId?: string }[];
};

export type PublicCategory = { image?: { url: string; alt: string }; slug: string; name: string; description: string; order: number };

export type PublicProduct = {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: { slug: string; name: string };
  occasions: Occasion[];
  pricePaise: number;
  comparePricePaise: number | null;
  availability: 'in_stock' | 'low_stock' | 'sold_out';
  /** Units left, only when at or below the low-stock threshold; otherwise null. */
  stockLeft: number | null;
  featured: boolean;
  isNew: boolean;
  customizable: boolean;
  variants: { label: string; options: string[] }[];
  details: { materials: string; dimensions: string; contents: string; care: string };
  images: { url: string; alt: string }[];
};

// Match the storefront exclusion before generating public API and social previews.
// Only this upload version is unrelated. A replacement can reuse the same public ID.
const unrelatedUpload = '/v1793977373/unbox-love/products/zufah2xzem7h8amo6cob.jpg';
export function isStorePhoto(image: { url: string }): boolean {
  return !!image.url?.trim() && !image.url.split(/[?#]/)[0].trim().endsWith(unrelatedUpload);
}

export function toPublicCategory(c: CategoryRecord): PublicCategory {
  return {
    slug: c.slug, name: c.name, description: c.description, order: c.order,
    ...(c.image && isStorePhoto(c.image) ? { image: { url: c.image.url, alt: c.image.alt?.trim() || c.name } } : {}),
  };
}

export function toPublicProduct(p: ProductRecord, category: Pick<CategoryRecord, 'slug' | 'name'>): PublicProduct {
  const sold = p.stock <= 0;
  const low = !sold && p.stock <= LOW_STOCK_THRESHOLD;
  return {
    id: p.id,
    slug: p.slug,
    name: p.name,
    description: p.description,
    category: { slug: category.slug, name: category.name },
    occasions: [...p.occasions],
    pricePaise: p.pricePaise,
    comparePricePaise: p.comparePricePaise,
    availability: sold ? 'sold_out' : low ? 'low_stock' : 'in_stock',
    stockLeft: low ? p.stock : null,
    featured: p.featured,
    isNew: p.isNewArrival,
    customizable: p.customizable,
    variants: p.variants.map((v) => ({ label: v.label, options: [...v.options] })),
    details: {
      materials: p.details.materials, dimensions: p.details.dimensions,
      contents: p.details.contents, care: p.details.care,
    },
    images: p.images.filter(isStorePhoto).map((i) => ({ url: i.url, alt: i.alt })),
  };
}
