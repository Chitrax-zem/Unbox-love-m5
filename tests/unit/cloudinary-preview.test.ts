import assert from 'node:assert/strict';
import { it } from 'node:test';
import { checkImages, destroyImage, isOwnedImage, uploadImage } from '../../src/lib/admin/cloudinary';
import { cleanupImages } from '../../src/lib/admin/cleanup';
import { memoryAdminRepo } from './helpers/admin-fixtures';

const cfg = { cloudName: 'fixture', apiKey: '123', apiSecret: 'fixture-only', preview: true };
const folder = 'unbox-love-preview/products';
const image = (publicId: string) => ({ publicId, url: 'https://res.cloudinary.com/fixture/image/upload/v1/' + publicId + '.jpg' });
const live = image('unbox-love/products/original');
const test = image(folder + '/sample');

it('assigns distinct preview IDs, disables overwrite and matches the returned ID', async () => {
  const send = async (_url: string, init?: RequestInit) => {
    const form = init?.body as FormData;
    assert.equal(form.get('asset_folder'), folder);
    assert.equal(form.get('overwrite'), 'false');
    const id = String(form.get('public_id'));
    assert.ok(id.startsWith(folder + '/'));
    return Response.json({ public_id: id, secure_url: image(id).url });
  };
  const upload = () => uploadImage(cfg, new Uint8Array([1]), 'image/jpeg', send);
  assert.notEqual((await upload()).publicId, (await upload()).publicId);
  await assert.rejects(uploadImage(cfg, new Uint8Array([1]), 'image/jpeg', async () =>
    Response.json({ public_id: test.publicId, secure_url: test.url })), /bad_response/);
});

it('keeps imported URLs but refuses new production images or changed IDs in preview', () => {
  assert.ok(isOwnedImage(live, cfg.cloudName));
  assert.ok(!isOwnedImage(test, cfg.cloudName));
  assert.equal(checkImages([test], [], cfg).length, 0);
  assert.equal(checkImages([live], [], cfg).length, 1);
  const imported = { url: live.url };
  assert.equal(checkImages([imported], [imported], cfg).length, 0);
  assert.equal(checkImages([live], [imported], cfg).length, 1);
});

it('never calls Cloudinary destroy from preview, even after a product loses its photo', async () => {
  let calls = 0;
  const send = async () => { calls++; return Response.json({ result: 'ok' }); };
  const { repo } = memoryAdminRepo();
  const ids = [live.publicId, test.publicId];
  for (const id of ids) assert.equal(await destroyImage(cfg, id, send), false);
  assert.deepEqual(await cleanupImages(repo, cfg, ids, send),
    { requested: 1, pending: 1, removed: 0, retainedShared: 0 });
  assert.equal(calls, 0);
});
