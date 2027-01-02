/**
 * Shared by server connections, schema validation and the preview-only CLI tools.
 * Only the dedicated production project may opt into the live Atlas cluster.
 */
import { clusterKey, PRODUCTION_MONGO_HOST, mongoHosts, pointsAtLocalHost, pointsAtProduction, sharesMongoHost } from './mongo-host';

export type MongoEnvironment = {
  VERCEL_ENV?: 'development' | 'preview' | 'production';
  NODE_ENV?: string;
  NETLIFY_DEV?: string;
  UNBOX_PRODUCTION_DB?: string;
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

// Public project metadata. Scope UNBOX_PRODUCTION_DB and MONGODB_URI to production only.
const productionSiteId = '04542e10-2a8e-4a3c-8279-413d53e1d66d';
const productionSiteName = 'unbox-love-production';
type Markers = Partial<Record<keyof MongoEnvironment, string | undefined>>;

export function productionSite(env: Markers): boolean {
  return env.SITE_ID === productionSiteId || env.SITE_NAME === productionSiteName ||
    env.UNBOX_PRODUCTION_DB !== undefined;
}

export function productionMongoProblem(env: Markers): string | undefined {
  if (!productionSite(env)) return;
  // Next inlines this public flag. Never override a conflicting runtime context.
  const built = process.env.UL_NETLIFY_BUILD_CONTEXT;
  if ((built && built !== 'production') || env.SITE_ID !== productionSiteId || env.SITE_NAME !== productionSiteName ||
      env.NODE_ENV !== 'production' || (env.CONTEXT ?? built) !== 'production' ||
      env.NETLIFY_DEV === 'true' || env.VERCEL_ENV !== undefined ||
      env.UNBOX_PRODUCTION_DB !== 'true') {
    return 'Netlify production database requires the designated production site, context and opt-in';
  }
  if (env.PREVIEW_MONGODB_URI !== undefined || env.MONGODB_DB_NAME !== 'unbox_love') {
    return 'Netlify production requires the production database name and no preview credentials';
  }
  const uri = env.MONGODB_URI?.trim() ?? '';
  const hosts = mongoHosts(uri);
  if (!hosts.length || /[<>]/.test(uri) || hosts.some(host => clusterKey(host) !== clusterKey(PRODUCTION_MONGO_HOST))) {
    return 'Netlify production requires the designated production Atlas cluster';
  }
}

export function usesPreviewDatabase(env: Markers): boolean {
  // Keep payment and email safeguards on for incomplete production configurations.
  if (productionSite(env)) return !!productionMongoProblem(env);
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
  const error = productionMongoProblem(env);
  if (error) throw new Error(error);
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
