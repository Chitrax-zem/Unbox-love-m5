/**
 * Server-side session record. Only SHA-256(token) is stored, never the token itself.
 * Expiry is ENFORCED IN APPLICATION CODE on every request; `purgeAt` merely lets MongoDB's TTL
 * monitor delete dead rows later (it can lag by minutes), so correctness never depends on it.
 *
 * STATUS (Milestone 3): not yet type-checked or run against real Mongoose types in the build workspace.
 */
import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';

const sessionSchema = new Schema(
  {
    userId: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    tokenHash: { type: String, required: true, minlength: 64, maxlength: 64 },
    lastSeenAt: { type: Date, required: true },
    expiresAt: { type: Date, required: true },
    revokedAt: { type: Date, default: null },
    purgeAt: { type: Date, required: true },
  },
  { timestamps: { createdAt: true, updatedAt: false } },
);
sessionSchema.index({ tokenHash: 1 }, { unique: true, name: 'token_hash_unique' });
sessionSchema.index({ userId: 1 }, { name: 'user_sessions' });
sessionSchema.index({ purgeAt: 1 }, { expireAfterSeconds: 0, name: 'purge_ttl' });

export type SessionDoc = InferSchemaType<typeof sessionSchema>;
export const Session: Model<SessionDoc> =
  (mongoose.models.Session as Model<SessionDoc> | undefined) ?? mongoose.model<SessionDoc>('Session', sessionSchema);
