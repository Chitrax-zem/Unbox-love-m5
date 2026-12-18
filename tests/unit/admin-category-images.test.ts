import assert from 'node:assert/strict';
import { it } from 'node:test';
import { cleanupImages } from '../../src/lib/admin/cleanup';
import * as h from '../../src/lib/admin/handlers';
import { listVisibleCategories } from '../../src/lib/catalogue/service';
import { adminWorld, CAT_A, CLOUD, ownedImage, publicCatalogueOf } from './helpers/admin-fixtures';

type World = Awaited<ReturnType<typeof adminWorld>>;
const path = '/api/admin/categories';
const base = { name: 'Birthday Boxes', slug: 'birthday-boxes' };
const create = (w: World, image: unknown) => h.handleCreateCategory(w.provider, w.request(path, { body: { ...base, image } }));
const patch = (w: World, body: unknown) =>
  h.handleUpdateCategory(w.provider, w.request(path + '/' + CAT_A, { method: 'PATCH', body }), CAT_A);
const visible = async (w: World) => (await listVisibleCategories(publicCatalogueOf(w.mem))).items;

it('creates a category from an owner upload and shows its cover before it has products', async () => {
  const w = await adminWorld();
  const form = new FormData();
  form.append('file', new Blob([Uint8Array.of(137,80,78,71,13,10,26,10,0,0,0,13,73,72,68,82)], { type: 'image/png' }), 'cover.png');
  const req = w.request('/api/admin/uploads', { method: 'POST', contentType: null, rawBody: '' });
  const headers = new Headers(req.headers);
  headers.delete('content-type');
  const upload = await h.handleUploadImage(w.provider, new Request(req.url, { method: 'POST', headers, body: form }));
  assert.equal(upload.status, 201);
  const file = (upload.body as { image: { url: string; publicId: string } }).image;
  const image = { ...file, alt: 'Ribbon and birthday card' };
  const saved = await create(w, image);
  assert.equal(saved.status, 201);
  assert.deepEqual((saved.body as { category: { image: unknown } }).category.image, image);
  const row = (await visible(w)).find(c => c.slug === base.slug);
  assert.deepEqual(row?.image, { url: file.url, alt: image.alt });
  const list = await h.handleListCategories(w.provider, w.request(path, { method: 'GET' }));
  assert.ok((list.body as { items: { image?: { publicId: string } }[] }).items.some(c => c.image?.publicId === file.publicId));
});

it('keeps, hides, replaces and removes a cover without changing legacy response shapes', async () => {
  const w = await adminWorld();
  const first = ownedImage(1, '');
  assert.equal((await patch(w, { image: first })).status, 200);
  assert.equal((await patch(w, { name: 'New title', visible: false })).status, 200);
  assert.equal((await visible(w)).some(c => c.name === 'New title'), false);
  assert.deepEqual(w.mem.categories.get(CAT_A)?.image, first);
  await patch(w, { visible: true });
  const row = async () => (await visible(w)).find(c => c.name === 'New title');
  assert.deepEqual((await row())?.image, { url: first.url, alt: 'New title' });
  await patch(w, { image: ownedImage(2) });
  assert.equal((await row())?.image?.url, ownedImage(2).url);
  assert.equal((await patch(w, { image: null })).status, 200);
  assert.equal(Object.hasOwn((await row())!, 'image'), false);
});

it('rejects outside URLs, mismatched IDs, unsupported formats and extra image fields on create and edit', async () => {
  const w = await adminWorld();
  const img = ownedImage(7);
  for (const image of [
    { ...img, url: 'https://other.example/abc.jpg' }, { ...img, url: img.url.replace('demo-cloud','another') },
    { ...img, publicId: ownedImage(2).publicId }, { ...img, url: img.url.replace('.jpg','.svg') },
    { ...img, hidden: true }, { ...img, alt: 'x'.repeat(201) }, { url: img.url }, 'bad',
  ]) {
    assert.equal((await create(w, image)).status, 400);
    assert.equal((await patch(w, { image })).status, 400);
  }
  assert.equal(w.mem.categories.size, 2);
  assert.equal(w.mem.categories.get(CAT_A)?.image, undefined);
});

it('allows existing photos and ordinary edits while uploads are offline', async () => {
  const w = await adminWorld();
  await patch(w, { image: ownedImage(3) });
  w.deps.cloudinary = null;
  assert.equal((await patch(w, { order: 3 })).status, 200);
  assert.equal((await patch(w, { image: ownedImage(4) })).status, 400);
  assert.equal((await create(w, ownedImage(5))).status, 400);
  assert.equal((await patch(w, { image: null })).status, 200);
  assert.equal((await create(w, null)).status, 201);
});

it('retains a product asset when a hidden category still uses it', async () => {
  const w = await adminWorld();
  const image = ownedImage(17);
  await patch(w, { image, visible: false });
  const outcome = await cleanupImages(w.mem.repo, CLOUD, [image.publicId], w.cloud.fetchImpl);
  assert.equal(outcome.retainedShared, 1);
  assert.equal(w.cloud.requests.length, 0);
});
