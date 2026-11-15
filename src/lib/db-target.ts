/**
 * Selects the MongoDB target for the current deployment.
 * Preview must never connect to the Production or a local MongoDB host.
 */
export type MongoEnvironment = {
  VERCEL_ENV?: 'development' | 'preview' | 'production';
  PREVIEW_MONGODB_URI?: string;
  MONGODB_URI?: string;
  MONGODB_DB_NAME: string;
};

export type MongoTarget = {
  uri: string;
  dbName: string;
};

const PREVIEW_DB_NAME = 'unbox_love_test_shop';
const PRODUCTION_MONGO_HOST = 'cluster0.cs55qvs.mongodb.net';

function mongoHost(uri: string): string {
  const match = /^mongodb(?:\+srv)?:\/\/(?:[^@/]*@)?(?:\[([^\]]+)\]|([^/?#:]+))/.exec(uri);
  return (match?.[1] || match?.[2] || '').toLowerCase();
}

function isLocalHost(host: string): boolean {
  return (
    host === 'localhost' ||
    /^127(?:\.\d{1,3}){3}$/.test(host) ||
    host === '::1' ||
    host === '0.0.0.0' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local')
  );
}

export function resolveMongoTarget(env: MongoEnvironment): MongoTarget {
  if (env.VERCEL_ENV === 'preview') {
    if (!env.PREVIEW_MONGODB_URI) {
      throw new Error(
        'PREVIEW_MONGODB_URI is required; Production fallback is forbidden'
      );
    }

    const host = mongoHost(env.PREVIEW_MONGODB_URI);

    if (host === PRODUCTION_MONGO_HOST) {
      throw new Error('Preview MongoDB host must not be the Production host');
    }

    if (isLocalHost(host)) {
      throw new Error('Preview MongoDB host must not be local');
    }

    return {
      uri: env.PREVIEW_MONGODB_URI,
      dbName: PREVIEW_DB_NAME,
    };
  }

  if (!env.MONGODB_URI) {
    throw new Error('MONGODB_URI is required');
  }

  return {
    uri: env.MONGODB_URI,
    dbName: env.MONGODB_DB_NAME,
  };
}


