
import { PREVIEW_DB_NAME } from './db-target';
import { sharesMongoHost } from './mongo-host';

export const ALLOWED_TEST_DATABASES = {
  admin: 'unbox_love_test_admin',
  auth: 'unbox_love_test_auth',
  catalogue: 'unbox_love_test_catalogue',
  shop: 'unbox_love_test_shop',
} as const;

const ALLOWED_CLEANUP_CONFIRMATION = 'I_UNDERSTAND_TEST_DB_CLEANUP';
const REQUIRED_TEST_USERNAME = 'unbox_love_test_runner';

/** Username of a mongodb:// or mongodb+srv:// URI. `new URL()` cannot parse multi-host (shard-style) seed lists, so read the authority directly. */
function getMongoUsername(uri: string): string {
  const match = /^mongodb(?:\+srv)?:\/\/([^/?#]*)/i.exec(uri.trim());
  if (!match || !match[1].includes('@')) return '';
  const userinfo = match[1].slice(0, match[1].lastIndexOf('@'));
  try {
    return decodeURIComponent(userinfo.split(':')[0]);
  } catch {
    return '';
  }
}

export function assertSafeIntegrationTestTarget(
  uri: string,
  dbName: string,
  options: {
    previewUri?: string;
    productionUri?: string;
    cleanupConfirmation?: string;
    vercelEnv?: string;
    nodeEnv?: string;
  } = {},
): void {
  if (dbName === PREVIEW_DB_NAME) {
    throw new Error('Refusing integration tests: the Preview database can never be an integration-test database');
  }

  if (!Object.values(ALLOWED_TEST_DATABASES).includes(
    dbName as (typeof ALLOWED_TEST_DATABASES)[keyof typeof ALLOWED_TEST_DATABASES]
  )) {
    throw new Error('Refusing integration tests: database is not on the test allowlist');
  }

  if (options.vercelEnv === 'preview' || options.nodeEnv === 'production') {
    throw new Error('Refusing integration tests in a Preview deployment or Production environment');
  }

  if (getMongoUsername(uri) !== REQUIRED_TEST_USERNAME) {
    throw new Error('Refusing integration tests: TEST_MONGODB_URI must use the dedicated test-runner account');
  }

  if (!options.productionUri) {
    throw new Error('Refusing integration tests: MONGODB_URI must be available for Production separation');
  }

  if (uri.trim() === options.productionUri.trim()) {
    throw new Error('Refusing integration tests: TEST_MONGODB_URI must not equal MONGODB_URI');
  }

  if (sharesMongoHost(uri, options.productionUri)) {
    throw new Error(
      'Refusing integration tests: TEST_MONGODB_URI shares a MongoDB host with MONGODB_URI',
    );
  }

  if (!options.previewUri) {
    throw new Error('Refusing integration tests: PREVIEW_MONGODB_URI must be available to verify database separation');
  }

  if (sharesMongoHost(uri, options.previewUri)) {
    throw new Error(
      'Refusing integration tests: TEST_MONGODB_URI shares a MongoDB host with PREVIEW_MONGODB_URI',
    );
  }

  if (options.cleanupConfirmation !== ALLOWED_CLEANUP_CONFIRMATION) {
    throw new Error(
      `Set ALLOW_TEST_DB_CLEANUP=${ALLOWED_CLEANUP_CONFIRMATION} to confirm cleanup of the allowlisted integration-test collections`,
    );
  }
}
