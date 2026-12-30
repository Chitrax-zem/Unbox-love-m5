/**
 * Shared by server connections, schema validation and the preview-only CLI tools.
 * Keep Netlify isolated during migration, including its first published deploy.
 * Production cutover is a separate step. Never put live credentials on the test site.
 */
import { mongoHosts, pointsAtLocalHost, pointsAtProduction, sharesMongoHost } from './mongo-host';

export type MongoEnvironment = {
  VERCEL_ENV?: 'development' | 'preview' | 'production';
  NETLIFY?: string;
  CONTEXT?: string;
  SITE_ID?: string;
  SITE_NAME?: string;
  PREVIEW_MONGODB_URI?: string;
  MONGODB_URI?: string;
  MONGODB_DB_NAME: string;
};

export type MongoTarget = {
  uri: string;
  dbName: string;
};

export const PREVIEW_DB_NAME = 'unbox_love_preview';

export function usesPreviewDatabase(env: Partial<Record<keyof MongoEnvironment, string | undefined>>): boolean {
  // Netlify Functions can have site metadata without the build-time CONTEXT.
  // Presence is sufficient, even if a platform flag is empty or conflicts with Vercel.
  return env.VERCEL_ENV === 'preview' ||
    env.NETLIFY !== undefined || env.SITE_ID !== undefined || env.SITE_NAME !== undefined ||
    env.CONTEXT === 'deploy-preview' || env.CONTEXT === 'branch-deploy';
}

/** Fixed messages only. Never interpolate a URI into a configuration error. */
export function previewMongoProblem(env: MongoEnvironment): string | undefined {
  const uri = env.PREVIEW_MONGODB_URI?.trim();
  if (!uri) return 'PREVIEW_MONGODB_URI is required. Production fallback is forbidden';
  if (!/^mongodb(?:\+srv)?:\/\//.test(uri) || /[<>]/.test(uri) || !mongoHosts(uri).length) {
    return 'Preview MongoDB URI must specify a valid MongoDB host';
  }
  if (pointsAtLocalHost(uri)) return 'Preview MongoDB host must not be local';
  if (pointsAtProduction(uri) || (env.MONGODB_URI && sharesMongoHost(uri, env.MONGODB_URI))) {
    return 'Preview MongoDB host must not be the Production host';
  }
}

export function resolveMongoTarget(env: MongoEnvironment): MongoTarget {
  if (usesPreviewDatabase(env)) {
    const problem = previewMongoProblem(env);
    if (problem) throw new Error(problem);
    return { uri: env.PREVIEW_MONGODB_URI!.trim(), dbName: PREVIEW_DB_NAME };
  }

  if (!env.MONGODB_URI) {
    throw new Error('MONGODB_URI is required');
  }

  return {
    uri: env.MONGODB_URI,
    dbName: env.MONGODB_DB_NAME,
  };
}
