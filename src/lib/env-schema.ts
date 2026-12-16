/**
 * Environment variable schema.
 * Preview deployments must use a dedicated, isolated MongoDB connection.
 * Error messages never expose connection strings or passwords.
 */
import { z } from 'zod/v4';
import { pointsAtLocalHost, pointsAtProduction } from './mongo-host';

const MONGO_SCHEME = /^mongodb(\+srv)?:\/\/.+/;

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

    if (pointsAtLocalHost(env.PREVIEW_MONGODB_URI)) {
      ctx.addIssue({
        code: 'custom',
        path: ['PREVIEW_MONGODB_URI'],
        message: 'must not point to a local MongoDB host',
      });
    }

    if (pointsAtProduction(env.PREVIEW_MONGODB_URI)) {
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

  if (env.NODE_ENV === 'production' && pointsAtLocalHost(env.MONGODB_URI)) {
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
