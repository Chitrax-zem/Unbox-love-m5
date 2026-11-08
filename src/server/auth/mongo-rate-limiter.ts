/**
 * Distributed fixed-window rate limiter backed by MongoDB (already a dependency), so every serverless
 * instance shares one set of counters without adding Redis or another service.
 *
 * FAILS CLOSED: any database error propagates (the HTTP layer turns it into a 503 and the request is
 * NOT allowed). Trade-offs, also documented in docs/AUTH.md: adds one DB round trip per attempt; fixed
 * windows allow up to 2x the limit across a window boundary.
 *
 * STATUS (Milestone 3): not yet type-checked or run in the build workspace.
 */
import { windowOf, type RateDecision, type RateLimiter, type RateRule } from '@/lib/auth/rate-limit';
import { RateLimitCounter } from '../models/rate-limit';

async function increment(id: string, expiresAt: Date): Promise<number> {
  const doc = await RateLimitCounter.findOneAndUpdate(
    { _id: id },
    { $inc: { count: 1 }, $setOnInsert: { expiresAt } },
    { upsert: true, returnDocument: 'after' },
  ).lean();
  return (doc as { count?: number } | null)?.count ?? Number.MAX_SAFE_INTEGER; // unexpected => treat as over the limit
}

export const mongoRateLimiter: RateLimiter = {
  async hit(key: string, rule: RateRule, nowMs: number): Promise<RateDecision> {
    const { start, retryAfterSec } = windowOf(nowMs, rule);
    const id = `${key}:${start}`;
    const expiresAt = new Date(start + rule.windowMs + 60_000);
    let count: number;
    try {
      count = await increment(id, expiresAt);
    } catch (err) {
      // Two instances upserting the same brand-new bucket can collide once (E11000); the retry then just increments.
      if ((err as { code?: number })?.code === 11000) count = await increment(id, expiresAt);
      else throw err;
    }
    return { allowed: count <= rule.limit, retryAfterSec };
  },
};
