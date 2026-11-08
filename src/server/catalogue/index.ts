import 'server-only';
import type { CatalogueRepo } from '@/lib/catalogue/service';
import { connectDB } from '../db';
import { mongoCatalogueRepo } from './mongo-repo';

/** Connects (cached) and returns the MongoDB-backed public catalogue repository. */
export async function getCatalogueRepo(): Promise<CatalogueRepo> {
  await connectDB();
  return mongoCatalogueRepo;
}
