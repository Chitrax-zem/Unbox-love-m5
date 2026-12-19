import 'server-only';
import { PREVIEW_DB_NAME, usesPreviewDatabase } from '@/lib/db-target';
import { getEnv } from '../env';
import type { AdminDeps } from '@/lib/admin/handlers';
import { parseCloudinaryEnv } from '@/lib/admin/cloudinary';
import { getAuthDeps } from '../auth';
import { connectDB } from '../db';
import { Category } from '../models/category';
import { Product } from '../models/product';
import { findMissingCatalogueIndexes } from './indexes';
import { mongoAdminRepo } from './mongo-repo';

let indexCheck: Promise<void> | null = null;

async function verifyIndexesOnce(): Promise<void> {
  if (process.env.NODE_ENV !== 'production') await Promise.all([Product.init(), Category.init()]); // dev: wait for autoIndex
  const missing = await findMissingCatalogueIndexes();
  if (missing.length) {
    console.error('[admin] required database indexes are missing:', missing.join(', '), '— run: npm run db:indexes');
    throw new Error('catalogue indexes missing');
  }
}

/**
 * Dependencies for the owner dashboard: the EXISTING auth dependencies (one authentication system),
 * the admin repository, and the optional Cloudinary configuration. Throws (=> a generic 503) when auth
 * or the database is not usable or the unique indexes are missing. Missing Cloudinary settings are
 * NOT an error here: uploads then answer a clear "not configured" message and everything else works.
 */
export async function getAdminDeps(): Promise<AdminDeps> {
  const auth = await getAuthDeps();
  await connectDB();
  indexCheck ??= verifyIndexesOnce().catch((e) => { indexCheck = null; throw e; });
  await indexCheck;
  const env = getEnv();
  const preview = usesPreviewDatabase(env) || env.MONGODB_DB_NAME === PREVIEW_DB_NAME;
  const cloud = parseCloudinaryEnv(process.env);
  return { auth, repo: mongoAdminRepo, cloudinary: cloud.ok ? { ...cloud.config, preview } : null };
}

/** For the settings screen: is image upload configured? (names of missing variables only, never values) */
export function cloudinaryStatus(): { configured: boolean; missing: string[] } {
  const r = parseCloudinaryEnv(process.env);
  return r.ok ? { configured: true, missing: [] } : { configured: false, missing: r.problems.map((p) => p.name) };
}
