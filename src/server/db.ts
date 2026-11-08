/**
 * MongoDB connection (Mongoose), cached across hot reloads and serverless invocations.
 *
 * STATUS: type-checked and built by the owner (Next 16.4.3). With no MONGODB_URI the health probe
 * correctly returned 503 / not_configured. A live Atlas connection has NOT yet been confirmed.
 * Check it with `npm run check:env`, then GET /api/health (expect 200 with a valid URI).
 */
import 'server-only';
import mongoose from 'mongoose';
import { checkEnv, getEnv } from './env';

type Cache = { conn: typeof mongoose | null; promise: Promise<typeof mongoose> | null };

// In development, Next.js re-evaluates modules on every edit. Keeping the cache on
// `globalThis` stops each reload from opening a new connection pool.
const g = globalThis as unknown as { __unboxLoveMongoose?: Cache };
const cache: Cache = (g.__unboxLoveMongoose ??= { conn: null, promise: null });

const CONNECTED = 1;
const DISCONNECTED = 0;

export async function connectDB(): Promise<typeof mongoose> {
  if (cache.conn) {
    const state = cache.conn.connection.readyState;
    if (state === CONNECTED) return cache.conn;
    if (state === DISCONNECTED) {
      cache.conn = null;
      cache.promise = null; // fall through and reconnect
    }
  }

  if (!cache.promise) {
    const env = getEnv(); // throws EnvError (names only) if misconfigured
    cache.promise = mongoose
      .connect(env.MONGODB_URI, {
        dbName: env.MONGODB_DB_NAME,
        bufferCommands: false, // fail fast instead of silently queueing queries
        serverSelectionTimeoutMS: 5000,
        maxPoolSize: 10,
        // Index builds on every cold start are wasteful in production; run
        // `syncIndexes` from a deploy script instead (added with the models).
        autoIndex: env.NODE_ENV !== 'production',
      })
      .catch((err: unknown) => {
        cache.promise = null; // let the next request retry
        throw err;
      });
  }

  cache.conn = await cache.promise;
  return cache.conn;
}

export type DbStatus = 'up' | 'down' | 'not_configured';

/**
 * Cheap readiness probe for /api/health. Never throws and never returns error text:
 * connection errors can contain host names, so only a coarse status leaves this module.
 */
export async function pingDB(): Promise<DbStatus> {
  const env = checkEnv();
  if (!env.ok) {
    // names + fixed reasons only (e.g. "MONGODB_URI is required"), never values
    console.error('[db] configuration problem:', env.problems.map((p) => `${p.name} ${p.reason}`).join('; '));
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
