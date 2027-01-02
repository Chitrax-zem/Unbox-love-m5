import assert from 'node:assert/strict';
import { it } from 'node:test';
import { adminFetch, uploadProductImage } from '../../src/app/admin/_components/api';

it('catalogue writes require a matching saved record and never retry an ambiguous response', async t => {
  const id = 'a'.repeat(24);
  const replies = [
    new Response('<html>Unavailable</html>'), Response.json({}), Response.json({ product: { id: 'wrong' } }),
    Response.json({ id: 'wrong' }), Response.json({ product: { id } }), Response.json({ category: { id } }),
    Response.json({ id }), Response.json({ deleted: true, id }),
  ];
  const fetch = t.mock.method(globalThis, 'fetch', async () => replies.shift());
  for (const [method, path, ok] of [
    ['POST', 'products', false], ['POST', 'categories', false], ['PATCH', 'inventory/' + id, false],
    ['DELETE', 'categories/' + id, false], ['PATCH', 'products/' + id, true],
    ['POST', 'categories', true], ['DELETE', 'categories/' + id, true], ['DELETE', 'products/' + id, true],
  ] as const) {
    const result = await adminFetch('fixture', method, '/api/admin/' + path);
    assert.equal(result.ok, ok);
    if (!result.ok) assert.equal(result.code, 'unconfirmed');
  }
  assert.equal(fetch.mock.callCount(), 8);
});

it('upload needs both an image URL and a public ID, and malformed errors cannot crash the form', async t => {
  const image = { url: 'https://example.test/rose.jpg', publicId: 'rose' };
  const replies = [Response.json({ image: { url: image.url } }), Response.json({ image }),
    Response.json({ error: { message: {}, problems: [null, { field: 'name', reason: 'required' }] } }, { status: 400 })];
  t.mock.method(globalThis, 'fetch', async () => replies.shift());
  const file = new File(['fixture'], 'rose.jpg');
  assert.equal((await uploadProductImage('fixture', file)).ok, false);
  assert.equal((await uploadProductImage('fixture', file)).ok, true);
  const result = await adminFetch('fixture', 'POST', '/api/admin/products');
  assert.ok(!result.ok);
  assert.equal(typeof result.message, 'string');
  assert.deepEqual(result.problems, [{ field: 'name', reason: 'required' }]);
});
