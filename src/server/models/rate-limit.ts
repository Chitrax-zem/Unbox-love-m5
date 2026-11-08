/**
 * Shared fixed-window rate-limit counters. One document per (hashed key, window); `_id` encodes both,
 * so concurrent increments from any number of serverless instances hit the same atomic upsert.
 * Keys are SHA-256 hashes: no raw IP addresses or emails are stored.
 *
 * STATUS (Milestone 3): not yet type-checked or run against real Mongoose types in the build workspace.
 */
import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const rateLimitSchema = new Schema(
  {
    _id: { type: String, required: true },
    count: { type: Number, required: true, default: 0 },
    expiresAt: { type: Date, required: true },
  },
  { versionKey: false },
);
rateLimitSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0, name: 'rate_ttl' });

export type RateLimitDoc = InferSchemaType<typeof rateLimitSchema>;
export const RateLimitCounter: Model<RateLimitDoc> =
  (mongoose.models.RateLimitCounter as Model<RateLimitDoc> | undefined) ??
  mongoose.model<RateLimitDoc>('RateLimitCounter', rateLimitSchema);
