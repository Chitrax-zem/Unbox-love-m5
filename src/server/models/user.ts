/**
 * User model.
 *  - `email` holds the NORMALISED (trimmed, lower-case) address and carries the unique index.
 *  - `passwordHash` is `select: false`: it is only loaded when a query asks for it explicitly.
 *  - `role` defaults to 'customer' and is `immutable`: Mongoose refuses to change it after creation,
 *    so no update path can promote an account. The owner is created only by the provisioning script.
 *  - A PARTIAL UNIQUE index on role='owner' makes "at most one owner" a database guarantee, which is
 *    what makes concurrent provisioning safe.
 *
 * STATUS (Milestone 3): not yet type-checked or run against real Mongoose types in the build workspace.
 */
import mongoose, { Schema, type InferSchemaType, type Model } from 'mongoose';
import { EMAIL_MAX, NAME_MAX, NAME_MIN, ROLES } from '@/lib/auth/constants';

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: NAME_MIN, maxlength: NAME_MAX },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: EMAIL_MAX },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ROLES, default: 'customer', required: true, immutable: true },
    emailVerified: { type: Boolean, required: true, default: false },
    emailVerifiedAt: { type: Date, default: null },
    // Only newly registered customers are explicitly enrolled; legacy missing fields remain false.
    contactVerificationRequired: { type: Boolean, default: false },
    emailVerificationTokenHash: { type: String, default: null, select: false },
    emailVerificationExpiresAt: { type: Date, default: null, select: false },
    emailVerificationSentAt: { type: Date, default: null, select: false },
  },
  { timestamps: true },
);
userSchema.index({ email: 1 }, { unique: true, name: 'email_unique' });
userSchema.index({ emailVerificationTokenHash: 1 }, { partialFilterExpression: { emailVerificationTokenHash: { $type: 'string' } }, name: 'email_verification_token_hash' });
userSchema.index({ role: 1 }, { unique: true, partialFilterExpression: { role: 'owner' }, name: 'one_owner' });

export type UserDoc = InferSchemaType<typeof userSchema>;
export const User: Model<UserDoc> =
  (mongoose.models.User as Model<UserDoc> | undefined) ?? mongoose.model<UserDoc>('User', userSchema);