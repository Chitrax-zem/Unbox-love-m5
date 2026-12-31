import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseEnv } from '../../src/lib/env-schema';
import { resolveMongoTarget, usesPreviewDatabase } from '../../src/lib/db-target';

describe('MongoDB deployment target isolation', () => {
  const productionUri = 'mongodb+srv://prod:fakepass@production.example.mongodb.net/';
  const previewUri = 'mongodb+srv://stage:fakepass@preview.example.mongodb.net/';

  it('uses the dedicated Preview URI and fixed test database', () => {
    assert.deepEqual(
      resolveMongoTarget({
        VERCEL_ENV: 'preview',
        PREVIEW_MONGODB_URI: previewUri,
        MONGODB_URI: productionUri,
        MONGODB_DB_NAME: 'unbox_love',
      }),
      { uri: previewUri, dbName: 'unbox_love_preview' }
    );
  });

  it('never falls back to Production when Preview URI is missing', () => {
    assert.throws(
      () => resolveMongoTarget({
        VERCEL_ENV: 'preview',
        MONGODB_URI: productionUri,
        MONGODB_DB_NAME: 'unbox_love',
      }),
      /Production fallback is forbidden/
    );
  });

  it('continues using the configured Production URI and database', () => {
    assert.deepEqual(
      resolveMongoTarget({
        VERCEL_ENV: 'production',
        MONGODB_URI: productionUri,
        MONGODB_DB_NAME: 'unbox_love',
      }),
      { uri: productionUri, dbName: 'unbox_love' }
    );
  });

  it('requires the Production URI outside Preview too', () => {
    assert.throws(
      () => resolveMongoTarget({
        VERCEL_ENV: 'production',
        MONGODB_DB_NAME: 'unbox_love',
      }),
      /MONGODB_URI is required/
    );
  });

  it('rejects the known Production Atlas host in Preview', () => {
    assert.throws(
      () => resolveMongoTarget({
        VERCEL_ENV: 'preview',
        PREVIEW_MONGODB_URI: 'mongodb+srv://stage:fakepass@cluster0.cs55qvs.mongodb.net/',
        MONGODB_URI: productionUri,
        MONGODB_DB_NAME: 'unbox_love',
      }),
      /must not be the Production host/
    );
  });

  it('rejects localhost in Preview', () => {
    assert.throws(
      () => resolveMongoTarget({
        VERCEL_ENV: 'preview',
        PREVIEW_MONGODB_URI: 'mongodb://localhost:27017/test',
        MONGODB_DB_NAME: 'unbox_love',
      }),
      /must not be local/
    );
  });
});

describe('Netlify database isolation during migration', () => {
  const preview = 'mongodb+srv://test-cluster.example.mongodb.net/';
  const live = 'mongodb+srv://live.example.mongodb.net/';
  const config = {
    NODE_ENV: 'production',
    MONGODB_URI: live,
    MONGODB_DB_NAME: 'unbox_love',
    PREVIEW_MONGODB_URI: preview,
  };
  const expected = { uri: preview, dbName: 'unbox_love_preview' };

  const cases: Record<string, Record<string, string>> = {
    'deploy preview': { NETLIFY: 'true', CONTEXT: 'deploy-preview' },
    'branch build': { CONTEXT: 'branch-deploy' },
    'preview context alone': { CONTEXT: 'deploy-preview' },
    'published test site': { NETLIFY: 'true', CONTEXT: 'production' },
    'runtime without build variables': { SITE_ID: 'example-id', SITE_NAME: 'demo-shop' },
    'site ID alone': { SITE_ID: 'example-id' },
    'site name alone': { SITE_NAME: 'demo-shop' },
    'unknown build context': { NETLIFY: 'true', CONTEXT: 'future-context' },
    'conflicting metadata': { SITE_ID: 'example-id', VERCEL_ENV: 'production' },
  };
  for (const [label, markers] of Object.entries(cases)) {
    it(label + ' uses only the preview target and refuses fallback', () => {
      const raw = { ...config, ...markers };
      assert.deepEqual(resolveMongoTarget(raw), expected);
      const result = parseEnv(raw);
      assert.ok(result.ok);
      assert.deepEqual(resolveMongoTarget(result.env), expected);
      const missing = { ...raw, PREVIEW_MONGODB_URI: undefined };
      assert.equal(parseEnv(missing).ok, false);
      assert.throws(() => resolveMongoTarget(missing), /Production fallback is forbidden/);
    });
  }

  it('works with only the preview URI and ignores the requested database name', () => {
    const result = parseEnv({ SITE_ID: 'example-id', PREVIEW_MONGODB_URI: preview, MONGODB_DB_NAME: 'other' });
    assert.ok(result.ok);
    assert.deepEqual(resolveMongoTarget(result.env), expected);
  });

  it('rejects unsafe targets in both validation and direct resolution without disclosing credentials', () => {
    const sentinel = 'FAKE_SECRET_FOR_TESTS';
    for (const address of [
      'localhost:27017', '[::1]:27017', '127.0.0.2', 'cluster0.cs55qvs.mongodb.net',
      'live.example.mongodb.net', 'LIVE-shard-00-01.example.mongodb.net:27017',
      'other.example.net:27017,live-pri.example.mongodb.net:27017',
    ]) {
      const raw = { ...config, SITE_ID: 'demo', PREVIEW_MONGODB_URI: 'mongodb://user:' + sentinel + '@' + address + '/' };
      const result = parseEnv(raw);
      assert.equal(result.ok, false);
      assert.equal(JSON.stringify(result).includes(sentinel), false);
      assert.throws(() => resolveMongoTarget(raw), (err: unknown) =>
        err instanceof Error && /must not be/.test(err.message) && !err.message.includes(sentinel));
    }
  });

  it('rejects empty and hostless preview URIs', () => {
    for (const uri of [' ', 'mongodb:///db', 'mongodb+srv://', 'https://example.invalid']) {
      const raw = { ...config, NETLIFY: 'true', PREVIEW_MONGODB_URI: uri };
      assert.equal(parseEnv(raw).ok, false);
      assert.throws(() => resolveMongoTarget(raw));
    }
  });

  it('preserves Vercel Production and ordinary local connections', () => {
    const prod = parseEnv({ ...config, VERCEL_ENV: 'production' });
    assert.ok(prod.ok);
    assert.deepEqual(resolveMongoTarget(prod.env), { uri: live, dbName: 'unbox_love' });
    const local = parseEnv({ MONGODB_URI: 'mongodb://localhost:27017', MONGODB_DB_NAME: 'local_dev' });
    assert.ok(local.ok);
    assert.deepEqual(resolveMongoTarget(local.env), { uri: 'mongodb://localhost:27017', dbName: 'local_dev' });
  });
});

