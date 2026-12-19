import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { handleGetProduct, handleListCategories, handleListProducts } from '../../src/lib/catalogue/handlers';
import { memoryRepo, product } from '../helpers/catalogue-fixtures';

const pub = product({ name: 'Fixture Handler Product' });
const draft = product({ name: 'Fixture Handler Draft', status: 'draft' });
const repo = memoryRepo([pub, draft]);
const provide = async () => repo;

async function quietly<T>(fn: () => Promise<T>): Promise<{ result: T; logged: unknown[][] }> {
  const original = console.error;
  const logged: unknown[][] = [];
  console.error = (...a: unknown[]) => { logged.push(a); };
  try { return { result: await fn(), logged }; } finally { console.error = original; }
}

describe('HTTP mapping', () => {
  it('200 for a valid product list without caching stock levels', async () => {
    const r = await handleListProducts(provide, new URLSearchParams('limit=5'));
    assert.equal(r.status, 200);
    assert.equal(r.headers['Cache-Control'], 'no-store');
    assert.deepEqual((r.body as { items: { name: string }[] }).items.map((i) => i.name), ['Fixture Handler Product']);
  });
  it('400 with field problems for an invalid query, never cached', async () => {
    const r = await handleListProducts(provide, new URLSearchParams('page=0&sort=zzz'));
    assert.equal(r.status, 400);
    assert.equal(r.headers['Cache-Control'], 'no-store');
    const err = (r.body as { error: { code: string; problems: { field: string }[] } }).error;
    assert.equal(err.code, 'invalid_query');
    assert.deepEqual(err.problems.map((p) => p.field).sort(), ['page', 'sort']);
  });
  it('200 for a published product, 404 for a draft and for a missing one with the SAME body', async () => {
    const detail = await handleGetProduct(provide, pub.slug);
    assert.equal(detail.status, 200);
    assert.equal(detail.headers['Cache-Control'], 'no-store');
    const d = await handleGetProduct(provide, draft.slug);
    const m = await handleGetProduct(provide, 'no-such-product');
    assert.equal(d.status, 404);
    assert.deepEqual(d.body, m.body);
  });
  it('400 for a malformed identifier', async () => {
    assert.equal((await handleGetProduct(provide, 'Not A Slug')).status, 400);
  });
  it('lists visible categories only', async () => {
    const r = await handleListCategories(provide);
    assert.equal(r.status, 200);
    assert.match(r.headers['Cache-Control'], /s-maxage=30/);
    const slugs = (r.body as { items: { slug: string }[] }).items.map((c) => c.slug);
    assert.deepEqual(slugs, ['fixture-cat-a', 'fixture-cat-b']);
  });
});

describe('failures are clean 503s that leak nothing', () => {
  const secret = 'mongodb+srv://user:S3cretPw@cluster0.abcde.mongodb.net';
  it('when the database/connection fails', async () => {
    const failing = async () => { throw Object.assign(new Error('connect failed for ' + secret), { name: 'MongoServerSelectionError' }); };
    const { result, logged } = await quietly(() => handleListProducts(failing, new URLSearchParams()));
    assert.equal(result.status, 503);
    assert.equal(JSON.stringify(result.body).includes('S3cret'), false);
    assert.equal(JSON.stringify(logged).includes('S3cret'), false, 'server log must not contain the message either');
    assert.equal(result.headers['Cache-Control'], 'no-store');
  });
  it('when a query throws mid-request (single product and categories too)', async () => {
    const broken = async () => ({ ...repo, async findPublishedProduct() { throw new Error(secret); }, async listVisibleCategories() { throw new Error(secret); } });
    for (const run of [() => handleGetProduct(broken, pub.slug), () => handleListCategories(broken)]) {
      const { result } = await quietly(run);
      assert.equal(result.status, 503);
      assert.equal(JSON.stringify(result.body).includes('S3cret'), false);
    }
  });
});
