/**
 * A payment problem that needs a human: an amount/currency/id mismatch, a payment for an unknown order, a payment that arrived after
 * the stock was gone (refund needed), a second payment for one order, an expired order whose stock could not be restored.
 * `dedupeKey` makes the same problem a single row (repeats only bump `occurrences`). Rows are never deleted by the app.
 *
 * STATUS: not yet type-checked or run against real Mongoose types in the build workspace.
 */
import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { PAYMENT_ISSUE_KINDS } from '@/lib/shop/types';

const paymentIssueSchema = new Schema(
  {
    dedupeKey: { type: String, required: true, maxlength: 200 },
    kind: { type: String, enum: PAYMENT_ISSUE_KINDS, required: true },
    status: { type: String, enum: ['open', 'resolved'], default: 'open', required: true },
    source: { type: String, enum: ['checkout', 'webhook', 'reconcile', 'expiry'], required: true },
    orderId: { type: Schema.Types.ObjectId, default: null },
    orderNumber: { type: String, default: null },
    razorpayOrderId: { type: String, default: null },
    razorpayPaymentId: { type: String, default: null },
    expectedAmountPaise: { type: Number, default: null },
    actualAmountPaise: { type: Number, default: null },
    currency: { type: String, default: null },
    detail: { type: String, default: '', maxlength: 300 },
    occurrences: { type: Number, default: 1 },
    lastSeenAt: { type: Date, required: true },
    resolvedAt: { type: Date, default: null },
    resolvedNote: { type: String, default: '', maxlength: 300 },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
paymentIssueSchema.index({ dedupeKey: 1 }, { unique: true, name: 'payment_issue_unique' });
paymentIssueSchema.index({ status: 1, lastSeenAt: -1 }, { name: 'payment_issue_status' });

export type PaymentIssueDoc = InferSchemaType<typeof paymentIssueSchema>;
export const PaymentIssue: Model<PaymentIssueDoc> =
  (mongoose.models.PaymentIssue as Model<PaymentIssueDoc> | undefined) ?? mongoose.model<PaymentIssueDoc>('PaymentIssue', paymentIssueSchema);
