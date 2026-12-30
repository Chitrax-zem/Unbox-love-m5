/**
 * Environment variable schema.
 * Preview deployments must use a dedicated, isolated MongoDB connection.
 * Error messages never expose connection strings or passwords.
 */
import { z } from 'zod/v4';
import { pointsAtLocalHost } from './mongo-host';
import { productionMongoProblem, previewMongoProblem, usesPreviewDatabase } from './db-target';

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

  // Include the platform fields in the parsed result used by resolveMongoTarget.
  NETLIFY_DEV: z.string().optional(),
  UNBOX_PRODUCTION_DB: z.string().optional(),
  NETLIFY: z.string().optional(),
  CONTEXT: z.string().optional(),
  SITE_ID: z.string().optional(),
  SITE_NAME: z.string().optional(),

  MONGODB_URI: mongoUriSchema.optional(),
  PREVIEW_MONGODB_URI: mongoUriSchema.optional(),

  MONGODB_DB_NAME: z.string().trim()
    .regex(/^[A-Za-z0-9_-]{1,38}$/, 'must be 1-38 letters, numbers, "_" or "-"')
    .default('unbox_love'),
}).superRefine((env, ctx) => {
  const error = productionMongoProblem(env);
  if (error) {
    ctx.addIssue({ code: 'custom', path: ['UNBOX_PRODUCTION_DB'], message: error });
    return;
  }
  if (usesPreviewDatabase(env)) {
    const problem = previewMongoProblem(env);
    if (problem) ctx.addIssue({ code: 'custom', path: ['PREVIEW_MONGODB_URI'], message: problem });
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
