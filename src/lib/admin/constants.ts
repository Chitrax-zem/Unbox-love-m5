/** Admin-dashboard constants. Pure — no framework imports. */

/** Cloudinary folder every product image must live in (also enforced when saving a product). */
export const CLOUDINARY_FOLDER = 'unbox-love/products';

/** Serverless request bodies are capped (~4.5 MB on Vercel), so uploads stay safely below that. */
export const MAX_UPLOAD_BYTES = 4 * 1024 * 1024;
/** Multipart framing overhead allowed on top of the file itself. */
export const MULTIPART_OVERHEAD_BYTES = 64 * 1024;
/** Real image types accepted (checked from the file's own bytes, never from the client-declared type). SVG is excluded on purpose. */
export const ALLOWED_IMAGE_TYPES = ['image/jpeg', 'image/png', 'image/webp'] as const;
export type AllowedImageType = (typeof ALLOWED_IMAGE_TYPES)[number];
export const CLOUDINARY_ALLOWED_FORMATS = 'jpg,png,webp';

/** Product/category JSON bodies (descriptions up to 2000 chars + 8 images fit comfortably). */
export const MAX_ADMIN_BODY_BYTES = 64 * 1024;

export const ADMIN_DEFAULT_PAGE_SIZE = 20;
export const ADMIN_MAX_PAGE_SIZE = 50;

export const STOCK_FILTERS = ['in', 'low', 'out', 'restock'] as const;
export type StockFilter = (typeof STOCK_FILTERS)[number];

/** List filter values: a real status, or `active` = everything that is not archived (used by the dashboard cards). */
export const STATUS_FILTERS = ['draft', 'published', 'archived', 'active'] as const;
export type StatusFilter = (typeof STATUS_FILTERS)[number];

/**
 * Category deletion takes a short-lived "deleting" lock (see service.deleteCategory). A lock older than
 * this is treated as abandoned (a crashed request), so a category can never be stuck forever.
 */
export const CATEGORY_LOCK_TTL_MS = 30_000;
