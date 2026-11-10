/**
 * Shared setup/teardown for the opt-in MongoDB integration suites.
 *
 * Isolation: every suite connects to its OWN database named unbox_love_test_<random>, so suites
 * (and repeated runs) can never see each other's data and never touch MONGODB_DB_NAME.
 *
 * Cleanup deliberately does NOT call dropDatabase() (that needs privileges beyond readWrite).
 * It only deletes the documents of the collections the suite itself created, using the
 * ordinary readWrite privilege on that throwaway database. Nothing outside the named test
 * database can be affected: cleanup refuses to run unless the live connection really is on a
 * database carrying the test prefix.
 */
import mongoose from 'mongoose';

export const TEST_DB_PREFIX = 'unbox_love_test_';

const ALLOWED_TEST_DATABASES = {
  admin: 'unbox_love_test_admin',
  auth: 'unbox_love_test_auth',
  catalogue: 'unbox_love_test_catalogue',
  shop: 'unbox_love_test_shop',
} as const;

export type TestSuiteName = keyof typeof ALLOWED_TEST_DATABASES;

export function newTestDbName(suite: TestSuiteName): string {
  const dbName = ALLOWED_TEST_DATABASES[suite];

  if (!dbName || !dbName.startsWith(TEST_DB_PREFIX)) {
    throw new Error('Refusing to use an unapproved integration-test database');
  }

  return dbName;
}

/** Minimal shape of a Mongoose model needed for cleanup (also lets unit checks pass fakes). */
export type CleanableModel = {
  modelName: string;
  deleteMany(filter: Record<string, never>): PromiseLike<unknown>;
  collection: { drop(): Promise<unknown> };
};

export type CleanupReport = { cleaned: string[]; failed: { model: string; reason: string }[]; refused?: string };

const reasonOf = (e: unknown): string =>
  e instanceof Error ? `${e.name}: ${e.message}` : 'unknown error';

/**
 * Remove everything the suite created. Never throws (so it cannot mask a real test failure);
 * it returns a report and `finishSuite` prints anything that went wrong.
 */
export async function cleanTestCollections(dbName: string, connectedDbName: string, models: CleanableModel[]): Promise<CleanupReport> {
  const report: CleanupReport = { cleaned: [], failed: [] };
  if (!dbName.startsWith(TEST_DB_PREFIX) || connectedDbName !== dbName) {
    report.refused = `refusing to clean: connected database "${connectedDbName}" is not the suite's test database "${dbName}"`;
    return report;
  }
  for (const m of models) {
    try {
      await m.deleteMany({});
      report.cleaned.push(m.modelName);
    } catch (e) {
      report.failed.push({ model: m.modelName, reason: reasonOf(e) });
      continue;
    }
    // Best effort: also remove the (now empty) collection. Needs dropCollection, which plain
    // readWrite has; if it is denied we just leave an empty collection behind. Not an error.
    try { await m.collection.drop(); } catch { /* empty collection left behind; harmless */ }
  }
  return report;
}

/**
 * Call from `after()`: clean, ALWAYS disconnect, and report problems loudly on stderr without
 * throwing, so a cleanup problem can never hide (or replace) an actual test failure.
 */
export async function finishSuite(dbName: string, models: CleanableModel[]): Promise<void> {
  let report: CleanupReport = { cleaned: [], failed: [] };
  try {
    if (mongoose.connection.readyState === 1) {
      report = await cleanTestCollections(dbName, mongoose.connection.name, models);
    }
  } catch (e) {
    report.failed.push({ model: '(cleanup)', reason: reasonOf(e) });
  } finally {
    try { await mongoose.disconnect(); } catch (e) { report.failed.push({ model: '(disconnect)', reason: reasonOf(e) }); }
  }
  if (report.refused || report.failed.length) {
    console.error(`\n[integration cleanup] WARNING for test database "${dbName}":`);
    if (report.refused) console.error('  - ' + report.refused);
    for (const f of report.failed) console.error(`  - could not clean ${f.model}: ${f.reason}`);
    console.error('  Only fake "Fixture" data was written, and only to that throwaway database.');
    console.error('  You can delete the database manually in Atlas / mongosh if you want it gone.\n');
  }
}