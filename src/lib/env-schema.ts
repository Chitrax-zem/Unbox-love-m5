/**
 * Environment variable schema (pure — no Next.js, no Mongoose, no `server-only`).
 *
 * Kept free of framework imports so it can be unit-tested anywhere. The server
 * wrapper in `src/server/env.ts` reads `process.env` and calls `parseEnv`.
 *
 * Rules:
 *  - Error output names the variable and a short reason. It NEVER echoes a value,
 *    because values may contain database passwords.
 *  - Later milestones extend this schema (auth secret, Razorpay, Cloudinary...).
 */
// `zod/v4` is the Zod 4 API. In zod@4.x the root "zod" import serves the same API and "zod/v4" is
// documented as working forever, so this import is valid for the pinned ^4.6.6 and any later 4.x.
import { z } from 'zod/v4';

const MONGO_SCHEME = /^mongodb(\+srv)?:\/\/.+/;

/**
 * First host of a MongoDB URI, e.g. "cluster0.abcde.mongodb.net", "localhost" or "::1".
 * Bracketed IPv6 literals ("[::1]:27017") are returned without the brackets.
 */
function mongoHost(uri: string): string {
  const m = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?(?:\[([^\]]+)\]|([^/?:,]+))/.exec(uri);
  return m ? (m[1] || m[2] || '').toLowerCase() : '';
}

/** Hosts that only ever mean "this machine" — never valid for a deployed database. */
function isLocalHost(host: string): boolean {
  return host === 'localhost' || host === '::1' || host === '0.0.0.0' || /^127(?:\.\d{1,3}){3}$/.test(host);
}

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),

    MONGODB_URI: z
      .string()
      .trim()
      .regex(MONGO_SCHEME, 'must start with mongodb:// or mongodb+srv://')
      .refine((v) => !/[<>]/.test(v), 'still contains a <placeholder> — replace it with the real value'),

    MONGODB_DB_NAME: z
      .string()
      .trim()
      .regex(/^[A-Za-z0-9_-]{1,38}$/, 'must be 1-38 letters, numbers, "_" or "-"')
      .default('unbox_love'),
  })
  .superRefine((env, ctx) => {
    // A production deployment pointing at a local database is always a mistake.
    if (env.NODE_ENV === 'production' && MONGO_SCHEME.test(env.MONGODB_URI)) {
      if (isLocalHost(mongoHost(env.MONGODB_URI))) {
        ctx.addIssue({
          code: 'custom',
          path: ['MONGODB_URI'],
          message: 'must not point to localhost in production',
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;
export type EnvProblem = { name: string; reason: string };
export type EnvResult = { ok: true; env: Env } | { ok: false; problems: EnvProblem[] };

/**
 * Validate an environment-like object. Returns a result instead of throwing, so
 * callers can decide how loudly to fail.
 */
export function parseEnv(source: Record<string, string | undefined>): EnvResult {
  const result = envSchema.safeParse(source);
  if (result.success) return { ok: true, env: result.data };

  const problems: EnvProblem[] = result.error.issues.map((issue) => {
    const name = String(issue.path[0] ?? 'environment');
    let reason: string;
    if (issue.code === 'invalid_type' && source[name] === undefined) {
      reason = 'is required';
    } else if (issue.code === 'custom' || issue.code === 'invalid_format') {
      reason = issue.message; // our own fixed messages above — they never contain the value
    } else {
      reason = 'is invalid'; // deliberately generic: zod's default messages can echo the value
    }
    return { name, reason };
  });
  return { ok: false, problems };
}
