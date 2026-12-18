/**
 * Category model. Mongoose is the second line of defence; the write gate is
 * `categoryInputSchema` in src/lib/catalogue/schemas.ts (used by admin CRUD in Milestone 4).
 *
 * STATUS (Milestone 2): not yet type-checked or run against real Mongoose types in the build
 * workspace (npm blocked). Verify with `npm run typecheck`.
 */
import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { SLUG_RE } from '@/lib/catalogue/schemas';

const categoryImageSchema = new Schema({
  url: { type: String, required: true, maxlength: 500, match: /^https:\/\/res\.cloudinary\.com\// },
  publicId: { type: String, required: true, maxlength: 200 },
  alt: { type: String, default: '', trim: true, maxlength: 200 },
}, { _id: false, strict: 'throw' });

const categorySchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    slug: { type: String, required: true, unique: true, trim: true, lowercase: true, match: SLUG_RE, maxlength: 100 },
    description: { type: String, default: '', trim: true, maxlength: 300 },
    image: { type: categoryImageSchema, default: null },
    visible: { type: Boolean, default: true },
    /** Set while an owner deletion of this category is in flight (see AdminRepo / service.deleteCategory). Stale locks expire. */
    deleteLockedAt: { type: Date, default: null },
    order: { type: Number, default: 0, min: 0, max: 9999, validate: { validator: Number.isInteger, message: 'order must be a whole number' } },
  },
  { timestamps: true },
);
categorySchema.index({ visible: 1, order: 1, name: 1 });

export type CategoryDoc = InferSchemaType<typeof categorySchema>;

export const Category: Model<CategoryDoc> =
  (mongoose.models.Category as Model<CategoryDoc> | undefined) ?? mongoose.model<CategoryDoc>('Category', categorySchema);
