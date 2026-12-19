import 'server-only';
import { parseAuthEnv } from '@/lib/auth/env';
import { defaultHasher } from '@/lib/auth/password';
import { generateSessionToken } from '@/lib/auth/tokens';
import type { AuthDeps } from '@/lib/auth/types';
import { connectDB } from '../db';
import { Session } from '../models/session';
import { User } from '../models/user';
import { findMissingAuthIndexes } from './indexes';
import { mongoAuthRepo } from './mongo-repo';
import { mongoRateLimiter } from './mongo-rate-limiter';
import { usesPreviewDatabase } from '@/lib/db-target';
import { getEnv } from '../env';
import { after } from 'next/server';
import { mongoEmailOtpStore } from './mongo-otp-repo';
import { createResendEmailProvider } from '@/lib/auth/verification/providers';

let indexCheck: Promise<void> | null = null;

async function verifyIndexesOnce(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') await Promise.all([User.init(), Session.init()]); // dev: wait for autoIndex
  const missing = await findMissingAuthIndexes();
  if (missing.length) {
    console.error('[auth] required database indexes are missing:', missing.join(', '), '— run: npm run db:indexes');
    throw new Error('auth indexes missing');
  }
}

/**
 * Builds the production dependencies. Throws (=> the handlers answer a generic 503) when auth is
 * not configured, the database is unreachable, or the required indexes are missing. There is no
 * "insecure fallback": no default secret, and the shared MongoDB rate limiter is always used.
 */
export async function getAuthDeps(): Promise<AuthDeps> {
  const env = parseAuthEnv(process.env, process.env.UL_NETLIFY_DEPLOY_ORIGINS);
  if (!env.ok) {
    console.error('[auth] configuration problem:', env.problems.map((p) => `${p.name} ${p.reason}`).join('; ')); // names + fixed reasons only
    throw new Error('auth not configured');
  }
  await connectDB();
  indexCheck ??= verifyIndexesOnce().catch((e) => { indexCheck = null; throw e; });
  await indexCheck;
  const resendKey = process.env.RESEND_API_KEY?.trim();
  const resendFrom = process.env.RESEND_FROM_EMAIL?.trim();
  const preview = usesPreviewDatabase(getEnv());
  const email = resendKey && resendFrom ? createResendEmailProvider(resendKey, resendFrom, fetch,
    preview ? outcome => {
      if (outcome !== 'accepted') console.warn('[auth] otp delivery', outcome);
    } : undefined) : null;
  return {
    repo: mongoAuthRepo, hasher: defaultHasher, limiter: mongoRateLimiter, config: env.config,
    now: () => new Date(), newToken: generateSessionToken,
    otp: { store: mongoEmailOtpStore, email, defer: preview ? undefined : work => after(work) },
  };
}
