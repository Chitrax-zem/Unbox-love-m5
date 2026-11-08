/**
 * Verifies that the indexes the auth guarantees depend on actually exist. The app runs with
 * autoIndex OFF in production, so it checks (never creates) them and refuses to serve auth requests
 * if they are missing: without the unique email index duplicates could be created, and without the
 * one-owner index the single-owner rule is only a convention.
 * Create them with:  npm run db:indexes
 *
 * STATUS (Milestone 3): not yet type-checked or run in the build workspace.
 */
import { Session } from '../models/session';
import { User } from '../models/user';

type IndexInfo = { key?: Record<string, unknown>; unique?: boolean; partialFilterExpression?: Record<string, unknown> };

/** Returns the names of required indexes that are missing (empty array = all present). */
export async function findMissingAuthIndexes(): Promise<string[]> {
  const [users, sessions] = await Promise.all([
    User.collection.indexes() as Promise<IndexInfo[]>,
    Session.collection.indexes() as Promise<IndexInfo[]>,
  ]);
  const missing: string[] = [];
  if (!users.some((i) => i.unique && i.key?.email === 1 && Object.keys(i.key).length === 1)) missing.push('users.email (unique)');
  if (!users.some((i) => i.unique && i.key?.role === 1 && i.partialFilterExpression?.role === 'owner')) missing.push('users.role one-owner (partial unique)');
  if (!sessions.some((i) => i.unique && i.key?.tokenHash === 1)) missing.push('sessions.tokenHash (unique)');
  return missing;
}
