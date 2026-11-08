/**
 * Catalogue constants shared by validation, query building and the models.
 * Pure — no framework imports.
 */

/** Gifting occasions. Mirrors `UL.seed.occasions` in the preview; extend here when the owner adds one. */
export const OCCASIONS = ['birthday', 'diwali', 'navratri', 'friendship', 'anniversary'] as const;
export type Occasion = (typeof OCCASIONS)[number];

export const PRODUCT_STATUSES = ['draft', 'published', 'archived'] as const;
export type ProductStatus = (typeof PRODUCT_STATUSES)[number];

/** Sort names match the preview's shop dropdown. */
export const SORTS = ['featured', 'newest', 'price-asc', 'price-desc', 'name'] as const;
export type Sort = (typeof SORTS)[number];

/** All money is integer paise. ₹10,00,000 is a sanity ceiling, not a business rule. */
export const MAX_PRICE_PAISE = 100_000_000;
export const MAX_STOCK = 9999; // same cap as the preview's admin form

/** Same value as `UL.config.lowStockThreshold` in the preview. */
export const LOW_STOCK_THRESHOLD = 3;

export const DEFAULT_PAGE_SIZE = 12;
export const MAX_PAGE_SIZE = 48;
export const MAX_PAGE = 1000;
export const MAX_SEARCH_LENGTH = 80;
export const MAX_SEARCH_WORDS = 5;
export const MAX_IMAGES = 8;
