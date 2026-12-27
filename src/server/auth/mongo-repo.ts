/**
 * MongoDB implementation of AuthRepo. Uniqueness (email, single owner) is decided by the database's
 * unique indexes, never by a read-then-write check, so concurrent requests cannot both win.
 * Does not open the connection and does not import `server-only`, so scripts and integration tests can use it.
 *
 * STATUS (Milestone 3): not yet type-checked or run in the build workspace (mongoose not installable).
 */
import { Types } from 'mongoose';
import type { AuthRepo, SessionRecord, UserRecord, UserWithHash } from '@/lib/auth/types';
import { Session } from '../models/session';
import { User } from '../models/user';

type Lean = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

const toUser = (d: Lean): UserRecord => ({
  id: String(d._id),
  name: d.name,
  email: d.email,
  role: d.role,
  emailVerified: d.emailVerified === true,
  otpSessionsFrom: d.otpSessionsFrom ?? null,
  contactVerificationRequired: d.role === 'customer' && d.contactVerificationRequired === true,
  createdAt: d.createdAt,
});
const toUserWithHash = (d: Lean): UserWithHash => ({ ...toUser(d), passwordHash: d.passwordHash });
const toSession = (d: Lean): SessionRecord => ({
  id: String(d._id), userId: String(d.userId), tokenHash: d.tokenHash, createdAt: d.createdAt,
  lastSeenAt: d.lastSeenAt, expiresAt: d.expiresAt, revokedAt: d.revokedAt ?? null,
});

const PURGE_GRACE_MS = 24 * 60 * 60 * 1000;
const isId = (s: string) => /^[0-9a-f]{24}$/i.test(s);

function duplicateOf(err: unknown): 'email' | 'role' | 'other' | null {
  const e = err as { code?: number; keyPattern?: Record<string, unknown>; message?: string };
  if (e?.code !== 11000) return null;
  if (e.keyPattern?.role !== undefined || /one_owner/.test(e.message ?? '')) return 'role';
  if (e.keyPattern?.email !== undefined || /email_unique/.test(e.message ?? '')) return 'email';
  return 'other';
}

export const mongoAuthRepo: AuthRepo = {
  async createCustomer({ name, email, passwordHash }) {
    try {
      const doc = await User.create({
        name,
        email,
        passwordHash,
        role: 'customer',
        emailVerified: false,
        emailVerifiedAt: null,
        contactVerificationRequired: true,
      });
      return { ok: true, user: toUser(doc.toObject() as Lean) };
    } catch (err) {
      if (duplicateOf(err)) return { ok: false, reason: 'email_taken' };
      throw err;
    }
  },

  async createOwner({ name, email, passwordHash }) {
    try {
      const doc = await User.create({
        name,
        email,
        passwordHash,
        role: 'owner',
        emailVerified: false,
        emailVerifiedAt: null,
        contactVerificationRequired: false,
      });
      return { ok: true, user: toUser(doc.toObject() as Lean) };
    } catch (err) {
      const dup = duplicateOf(err);
      if (dup === 'role') return { ok: false, reason: 'owner_exists' };
      if (dup) return { ok: false, reason: 'email_taken' };
      throw err;
    }
  },

  async findUserByEmail(email) {
    const doc = await User.findOne({ email }).select('+passwordHash').lean();
    return doc ? toUserWithHash(doc as Lean) : null;
  },

  async findUserById(id) {
    if (!isId(id)) return null;
    const doc = await User.findById(new Types.ObjectId(id)).lean();
    return doc ? toUser(doc as Lean) : null;
  },

  async updatePasswordHash(userId, passwordHash, previous) {
    await User.updateOne({ _id: new Types.ObjectId(userId), passwordHash: previous }, { $set: { passwordHash } });
  },

  countOwners() {
    return User.countDocuments({ role: 'owner' });
  },

  async createSession({ userId, tokenHash, now, expiresAt, expectedHash }) {
    const doc = await Session.create({
      userId: new Types.ObjectId(userId), tokenHash, lastSeenAt: now, expiresAt, revokedAt: null,
      purgeAt: new Date(expiresAt.getTime() + PURGE_GRACE_MS),
    });
    // A password reset may have raced the password check. Never return a stale login.
    if (expectedHash && !await User.exists({ _id: doc.userId, passwordHash: expectedHash })) {
      await Session.deleteOne({ _id: doc._id });
      throw new Error("Sign-in interrupted");
    }
    return toSession(doc.toObject() as Lean);
  },

  async findSessionByTokenHash(tokenHash) {
    const doc = await Session.findOne({ tokenHash }).lean();
    return doc ? toSession(doc as Lean) : null;
  },

  async touchSession(sessionId, at) {
    await Session.updateOne({ _id: new Types.ObjectId(sessionId) }, { $set: { lastSeenAt: at } });
  },

  async revokeSessionByTokenHash(tokenHash, at) {
    await Session.updateOne({ tokenHash, revokedAt: null }, { $set: { revokedAt: at } });
  },

  async revokeAllSessionsForUser(userId, at) {
    const r = await Session.updateMany({ userId: new Types.ObjectId(userId), revokedAt: null }, { $set: { revokedAt: at } });
    return r.modifiedCount;
  },
};