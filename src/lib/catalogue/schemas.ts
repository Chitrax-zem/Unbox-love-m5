/**
 * Zod schemas for catalogue data. Pure — usable from route handlers, services, scripts and tests.
 *
 *  - `productInputSchema` / `categoryInputSchema` are the WRITE gate. Nothing is built on them in
 *    Milestone 2 (admin CRUD is Milestone 4), but the models and tests already use them so the
 *    rules exist in exactly one place.
 *  - Money is integer paise; floats are rejected, not rounded.
 *  - Error reasons are fixed strings; they never echo the submitted value.
 */
import { z } from 'zod/v4';
import {
  MAX_IMAGES, MAX_PRICE_PAISE, MAX_STOCK, OCCASIONS, PRODUCT_STATUSES,
} from './constants';

export const SLUG_RE = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const OBJECT_ID_RE = /^[0-9a-f]{24}$/i;
export const isObjectIdString = (s: string): boolean => OBJECT_ID_RE.test(s);

export type Problem = { field: string; reason: string };

/** Turn zod issues into `{field, reason}` with fixed wording (never the submitted value). */
export function problemsFrom(error: z.ZodError): Problem[] {
  return error.issues.map((issue) => {
    const field = issue.path.length ? issue.path.join('.') : '(root)';
    let reason: string;
    if (issue.code === 'unrecognized_keys') reason = 'is not an allowed field';
    else if (issue.code === 'invalid_type') reason = 'is required or has the wrong type';
    else reason = issue.message;
    return { field, reason };
  });
}

// ---------- building blocks ----------

export const slugSchema = z
  .string('must be text')
  .trim()
  .min(2, 'must be 2-100 characters')
  .max(100, 'must be 2-100 characters')
  .regex(SLUG_RE, 'may only contain lowercase letters, numbers and single dashes')
  // a 24-hex slug would be ambiguous with an id in GET /api/products/:idOrSlug
  .refine((s) => !isObjectIdString(s), 'must not look like a database id');

export const objectIdSchema = z.string('must be text').regex(OBJECT_ID_RE, 'must be a valid id');

const paiseSchema = z
  .number('must be a number')
  .int('must be a whole number of paise (no decimals)')
  .min(1, 'must be at least 1 paise')
  .max(MAX_PRICE_PAISE, 'is above the allowed maximum');

const imageSchema = z
  .object({
    url: z
      .string('must be text')
      .trim()
      .max(500, 'is too long')
      .refine((v) => {
        try { return new URL(v).protocol === 'https:'; } catch { return false; }
      }, 'must be an https URL'),
    alt: z.string('must be text').trim().min(1, 'alt text is required').max(200, 'is too long'),
    /** Cloudinary public id, filled in by the upload flow in Milestone 4. */
    publicId: z.string().trim().max(200, 'is too long').optional(),
  })
  .strict();

const shortText = (max: number) => z.string('must be text').trim().max(max, `must be at most ${max} characters`);

// ---------- category ----------

const categoryImageSchema = imageSchema.extend({
  publicId: z.string().trim().min(1).max(200),
  alt: shortText(200).default(''),
});

export const categoryInputSchema = z
  .object({
    name: z.string('must be text').trim().min(2, 'must be 2-80 characters').max(80, 'must be 2-80 characters'),
    slug: slugSchema,
    description: shortText(300).default(''),
    image: categoryImageSchema.nullable().optional(),
    visible: z.boolean('must be true or false').default(true),
    order: z.number('must be a number').int('must be a whole number').min(0, 'must be 0-9999').max(9999, 'must be 0-9999').default(0),
  })
  .strict();
export type CategoryInput = z.infer<typeof categoryInputSchema>;

// ---------- product ----------

export const productInputSchema = z
  .object({
    name: z.string('must be text').trim().min(3, 'must be 3-120 characters').max(120, 'must be 3-120 characters'),
    slug: slugSchema,
    sku: z
      .string('must be text')
      .trim()
      .toUpperCase()
      .regex(/^[A-Z0-9][A-Z0-9-]{2,29}$/, 'must be 3-30 letters, numbers or dashes'),
    description: z.string('must be text').trim().min(10, 'must be 10-2000 characters').max(2000, 'must be 10-2000 characters'),
    categoryId: objectIdSchema,
    occasions: z
      .array(z.enum(OCCASIONS, 'is not a known occasion'), 'must be a list')
      .max(OCCASIONS.length, 'has too many entries')
      .default([])
      .refine((a) => new Set(a).size === a.length, 'must not repeat an occasion'),
    pricePaise: paiseSchema,
    comparePricePaise: paiseSchema.nullable().default(null),
    stock: z.number('must be a number').int('must be a whole number').min(0, 'cannot be negative').max(MAX_STOCK, `must be at most ${MAX_STOCK}`),
    status: z.enum(PRODUCT_STATUSES, 'must be draft, published or archived').default('draft'),
    featured: z.boolean('must be true or false').default(false),
    /** Stored as `isNewArrival` because `isNew` is a reserved Mongoose property; the public API exposes it as `isNew`. */
    isNewArrival: z.boolean('must be true or false').default(false),
    customizable: z.boolean('must be true or false').default(false),
    variants: z
      .array(
        z.object({
          label: z.string().trim().min(1, 'is required').max(40, 'is too long'),
          options: z.array(z.string().trim().min(1, 'is required').max(40, 'is too long')).min(1, 'needs at least one option').max(20, 'has too many options'),
        }).strict(),
        'must be a list',
      )
      .max(5, 'has too many variants')
      .default([]),
    details: z
      .object({
        materials: shortText(300).default(''),
        dimensions: shortText(300).default(''),
        contents: shortText(300).default(''),
        care: shortText(300).default(''),
      })
      .strict()
      .default({ materials: '', dimensions: '', contents: '', care: '' }),
    images: z.array(imageSchema, 'must be a list').max(MAX_IMAGES, `at most ${MAX_IMAGES} images`).default([]),
  })
  .strict()
  .superRefine((p, ctx) => {
    if (p.comparePricePaise !== null && p.comparePricePaise <= p.pricePaise) {
      ctx.addIssue({ code: 'custom', path: ['comparePricePaise'], message: 'must be higher than the selling price' });
    }
    if (p.status === 'published' && p.images.length === 0) {
      ctx.addIssue({ code: 'custom', path: ['images'], message: 'a published product needs at least one image' });
    }
  });
export type ProductInput = z.infer<typeof productInputSchema>;

/** Validate untrusted product data. */
export function parseProductInput(data: unknown): { ok: true; value: ProductInput } | { ok: false; problems: Problem[] } {
  const r = productInputSchema.safeParse(data);
  return r.success ? { ok: true, value: r.data } : { ok: false, problems: problemsFrom(r.error) };
}

export function parseCategoryInput(data: unknown): { ok: true; value: CategoryInput } | { ok: false; problems: Problem[] } {
  const r = categoryInputSchema.safeParse(data);
  return r.success ? { ok: true, value: r.data } : { ok: false, problems: problemsFrom(r.error) };
}
