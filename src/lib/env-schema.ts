/**
 * Environment variable schema.
 * Preview deployments must use a dedicated, isolated MongoDB connection.
 * Error messages never expose connection strings or passwords.
 */
import { z } from 'zod/v4';

const MONGO_SCHEME = /^mongodb(\+srv)?:\/\/.+/;
const PRODUCTION_MONGO_HOST = 'cluster0.cs55qvs.mongodb.net';

function mongoHost(uri: string): string {
  const m = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?(?:\[([^\]]+)\]|([^/?:,]+))/.exec(uri);
  return m ? (m[1] || m[2] || '').toLowerCase() : '';
}

function isLocalHost(host: string): boolean {
  return host === 'localhost' || host === '::1' || host === '0.0.0.0' ||
    /^127(?:\.\d{1,3}){3}$/.test(host);
}

const mongoUriSchema = z.string().trim()
  .regex(MONGO_SCHEME, 'must start with mongodb:// or mongodb+srv://')
  .refine(
    (v) => !/[<>]/.test(v),
    'still contains a <placeholder> — replace it with the real value'
  );

export const envSchema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  VERCEL_ENV: z.enum(['development', 'preview', 'production']).optional(),

  MONGODB_URI: mongoUriSchema.optional(),
  PREVIEW_MONGODB_URI: mongoUriSchema.optional(),

  MONGODB_DB_NAME: z.string().trim()
    .regex(/^[A-Za-z0-9_-]{1,38}$/, 'must be 1-38 letters, numbers, "_" or "-"')
    .default('unbox_love'),
}).superRefine((env, ctx) => {
  if (env.VERCEL_ENV === 'preview') {
    if (!env.PREVIEW_MONGODB_URI) {
      ctx.addIssue({
        code: 'custom',
        path: ['PREVIEW_MONGODB_URI'],
        message: 'is required for Vercel Preview; Production URI fallback is forbidden',
      });
      return;
    }

    if (isLocalHost(mongoHost(env.PREVIEW_MONGODB_URI))) {
      ctx.addIssue({ code: 'custom', path: ['PREVIEW_MONGODB_URI'], message: 'must not point to a local MongoDB host' });
    }

    if (mongoHost(env.PREVIEW_MONGODB_URI) === PRODUCTION_MONGO_HOST) {
      ctx.addIssue({
        code: 'custom',
        path: ['PREVIEW_MONGODB_URI'],
        message: 'must not point to the Production MongoDB host',
      });
    }

    return;
  }

  if (!env.MONGODB_URI) {
    ctx.addIssue({
      code: 'custom',
      path: ['MONGODB_URI'],
      message: 'is required',
    });
    return;
  }

  if (env.NODE_ENV === 'production' && isLocalHost(mongoHost(env.MONGODB_URI))) {
    ctx.addIssue({
      code: 'custom',
      path: ['MONGODB_URI'],
      message: 'must not point to localhost in production',
    });
  }
});

export type Env = z.infer<typeof envSchema>;
export type EnvProblem = { name: string; reason: string };
export type EnvResult =
  | { ok: true; env: Env }
  | { ok: false; problems: EnvProblem[] };

export function parseEnv(source: Record<string, string | undefined>): EnvResult {
  const result = envSchema.safeParse(source);
  if (result.success) return { ok: true, env: result.data };

  const problems: EnvProblem[] = result.error.issues.map((issue) => {
    const name = String(issue.path[0] ?? 'environment');
    let reason: string;

    if (issue.code === 'custom' || issue.code === 'invalid_format') {
      reason = issue.message;
    } else if (issue.code === 'invalid_type' && source[name] === undefined) {
      reason = 'is required';
    } else {
      reason = 'is invalid';
    }

    return { name, reason };
  });

  return { ok: false, problems };
}

