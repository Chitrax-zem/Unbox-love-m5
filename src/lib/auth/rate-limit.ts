/**
 * Rate limiting interface + an in-memory implementation for tests and local development.
 *
 * Production uses the MongoDB-backed limiter (src/server/auth/mongo-rate-limiter.ts) so counters are
 * shared by every serverless instance. Memory is never used in production: the dependency factory
 * refuses to start without the shared limiter. Fixed windows: a client can burst up to 2x the limit
 * across a window boundary; that is documented and acceptable for credential endpoints with the
 * per-account rule as a second line.
 */
import { bucketKey } from './tokens';

export type RateRule = { readonly name: string; readonly limit: number; readonly windowMs: number };
export type RateDecision = { allowed: boolean; retryAfterSec: number };

export interface RateLimiter {
  /** Counts one attempt for `key` under `rule`. MUST throw (not allow) if the store is unavailable. */
  hit(key: string, rule: RateRule, nowMs: number): Promise<RateDecision>;
}

export function windowOf(nowMs: number, rule: RateRule): { start: number; retryAfterSec: number } {
  const start = Math.floor(nowMs / rule.windowMs) * rule.windowMs;
  return { start, retryAfterSec: Math.max(1, Math.ceil((start + rule.windowMs - nowMs) / 1000)) };
}

export function createMemoryRateLimiter(): RateLimiter {
  const counters = new Map<string, { start: number; count: number }>();
  return {
    async hit(key, rule, nowMs) {
      const { start, retryAfterSec } = windowOf(nowMs, rule);
      const id = `${rule.name}:${key}`;
      const cur = counters.get(id);
      const entry = cur && cur.start === start ? cur : { start, count: 0 };
      entry.count += 1;
      counters.set(id, entry);
      if (counters.size > 10_000) for (const [k, v] of counters) if (v.start < start) counters.delete(k);
      return { allowed: entry.count <= rule.limit, retryAfterSec };
    },
  };
}

/** Checks several (rule, value) pairs; denies if ANY is over its limit. Every bucket is incremented. */
export async function checkLimits(
  limiter: RateLimiter,
  checks: { rule: RateRule; value: string }[],
  nowMs: number,
): Promise<RateDecision> {
  let allowed = true;
  let retryAfterSec = 0;
  for (const { rule, value } of checks) {
    const d = await limiter.hit(bucketKey(rule.name, value), rule, nowMs);
    if (!d.allowed) { allowed = false; retryAfterSec = Math.max(retryAfterSec, d.retryAfterSec); }
  }
  return { allowed, retryAfterSec };
}
