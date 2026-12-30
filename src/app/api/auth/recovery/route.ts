import { after } from 'next/server';
import { recover, type RecoveryStore } from '@/lib/auth/recovery';
import { getAuthDeps } from '@/server/auth';
import { User } from '@/server/models/user';

const customer = (email: string) => ({ email, role: 'customer' as const, emailVerified: true });
const current = (email: string, digest: string, now: Date) => ({
  ...customer(email), resetDigest: digest, resetExpires: { $gt: now },
});
const store: RecoveryStore = {
  async issue(email, digest, expires) {
    const result = await User.updateOne(customer(email), { $set: { resetDigest: digest, resetExpires: expires } });
    return result.matchedCount === 1;
  },
  async match(email, digest, now) {
    return User.findOne(current(email, digest, now)).select('name').lean();
  },
  async consume(email, digest, now, passwordHash) {
    // Consume once and invalidate previous customer sessions in the same write.
    const result = await User.updateOne(current(email, digest, now), {
      $set: { passwordHash, otpSessionsFrom: now },
      $unset: { resetDigest: 1, resetExpires: 1, emailOtp: 1 },
    });
    return result.modifiedCount === 1;
  },
};

export async function POST(request: Request) {
  try {
    return await recover(request, await getAuthDeps(), store, work => after(work));
  } catch {
    return Response.json({ error: { message: 'Password recovery is temporarily unavailable.' } },
      { status: 503, headers: { 'Cache-Control': 'no-store' } });
  }
}
