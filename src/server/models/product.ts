/**
 * Product model. All money is INTEGER PAISE. Stock is a non-negative integer; it is only ever
 * changed by atomic updates (Milestone 4/6), never by read-modify-write.
 *
 * The write gate is `productInputSchema` (src/lib/catalogue/schemas.ts). Cross-field rules
 * (compare price > price, published needs an image) live there; Mongoose enforces the per-field
 * ones again so a bug in a caller still cannot store a float price or negative stock.
 *
 * STATUS (Milestone 2): not yet type-checked or run against real Mongoose types in the build
 * workspace (npm blocked). Verify with `npm run typecheck`.
 */
import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { MAX_PRICE_PAISE, MAX_STOCK, OCCASIONS, PRODUCT_STATUSES } from '@/lib/catalogue/constants';
import { isWholeNumberOrUnset } from '@/lib/catalogue/money';
import { SLUG_RE } from '@/lib/catalogue/schemas';

const wholeNumber = { validator: Number.isInteger, message: '{PATH} must be a whole number' };
// Optional money field: Mongoose runs custom validators on `null` (unlike `undefined`), so this one tolerates "unset".
const optionalWholeNumber = { validator: isWholeNumberOrUnset, message: '{PATH} must be a whole number' };

const productSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 3, maxlength: 120 },
    slug: { type: String, required: true, unique: true, trim: true, lowercase: true, match: SLUG_RE, maxlength: 100 },
    sku: { type: String, required: true, unique: true, trim: true, uppercase: true, match: /^[A-Z0-9][A-Z0-9-]{2,29}$/ },
    description: { type: String, required: true, trim: true, minlength: 10, maxlength: 2000 },
    categoryId: { type: Schema.Types.ObjectId, ref: 'Category', required: true },
    occasions: { type: [{ type: String, enum: OCCASIONS }], default: [] },
    pricePaise: { type: Number, required: true, min: 1, max: MAX_PRICE_PAISE, validate: wholeNumber },
    comparePricePaise: { type: Number, default: null, min: 1, max: MAX_PRICE_PAISE, validate: optionalWholeNumber },
    stockLog: { type: [new Schema({ at: Date, reason: String, delta: Number, balance: Number }, { _id: false })], default: undefined, select: false },
    stock: { type: Number, required: true, default: 0, min: 0, max: MAX_STOCK, validate: wholeNumber },
    status: { type: String, enum: PRODUCT_STATUSES, default: 'draft', required: true },
    featured: { type: Boolean, default: false },
    // NOT called `isNew`: that is a reserved Mongoose document property. The public API still says `isNew`.
    isNewArrival: { type: Boolean, default: false },
    customizable: { type: Boolean, default: false },
    variants: {
      type: [new Schema({ label: { type: String, required: true, trim: true, maxlength: 40 }, options: { type: [{ type: String, trim: true, maxlength: 40 }], default: [] } }, { _id: false })],
      default: [],
    },
    details: {
      materials: { type: String, default: '', trim: true, maxlength: 300 },
      dimensions: { type: String, default: '', trim: true, maxlength: 300 },
      contents: { type: String, default: '', trim: true, maxlength: 300 },
      care: { type: String, default: '', trim: true, maxlength: 300 },
    },
    images: {
      type: [new Schema({
        url: { type: String, required: true, trim: true, maxlength: 500, match: /^https:\/\// },
        alt: { type: String, required: true, trim: true, maxlength: 200 },
        publicId: { type: String, trim: true, maxlength: 200 },
      }, { _id: false })],
      default: [],
    },
  },
  { timestamps: true },
);

// Indexes: unique slug/sku come from the field options above.
productSchema.index({ status: 1, categoryId: 1, pricePaise: 1 });
productSchema.index({ status: 1, featured: -1, createdAt: -1 });
productSchema.index({ occasions: 1, status: 1 });
// Lets the admin image-cleanup check ('does any other product still use this asset?') avoid a collection scan.
productSchema.index({ 'images.publicId': 1 });

export type ProductDoc = InferSchemaType<typeof productSchema>;

export const Product: Model<ProductDoc> =
  (mongoose.models.Product as Model<ProductDoc> | undefined) ?? mongoose.model<ProductDoc>('Product', productSchema);
