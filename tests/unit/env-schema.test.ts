/**
 * Unit tests for the environment schema. Uses Node's built-in test runner (via tsx)
 * so it runs without any install beyond the project's own devDependencies.
 *
 *   npm run test:unit
 */
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { parseEnv, type EnvProblem } from '../../src/lib/env-schema';

const ATLAS = 'mongodb+srv://shop-user:S3cretPassw0rd@cluster0.abcde.mongodb.net/?retryWrites=true&w=majority';

function problemsOf(source: Record<string, string | undefined>): EnvProblem[] {
  const r = parseEnv(source);
  assert.equal(r.ok, false, 'expected validation to fail');
  return r.ok ? [] : r.problems;
}

describe('parseEnv â€” accepted configurations', () => {
  it('accepts an Atlas URI and applies defaults', () => {
    const r = parseEnv({ MONGODB_URI: ATLAS });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.env.MONGODB_DB_NAME, 'unbox_love');
      assert.equal(r.env.NODE_ENV, 'development');
    }
  });

  it('accepts a local mongodb:// URI outside production', () => {
    const r = parseEnv({ MONGODB_URI: 'mongodb://localhost:27017', NODE_ENV: 'development' });
    assert.equal(r.ok, true);
  });

  it('accepts a custom database name and trims whitespace', () => {
    const r = parseEnv({ MONGODB_URI: `  ${ATLAS}  `, MONGODB_DB_NAME: ' unbox_love_test ' });
    assert.equal(r.ok, true);
    if (r.ok) {
      assert.equal(r.env.MONGODB_URI, ATLAS);
      assert.equal(r.env.MONGODB_DB_NAME, 'unbox_love_test');
    }
  });

  it('accepts an Atlas URI in production', () => {
    assert.equal(parseEnv({ MONGODB_URI: ATLAS, NODE_ENV: 'production' }).ok, true);
  });
});

describe('parseEnv â€” rejected configurations', () => {
  it('reports a missing URI by name', () => {
    assert.deepEqual(problemsOf({}), [{ name: 'MONGODB_URI', reason: 'is required' }]);
  });

  it('rejects an empty URI', () => {
    const p = problemsOf({ MONGODB_URI: '' });
    assert.equal(p[0].name, 'MONGODB_URI');
  });

  it('rejects a non-MongoDB scheme', () => {
    const p = problemsOf({ MONGODB_URI: 'https://example.com' });
    assert.match(p[0].reason, /mongodb/);
  });

  it('rejects the unedited placeholder from .env.example', () => {
    const p = problemsOf({ MONGODB_URI: 'mongodb+srv://<db-user>:<db-password>@<cluster-host>/?retryWrites=true&w=majority' });
    assert.match(p[0].reason, /placeholder/);
  });

  it('rejects a local database in production (localhost, loopback, IPv6, 0.0.0.0)', () => {
    for (const host of ['localhost', 'LOCALHOST', '127.0.0.1', '127.0.0.2', '[::1]', '0.0.0.0']) {
      const p = problemsOf({ MONGODB_URI: `mongodb://user:pw@${host}:27017/x`, NODE_ENV: 'production' });
      assert.match(p[0].reason, /localhost in production/, host);
    }
    // without credentials, too
    assert.equal(parseEnv({ MONGODB_URI: 'mongodb://[::1]:27017', NODE_ENV: 'production' }).ok, false);
  });

  it('does not mistake a real host that merely starts with 127 or "localhost" for a local one', () => {
    for (const host of ['127.example.com', 'localhost.example.com', 'db-localhost.example.net']) {
      const r = parseEnv({ MONGODB_URI: `mongodb://user:pw@${host}:27017/x`, NODE_ENV: 'production' });
      assert.equal(r.ok, true, host);
    }
  });

  it('rejects a bad database name and a bad NODE_ENV', () => {
    const p = problemsOf({ MONGODB_URI: ATLAS, MONGODB_DB_NAME: 'bad name!', NODE_ENV: 'banana' });
    assert.deepEqual(p.map((x) => x.name).sort(), ['MONGODB_DB_NAME', 'NODE_ENV']);
  });

  it('reports every problem at once', () => {
    const p = problemsOf({ MONGODB_URI: 'nope', MONGODB_DB_NAME: '' });
    assert.deepEqual(p.map((x) => x.name).sort(), ['MONGODB_DB_NAME', 'MONGODB_URI']);
  });
});

describe('parseEnv â€” secrets never appear in errors', () => {
  it('does not echo a URI containing a password', () => {
    const secret = 'S3cretPassw0rd-DO-NOT-LEAK';
    const attempts: Record<string, string>[] = [
      { MONGODB_URI: `postgres://admin:${secret}@db.example.com/x` },
      { MONGODB_URI: `mongodb://admin:${secret}@localhost/x`, NODE_ENV: 'production' },
      { MONGODB_URI: `mongodb+srv://<user>:${secret}@c.example.net/x` },
      // the secret itself would be a valid database name, so add one illegal character
      { MONGODB_URI: ATLAS.replace('S3cretPassw0rd', secret), MONGODB_DB_NAME: secret + '!' },
    ];
    for (const a of attempts) {
      const out = JSON.stringify(problemsOf(a));
      assert.equal(out.includes(secret), false, 'leaked in: ' + out);
    }
  });

  it('does not echo an invalid NODE_ENV value', () => {
    const out = JSON.stringify(problemsOf({ MONGODB_URI: ATLAS, NODE_ENV: 'banana-value' }));
    assert.equal(out.includes('banana-value'), false);
  });
});

describe('Vercel Preview database isolation', () => {
  const PREVIEW = 'mongodb+srv://staging:fakepass@cluster0.6yej5dk.mongodb.net/';

  it('accepts a dedicated Preview URI without requiring Production URI', () => {
    const r = parseEnv({
      NODE_ENV: 'production',
      VERCEL_ENV: 'preview',
      PREVIEW_MONGODB_URI: PREVIEW,
    });
    assert.equal(r.ok, true);
  });

  it('rejects Preview when its dedicated URI is missing, even if Production URI exists', () => {
    const p = problemsOf({
      NODE_ENV: 'production',
      VERCEL_ENV: 'preview',
      MONGODB_URI: ATLAS,
    });
    assert.ok(p.some((x) => x.name === 'PREVIEW_MONGODB_URI'));
  });

  it('rejects the known Production Atlas host for Preview', () => {
    const productionUri =
      'mongodb+srv://staging:fakepass@cluster0.cs55qvs.mongodb.net/';
    const p = problemsOf({
      NODE_ENV: 'production',
      VERCEL_ENV: 'preview',
      PREVIEW_MONGODB_URI: productionUri,
    });
    assert.ok(p.some((x) => x.name === 'PREVIEW_MONGODB_URI'));
  });

  it('continues accepting the Production URI in Production', () => {
    const r = parseEnv({
      NODE_ENV: 'production',
      VERCEL_ENV: 'production',
      MONGODB_URI: ATLAS,
      MONGODB_DB_NAME: 'unbox_love',
    });
    assert.equal(r.ok, true);
  });

  it('does not expose Preview connection credentials in errors', () => {
    const secret = 'preview-secret-must-not-leak';
    const p = problemsOf({
      NODE_ENV: 'production',
      VERCEL_ENV: 'preview',
      PREVIEW_MONGODB_URI: `mongodb+srv://user:${secret}@cluster0.cs55qvs.mongodb.net/`,
    });
    assert.equal(JSON.stringify(p).includes(secret), false);
  });
});

