/**
 * Cart: one document per customer holding ONLY product ids and quantities (never a price). `version`
 * increases on every change; checkout carries the version it priced, so a concurrent change or a second
 * checkout of the same cart is refused inside the order transaction.
 *
 * STATUS (Milestone 5): not yet type-checked or run against real Mongoose types in the build workspace.
 */
import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { MAX_LINE_QTY } from '@/lib/shop/constants';

const cartSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    items: {
      type: [new Schema({
        productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
        quantity: { type: Number, required: true, min: 1, max: MAX_LINE_QTY, validate: { validator: Number.isInteger, message: '{PATH} must be a whole number' } },
      }, { _id: false })],
      default: [],
    },
    version: { type: Number, default: 0 },
  },
  { timestamps: true },
);
cartSchema.index({ userId: 1 }, { unique: true, name: 'cart_user_unique' });

export type CartDoc = InferSchemaType<typeof cartSchema>;
export const Cart: Model<CartDoc> = (mongoose.models.Cart as Model<CartDoc> | undefined) ?? mongoose.model<CartDoc>('Cart', cartSchema);
