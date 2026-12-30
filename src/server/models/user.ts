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
import { OTP_MAX_FAILURES } from '@/lib/auth/verification/otp';

// A challenge belongs to a user. Never put a TTL index on the user document.
const emailOtpSchema = new Schema({
  issueId: { type: String, required: true, match: /^[a-f0-9]{48}$/ },
  codeHash: { type: String, required: true, match: /^[a-f0-9]{64}$/ },
  sentAt: { type: Date, required: true },
  expiresAt: { type: Date, required: true },
  failedAttempts: { type: Number, required: true, min: 0, max: OTP_MAX_FAILURES },
}, { _id: false, strict: 'throw' });

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: NAME_MIN, maxlength: NAME_MAX },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: EMAIL_MAX },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ROLES, default: 'customer', required: true, immutable: true },
    emailVerified: { type: Boolean, required: true, default: false },
    resetDigest: { type: String, select: false },
    resetExpires: { type: Date, select: false },
    otpSessionsFrom: { type: Date, default: null },
    emailVerifiedAt: { type: Date, default: null },
    // Only newly registered customers are explicitly enrolled; legacy missing fields remain false.
    contactVerificationRequired: { type: Boolean, default: false },
    emailOtp: { type: emailOtpSchema, select: false, default: undefined },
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