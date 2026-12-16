import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { resolveMongoTarget } from '../../src/lib/db-target';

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
      { uri: previewUri, dbName: 'unbox_love_test_shop' }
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
