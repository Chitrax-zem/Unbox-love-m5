/**
 * MongoDB connection (Mongoose), cached across hot reloads and serverless invocations.
 *
 * Vercel Preview uses PREVIEW_MONGODB_URI and the fixed test database.
 * Production and local environments use MONGODB_URI.
 */
import 'server-only';
import mongoose from 'mongoose';
import { checkEnv, getEnv } from './env';
import { resolveMongoTarget } from '@/lib/db-target';

type Cache = { conn: typeof mongoose | null; promise: Promise<typeof mongoose> | null };

const g = globalThis as unknown as { __unboxLoveMongoose?: Cache };
const cache: Cache = (g.__unboxLoveMongoose ??= { conn: null, promise: null });

const CONNECTED = 1;
const DISCONNECTED = 0;
const PREVIEW_DB_NAME = 'unbox_love_test_shop';

export async function connectDB(): Promise<typeof mongoose> {
  if (cache.conn) {
    const state = cache.conn.connection.readyState;
    if (state === CONNECTED) return cache.conn;
    if (state === DISCONNECTED) {
      cache.conn = null;
      cache.promise = null;
    }
  }

  if (!cache.promise) {
    const env = getEnv();
    const target = resolveMongoTarget(env);
    const mongoUri = target.uri;
    const dbName = target.dbName;

    cache.promise = mongoose
      .connect(mongoUri, {
        dbName,
        bufferCommands: false,
        serverSelectionTimeoutMS: 5000,
        maxPoolSize: 10,
        autoIndex: env.NODE_ENV !== 'production',
      })
      .catch((err: unknown) => {
        cache.promise = null;
        throw err;
      });
  }

  cache.conn = await cache.promise;
  return cache.conn;
}

export type DbStatus = 'up' | 'down' | 'not_configured';

export async function pingDB(): Promise<DbStatus> {
  const env = checkEnv();

  if (!env.ok) {
    console.error(
      '[db] configuration problem:',
      env.problems.map((p) => `${p.name} ${p.reason}`).join('; ')
    );
    return 'not_configured';
  }

  try {
    const m = await connectDB();
    const db = m.connection.db;
    if (!db) return 'down';

    await db.admin().ping();
    return 'up';
  } catch (err) {
    const e = err as { name?: string; code?: string | number };
    console.error('[db] ping failed:', e?.name ?? 'Error', e?.code ?? '');
    return 'down';
  }
}