describe('Dedicated Netlify production project', () => {
  const live = {
    NODE_ENV: 'production', SITE_NAME: 'unbox-love-production',
    SITE_ID: '04542e10-2a8e-4a3c-8279-413d53e1d66d', CONTEXT: 'production',
    UNBOX_PRODUCTION_DB: 'true', MONGODB_DB_NAME: 'unbox_love',
    MONGODB_URI: 'mongodb+srv://cluster0.cs55qvs.mongodb.net/',
  };
  it('selects the production cluster only with complete configuration', () => {
    const parsed = parseEnv(live);
    assert.ok(parsed.ok);
    assert.equal(usesPreviewDatabase(parsed.env), false);
    assert.deepEqual(resolveMongoTarget(parsed.env), { uri: live.MONGODB_URI, dbName: 'unbox_love' });
  });
  const invalid: Record<string, Record<string, string | undefined>> = {
    'wrong site': { SITE_ID: 'preview' },
    'wrong name': { SITE_NAME: 'unbox-love-preview' },
    'missing context': { CONTEXT: undefined },
    'branch': { CONTEXT: 'branch-deploy' },
    'PR': { CONTEXT: 'deploy-preview' },
    'local dev': { NETLIFY_DEV: 'true' },
    'conflicting platform': { VERCEL_ENV: 'preview' },
    'missing opt-in': { UNBOX_PRODUCTION_DB: undefined },
    'missing URI': { MONGODB_URI: undefined },
    'preview credentials': { PREVIEW_MONGODB_URI: 'mongodb+srv://preview.example.net/' },
    'wrong database': { MONGODB_DB_NAME: 'unbox_love_preview' },
    'wrong cluster': { MONGODB_URI: 'mongodb+srv://user:FAKE_SECRET@preview.example.net/' },
    'mixed cluster': { MONGODB_URI: 'mongodb://cluster0.cs55qvs.mongodb.net,localhost/' },
  };
  for (const [name, override] of Object.entries(invalid)) {
    it('blocks ' + name + ' without fallback', () => {
      const raw = { ...live, ...override };
      const parsed = parseEnv(raw);
      assert.equal(parsed.ok, false);
      assert.equal(JSON.stringify(parsed).includes('FAKE_SECRET'), false);
      assert.equal(usesPreviewDatabase(raw), true);
      assert.throws(() => resolveMongoTarget(raw), /^Error: Netlify production/);
    });
  }
});

describe('Netlify Functions without runtime CONTEXT', () => {
  it('requires a production build and rejects contradictory metadata', () => {
    const previous = process.env.UL_NETLIFY_BUILD_CONTEXT;
    const raw = {
      NODE_ENV: 'production', SITE_NAME: 'unbox-love-production',
      SITE_ID: '04542e10-2a8e-4a3c-8279-413d53e1d66d',
      UNBOX_PRODUCTION_DB: 'true', MONGODB_DB_NAME: 'unbox_love',
      MONGODB_URI: 'mongodb+srv://cluster0.cs55qvs.mongodb.net/',
    };
    try {
      process.env.UL_NETLIFY_BUILD_CONTEXT = 'production';
      assert.ok(parseEnv(raw).ok);
      assert.equal(resolveMongoTarget(raw).dbName, 'unbox_love');
      assert.throws(() => resolveMongoTarget({ ...raw, CONTEXT: 'deploy-preview' }));
      process.env.UL_NETLIFY_BUILD_CONTEXT = 'preview';
      assert.throws(() => resolveMongoTarget(raw));
      assert.throws(() => resolveMongoTarget({ ...raw, CONTEXT: 'production' }));
    } finally {
      if (previous === undefined) delete process.env.UL_NETLIFY_BUILD_CONTEXT;
      else process.env.UL_NETLIFY_BUILD_CONTEXT = previous;
    }
  });
});
