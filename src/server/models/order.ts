/**
 * Order. Items are IMMUTABLE SNAPSHOTS (product id, name, SKU, image, quantity, unit price in integer paise):
 * later product edits, archival or deletion never change an order. `status`, `paymentStatus` and `stockState`
 * are only ever changed by conditional atomic updates in src/server/shop/mongo-repo.ts.
 *
 * Indexes that the guarantees depend on (create them with `npm run db:indexes`):
 *   - orderNumber (unique)                       - human reference, collisions are retried
 *   - userId + idempotencyKey (unique)           - the same checkout attempt can never create two orders
 *   - razorpayOrderId (unique, only when a string)
 *   - items.productId                            - "is this product in any order?" (blocks permanent deletion)
 *   - status + stockState + reservationExpiresAt - the expiry worker's scan
 *
 * STATUS (Milestone 5): not yet type-checked or run against real Mongoose types in the build workspace.
 */
import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { ORDER_STATUSES, PAYMENT_STATUSES, STOCK_STATES } from '@/lib/shop/constants';

const whole = { validator: Number.isInteger, message: '{PATH} must be a whole number' };
const imageSchema = new Schema({ url: { type: String, required: true }, alt: { type: String, default: '' } }, { _id: false });

const orderSchema = new Schema(
  {
    orderNumber: { type: String, required: true, trim: true, maxlength: 20 },
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    idempotencyKey: { type: String, required: true, maxlength: 64 },
    items: {
      type: [new Schema({
        productId: { type: Schema.Types.ObjectId, ref: 'Product', required: true },
        name: { type: String, required: true },
        sku: { type: String, required: true },
        image: { type: imageSchema, default: null },
        quantity: { type: Number, required: true, min: 1, validate: whole },
        unitPricePaise: { type: Number, required: true, min: 0, validate: whole },
        lineTotalPaise: { type: Number, required: true, min: 0, validate: whole },
      }, { _id: false })],
      validate: { validator: (v: unknown[]) => Array.isArray(v) && v.length > 0, message: 'an order needs at least one item' },
    },
    gift: { type: new Schema({
      recipient: { type: String, required: true, maxlength: 60 },
      sender: { type: String, default: '', maxlength: 60 },
      message: { type: String, default: '', maxlength: 240 },
      wrap: { type: String, enum: ['standard', 'ribbon', 'kraft'], required: true },
      surprise: { type: Boolean, required: true },
      hidePrices: { type: Boolean, required: true },
    }, { _id: false, strict: 'throw' }), default: undefined, immutable: true },
    coupon: { type: new Schema({
      code: { type: String, required: true }, firstOnly: { type: Boolean, required: true },
      limit: { type: Number, required: true, min: 1, validate: whole },
      productOffPaise: { type: Number, required: true, min: 0, validate: whole },
      shippingOffPaise: { type: Number, required: true, min: 0, validate: whole },
    }, { _id: false }), default: undefined },
    subtotalPaise: { type: Number, required: true, min: 0, validate: whole },
    shippingPaise: { type: Number, required: true, min: 0, validate: whole },
    totalPaise: { type: Number, required: true, min: 0, validate: whole },
    shipment: {
      type: new Schema({ carrier: { type: String, required: true }, waybill: { type: String, required: true } }, { _id: false }),
      default: undefined,
    },
    customer: {
      name: { type: String, required: true }, phone: { type: String, required: true }, email: { type: String, required: true },
    },
    address: {
      line1: { type: String, required: true }, line2: { type: String, default: '' }, city: { type: String, required: true },
      state: { type: String, required: true }, pincode: { type: String, required: true },
    },
    status: { type: String, enum: ORDER_STATUSES, default: 'pending_payment', required: true },
    paymentStatus: { type: String, enum: PAYMENT_STATUSES, default: 'pending', required: true },
    stockState: { type: String, enum: STOCK_STATES, default: 'reserved', required: true },
    reservationExpiresAt: { type: Date, required: true },
    razorpayOrderId: { type: String, default: null },
    razorpayPaymentId: { type: String, default: null },
    paymentInitAt: { type: Date, default: null },
    paymentInitAmbiguous: { type: Boolean, default: false },
    paidAt: { type: Date, default: null },
    refundRequired: { type: Boolean, default: false },
    restockStatus: { type: String, enum: ['not_required', 'pending_approval', 'restocked'], default: 'not_required', required: true },
    refundStatus: { type: String, enum: ['not_required', 'pending', 'refunded'], default: 'not_required', required: true },
    restockApprovedAt: { type: Date, default: null },
    restockApprovedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    restockNote: { type: String, default: '' },
    refundRecordedAt: { type: Date, default: null },
    refundRecordedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    refundReference: { type: String, default: null, maxlength: 100 },
    refundNote: { type: String, default: '' },
    history: {
      type: [new Schema({
        status: { type: String, enum: ORDER_STATUSES, required: true },
        at: { type: Date, required: true },
        by: { type: String, enum: ['customer', 'system', 'payment', 'owner'], required: true },
        note: { type: String, default: '' },
      }, { _id: false })],
      default: [],
    },
  },
  { timestamps: true },
);
orderSchema.index({ orderNumber: 1 }, { unique: true, name: 'order_number_unique' });
orderSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true, name: 'order_idempotency_unique' });
orderSchema.index({ razorpayOrderId: 1 }, { unique: true, partialFilterExpression: { razorpayOrderId: { $type: 'string' } }, name: 'order_razorpay_unique' });
orderSchema.index({ 'items.productId': 1 }, { name: 'order_items_product' });
orderSchema.index({ userId: 1, createdAt: -1 }, { name: 'order_user_recent' });
orderSchema.index({ status: 1, stockState: 1, reservationExpiresAt: 1 }, { name: 'order_expiry_scan' });
orderSchema.index({ createdAt: -1 }, { name: 'order_recent' });

export type OrderDoc = InferSchemaType<typeof orderSchema>;
export const Order: Model<OrderDoc> = (mongoose.models.Order as Model<OrderDoc> | undefined) ?? mongoose.model<OrderDoc>('Order', orderSchema);
