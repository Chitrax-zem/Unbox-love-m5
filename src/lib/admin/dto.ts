/** Owner-facing shapes, built field by field (never by spreading a stored record). */
import { LOW_STOCK_THRESHOLD } from '../catalogue/constants';
import type { AdminCategory, AdminProduct, StockStatus, StoredCategory, StoredProduct } from './types';

export function stockStatusOf(stock: number): StockStatus {
  if (stock <= 0) return 'out_of_stock';
  return stock <= LOW_STOCK_THRESHOLD ? 'low_stock' : 'in_stock';
}

export function toAdminProduct(p: StoredProduct, categoryName: string | null): AdminProduct {
  return {
    id: p.id, slug: p.slug, name: p.name, sku: p.sku, description: p.description,
    categoryId: p.categoryId, categoryName,
    occasions: [...p.occasions],
    pricePaise: p.pricePaise, comparePricePaise: p.comparePricePaise,
    stock: p.stock, stockStatus: stockStatusOf(p.stock), status: p.status,
    featured: p.featured, isNewArrival: p.isNewArrival, customizable: p.customizable,
    variants: p.variants.map((v) => ({ label: v.label, options: [...v.options] })),
    details: { materials: p.details.materials, dimensions: p.details.dimensions, contents: p.details.contents, care: p.details.care },
    images: p.images.map((i) => (i.publicId ? { url: i.url, alt: i.alt, publicId: i.publicId } : { url: i.url, alt: i.alt })),
    createdAt: p.createdAt.toISOString(), updatedAt: p.updatedAt.toISOString(),
  };
}

export function toAdminCategory(c: StoredCategory, productCount: number): AdminCategory {
  return {
    id: c.id, slug: c.slug, name: c.name, description: c.description, order: c.order, visible: c.visible,
    ...(c.image ? { image: { url: c.image.url, alt: c.image.alt, publicId: c.image.publicId } } : {}),
    productCount, createdAt: c.createdAt.toISOString(), updatedAt: c.updatedAt.toISOString(),
  };
}
