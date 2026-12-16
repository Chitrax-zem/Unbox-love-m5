/**
 * Selects the MongoDB target for the current deployment.
 * Preview must never connect to the Production or a local MongoDB host.
 */
import { pointsAtLocalHost, pointsAtProduction } from './mongo-host';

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

export const PREVIEW_DB_NAME = 'unbox_love_preview';

export function resolveMongoTarget(env: MongoEnvironment): MongoTarget {
  if (env.VERCEL_ENV === 'preview') {
    if (!env.PREVIEW_MONGODB_URI) {
      throw new Error(
        'PREVIEW_MONGODB_URI is required; Production fallback is forbidden'
      );
    }

    if (pointsAtProduction(env.PREVIEW_MONGODB_URI)) {
      throw new Error('Preview MongoDB host must not be the Production host');
    }

    if (pointsAtLocalHost(env.PREVIEW_MONGODB_URI)) {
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
