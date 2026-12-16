import { Types } from 'mongoose';
import type { EmailVerificationRepo } from '@/lib/auth/verification/types';
import { User } from '../models/user';

type Lean = { _id: Types.ObjectId; email: string; emailVerified?: boolean; emailVerificationSentAt?: Date | null };
const idOf = (id: string) => /^[0-9a-f]{24}$/i.test(id) ? new Types.ObjectId(id) : null;

/** All token state is embedded in one User document, allowing atomic single-document consume without transactions. */
export const mongoEmailVerificationRepo: EmailVerificationRepo = {
  async getState(userId) {
    const id = idOf(userId); if (!id) return null;
    const d = await User.findOne({ _id: id, role: 'customer' }).select('+emailVerificationSentAt').lean() as Lean | null;
    return d ? { userId: String(d._id), email: d.email, emailVerified: d.emailVerified === true, sentAt: d.emailVerificationSentAt ?? null } : null;
  },
  async issueToken({ userId, tokenHash, now, expiresAt, cooldownMs }) {
    const id = idOf(userId); if (!id) return { ok: false, reason: 'not_found' };
    const base = { _id: id, role: 'customer' as const, emailVerified: { $ne: true } };
    const eligible = await User.updateOne({ ...base, $or: [{ emailVerificationSentAt: null }, { emailVerificationSentAt: { $exists: false } }, { emailVerificationSentAt: { $lte: new Date(now.getTime() - cooldownMs) } }] }, { $set: { emailVerificationTokenHash: tokenHash, emailVerificationExpiresAt: expiresAt, emailVerificationSentAt: now } });
    if (eligible.modifiedCount === 1) return { ok: true };
    const exists = await User.exists({ _id: id, role: 'customer' });
    if (!exists) return { ok: false, reason: 'not_found' };
    const current = await User.findById(id).select('emailVerified').lean() as { emailVerified?: boolean } | null;
    if (current?.emailVerified === true) return { ok: false, reason: 'already_verified' };
    return { ok: false, reason: 'cooldown' };
  },
  async discardToken(userId, tokenHash) {
    const id = idOf(userId); if (!id) return;
    await User.updateOne({ _id: id, emailVerificationTokenHash: tokenHash }, { $unset: { emailVerificationTokenHash: 1, emailVerificationExpiresAt: 1, emailVerificationSentAt: 1 } });
  },
  async consumeToken({ tokenHash, now }) {
    const d = await User.findOneAndUpdate({ role: 'customer', emailVerified: { $ne: true }, emailVerificationTokenHash: tokenHash, emailVerificationExpiresAt: { $gt: now } }, { $set: { emailVerified: true, emailVerifiedAt: now }, $unset: { emailVerificationTokenHash: 1, emailVerificationExpiresAt: 1, emailVerificationSentAt: 1 } }, { returnDocument: 'after' }).select('_id').lean() as { _id: Types.ObjectId } | null;
    return !!d;
  },
};
