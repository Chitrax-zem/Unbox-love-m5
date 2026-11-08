/**
 * Webhook de-duplication. `eventId` is Razorpay's event id (or a hash of the raw body when the header is
 * missing). `processed` flips to true only after the event was fully applied, so an event whose processing
 * crashed is applied again on Razorpay's retry (every step is idempotent). Old rows expire after 90 days.
 *
 * STATUS (Milestone 5): not yet type-checked or run against real Mongoose types in the build workspace.
 */
import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const paymentEventSchema = new Schema(
  {
    eventId: { type: String, required: true, maxlength: 100 },
    type: { type: String, required: true, maxlength: 60 },
    processed: { type: Boolean, default: false },
    /** Processing lease: while in the future, one delivery is working on this event. An expired lease may be taken over. */
    leaseUntil: { type: Date, default: null },
    claimToken: { type: String, default: null },
    attempts: { type: Number, default: 0 },
    processedAt: { type: Date, default: null },
    receivedAt: { type: Date, required: true },
  },
  { timestamps: false },
);
paymentEventSchema.index({ eventId: 1 }, { unique: true, name: 'payment_event_unique' });
paymentEventSchema.index({ receivedAt: 1 }, { expireAfterSeconds: 90 * 24 * 60 * 60, name: 'payment_event_ttl' });

export type PaymentEventDoc = InferSchemaType<typeof paymentEventSchema>;
export const PaymentEvent: Model<PaymentEventDoc> =
  (mongoose.models.PaymentEvent as Model<PaymentEventDoc> | undefined) ?? mongoose.model<PaymentEventDoc>('PaymentEvent', paymentEventSchema);
