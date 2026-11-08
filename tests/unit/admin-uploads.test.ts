import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { checkImages, CloudinaryError, destroyImage, isOwnedImage, parseCloudinaryEnv, removedPublicIds, signParams, uploadImage } from '../../src/lib/admin/cloudinary';
import { MAX_UPLOAD_BYTES } from '../../src/lib/admin/constants';
import { readImageUpload, sniffImageType } from '../../src/lib/admin/upload';
import * as h from '../../src/lib/admin/handlers';
import { quietly } from './helpers/auth-fixtures';
import { adminWorld, CLOUD, fakeCloudinary, ownedImage } from './helpers/admin-fixtures';

const PNG = Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52]);
const JPG = Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46, 0x49, 0x46]);
const WEBP = Uint8Array.from([0x52, 0x49, 0x46, 0x46, 1, 0, 0, 0, 0x57, 0x45, 0x42, 0x50, 0x56, 0x50]);
const GIF = new TextEncoder().encode('GIF89a......');
const SVG = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>');
const TEXT = new TextEncoder().encode('just some text pretending to be a photo');

type W = Awaited<ReturnType<typeof adminWorld>>;
const upload = (w: W, bytes: Uint8Array | null, o: { who?: 'owner' | 'customer' | 'anon'; csrf?: boolean; name?: string; type?: string; extra?: [string, string | Blob][] } = {}) => {
  const form = new FormData();
  if (bytes) form.append('file', new Blob([bytes as BlobPart], { type: o.type ?? 'image/png' }), o.name ?? 'photo.png');
  for (const [k, v] of o.extra ?? []) form.append(k, v);
  const base = w.request('/api/admin/uploads', { who: o.who ?? 'owner', csrf: o.csrf ?? true, method: 'POST', contentType: null, rawBody: '' });
  const headers = new Headers(base.headers);
  headers.delete('content-type');
  return h.handleUploadImage(w.provider, new Request(base.url, { method: 'POST', headers, body: form }));
};
const err = (r: h.ApiResult) => (r.body as { error?: { code: string; message: string } }).error;

describe('image upload endpoint', () => {
  it('rejects anonymous, customer and CSRF-less requests before looking at the file', async () => {
    const w = await adminWorld();
    assert.equal((await upload(w, PNG, { who: 'anon' })).status, 401);
    assert.equal((await upload(w, PNG, { who: 'customer' })).status, 403);
    assert.equal((await upload(w, PNG, { csrf: false })).status, 403);
    assert.equal(w.cloud.requests.length, 0);
  });

  it('answers a clear 503 (and never pretends) when Cloudinary is not configured', async () => {
    const w = await adminWorld({ cloudinary: null });
    const r = await upload(w, PNG);
    assert.equal(r.status, 503);
    assert.equal(err(r)?.code, 'uploads_not_configured');
    assert.match(err(r)!.message, /CLOUDINARY_CLOUD_NAME/);
    assert.equal(w.cloud.requests.length, 0);
  });

  it('accepts real JPEG, PNG and WebP and returns only url + publicId', async () => {
    for (const bytes of [JPG, PNG, WEBP]) {
      const w = await adminWorld();
      const r = await upload(w, bytes);
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const image = (r.body as { image: { url: string; publicId: string } }).image;
      assert.deepEqual(Object.keys(image).sort(), ['publicId', 'url']);
      assert.ok(isOwnedImage(image, CLOUD.cloudName));
    }
  });

  it('rejects files that are not real JPEG/PNG/WebP — whatever name or type the client claims', async () => {
    const w = await adminWorld();
    for (const [bytes, name, type] of [
      [TEXT, 'photo.jpg', 'image/jpeg'], [SVG, 'x.svg', 'image/svg+xml'], [SVG, 'x.png', 'image/png'], [GIF, 'x.gif', 'image/gif'],
      [TEXT, 'run.exe', 'application/octet-stream'], [new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d]), 'doc.png', 'image/png'], // %PDF-
    ] as [Uint8Array, string, string][]) {
      const r = await upload(w, bytes, { name, type });
      assert.equal(r.status, 415, name);
      assert.equal(err(r)?.code, 'unsupported_image_type');
    }
    assert.equal(w.cloud.requests.length, 0);
  });

  it('rejects an oversized file (413) without uploading, and accepts one at the limit', async () => {
    const w = await adminWorld();
    const big = new Uint8Array(MAX_UPLOAD_BYTES + 1); big.set(PNG);
    const r = await upload(w, big);
    assert.equal(r.status, 413);
    assert.equal(err(r)?.code, 'file_too_large');
    const exact = new Uint8Array(MAX_UPLOAD_BYTES); exact.set(PNG);
    assert.equal((await upload(w, exact)).status, 201);
    assert.equal(w.cloud.requests.length, 1);
  });

  it('caps the body while streaming even when Content-Length is absent or lies', async () => {
    const huge = new Uint8Array(MAX_UPLOAD_BYTES * 2 + 100_000); huge.set(PNG);
    const form = new FormData(); form.append('file', new Blob([huge as BlobPart], { type: 'image/png' }), 'a.png');
    const req = new Request('https://x.example/u', { method: 'POST', body: form, headers: { 'content-length': '10' } });
    const r = await readImageUpload(req);
    assert.equal(r.ok, false);
    if (!r.ok) assert.equal(r.status, 413);
  });

  it('STOPS READING as soon as the limit is exceeded: an endless body without Content-Length is never buffered', async () => {
    let pulled = 0;
    const CHUNK = 1024 * 1024;
    const stream = new ReadableStream<Uint8Array>({ pull(controller) { pulled += 1; controller.enqueue(new Uint8Array(CHUNK)); if (pulled > 200) controller.close(); } });
    const req = new Request('https://x.example/u', { method: 'POST', headers: { 'content-type': 'multipart/form-data; boundary=zzz' }, body: stream, duplex: 'half' } as RequestInit);
    assert.equal(req.headers.get('content-length'), null);
    const r = await readImageUpload(req);
    assert.equal(r.ok, false);
    if (!r.ok) { assert.equal(r.status, 413); assert.equal(r.code, 'file_too_large'); }
    assert.ok(pulled <= 8, `read ${pulled} MiB before giving up; it must stop shortly after ${MAX_UPLOAD_BYTES / CHUNK} MiB`);
  });

  it('needs exactly one non-empty "file" field and multipart content', async () => {
    const w = await adminWorld();
    assert.equal((await upload(w, null)).status, 400);
    assert.equal((await upload(w, new Uint8Array(0))).status, 400);
    assert.equal((await upload(w, PNG, { extra: [['file', new Blob([PNG as BlobPart])]] })).status, 400);
    assert.equal((await upload(w, null, { extra: [['file', 'not a file']] })).status, 400);
    const json = await h.handleUploadImage(w.provider, w.request('/api/admin/uploads', { method: 'POST', body: { file: 'x' } }));
    assert.equal(json.status, 415);
  });

  it('never leaks the API secret: not in the response, not in the outgoing form, not in logs', async () => {
    const w = await adminWorld();
    const { result, logged } = await quietly(() => upload(w, PNG));
    assert.equal(result.status, 201);
    assert.equal(JSON.stringify(result.body).includes(CLOUD.apiSecret), false);
    for (const { form } of w.cloud.requests) {
      for (const [k, v] of form.entries()) {
        assert.equal(typeof v === 'string' && v.includes(CLOUD.apiSecret), false, k);
      }
      assert.equal(form.get('api_secret'), null);
    }
    assert.equal(logged.includes(CLOUD.apiSecret), false);
  });

  it('turns Cloudinary failures (rejected, unreachable, garbage, foreign-cloud URL) into a generic 502', async () => {
    for (const fail of ['reject', 'throw', 'garbage', 'wrong_cloud'] as const) {
      const w = await adminWorld({ cloudFail: { fail } });
      const { result, logged } = await quietly(() => upload(w, PNG));
      assert.equal(result.status, 502, fail);
      assert.equal(err(result)?.code, 'upload_failed');
      assert.equal(/secret-host|secret-detail|attacker-cloud|Invalid Signature/.test(JSON.stringify(result.body) + logged), false, fail);
    }
  });
});

describe('Cloudinary client', () => {
  it('signs exactly like Cloudinary documents (sorted k=v pairs + secret, SHA-1)', () => {
    // Example from Cloudinary's "Generating authentication signatures" documentation.
    assert.equal(signParams({ eager: 'w_400,h_300,c_pad|w_260,h_200,c_crop', public_id: 'sample_image', timestamp: 1315060510 }, 'abcd'), 'bfd09f95f331f558cbd1320e67aa8d488770583e');
    // order-independent and ignores empty values
    assert.equal(signParams({ b: '2', a: '1', c: '' }, 's'), createHash('sha1').update('a=1&b=2s').digest('hex'));
  });

  it('uploads with a signed request to the fixed Cloudinary host, with format + folder inside the signature', async () => {
    const c = fakeCloudinary();
    const out = await uploadImage(CLOUD, PNG, 'image/png', c.fetchImpl, 1700000000);
    assert.match(out.url, /^https:\/\/res\.cloudinary\.com\/demo-cloud\/image\/upload\//);
    const [req] = c.requests;
    assert.equal(req.url, 'https://api.cloudinary.com/v1_1/demo-cloud/image/upload');
    assert.equal(req.form.get('api_key'), CLOUD.apiKey);
    assert.equal(req.form.get('folder'), 'unbox-love/products');
    assert.equal(req.form.get('allowed_formats'), 'jpg,png,webp');
    assert.equal(req.form.get('signature'), signParams({ allowed_formats: 'jpg,png,webp', folder: 'unbox-love/products', timestamp: 1700000000 }, CLOUD.apiSecret));
  });

  it('throws only a content-free CloudinaryError', async () => {
    for (const fail of ['reject', 'throw', 'garbage', 'wrong_cloud'] as const) {
      await assert.rejects(() => uploadImage(CLOUD, PNG, 'image/png', fakeCloudinary({ fail }).fetchImpl), (e: unknown) => e instanceof CloudinaryError && !/secret|attacker|Invalid/.test(String((e as Error).message)));
    }
  });

  it('destroyImage only touches our own folder, never throws, and is true only when Cloudinary confirms', async () => {
    const c = fakeCloudinary();
    assert.equal(await destroyImage(CLOUD, 'unbox-love/products/a', c.fetchImpl), true);
    for (const bad of ['someone-else/b', '../../etc', 'unbox-love/products/../x', '']) assert.equal(await destroyImage(CLOUD, bad, c.fetchImpl), false, bad);
    assert.equal(c.requests.length, 1, 'only the valid id caused a request');
    assert.equal(await destroyImage(CLOUD, 'unbox-love/products/a', fakeCloudinary({ fail: 'throw' }).fetchImpl), false);
    assert.equal(await destroyImage(CLOUD, 'unbox-love/products/a', fakeCloudinary({ fail: 'reject' }).fetchImpl), false);
    assert.equal(await destroyImage(CLOUD, 'unbox-love/products/a', fakeCloudinary({ fail: 'destroy_error' }).fetchImpl), false, 'an unexpected result is NOT success');
    assert.equal(await destroyImage(CLOUD, 'unbox-love/products/a', fakeCloudinary({ fail: 'destroy_not_found' }).fetchImpl), true, 'already gone counts as removed');
  });

  it('parseCloudinaryEnv reports names only and rejects placeholders', () => {
    const ok = parseCloudinaryEnv({ CLOUDINARY_CLOUD_NAME: 'demo-cloud', CLOUDINARY_API_KEY: '123456789012345', CLOUDINARY_API_SECRET: 'abcdefghij-0123' });
    assert.equal(ok.ok, true);
    const none = parseCloudinaryEnv({});
    assert.deepEqual(none.ok ? [] : none.problems.map((p) => p.name), ['CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY', 'CLOUDINARY_API_SECRET']);
    const ph = parseCloudinaryEnv({ CLOUDINARY_CLOUD_NAME: '<cloud-name>', CLOUDINARY_API_KEY: '<api-key>', CLOUDINARY_API_SECRET: '<api-secret>' });
    assert.equal(ph.ok, false);
    const bad = parseCloudinaryEnv({ CLOUDINARY_CLOUD_NAME: 'evil.com/x?', CLOUDINARY_API_KEY: '12 3', CLOUDINARY_API_SECRET: 'Zq9x' });
    assert.equal(bad.ok, false);
    assert.equal(/evil|Zq9x|12 3/.test(JSON.stringify(bad)), false, 'values must never appear in the report');
  });

  it('image ownership, policy and cleanup helpers', () => {
    assert.equal(isOwnedImage(ownedImage(1), 'demo-cloud'), true);
    assert.equal(isOwnedImage(ownedImage(1), 'other-cloud'), false);
    assert.equal(isOwnedImage({ url: ownedImage(1).url }, 'demo-cloud'), false);
    assert.equal(isOwnedImage({ ...ownedImage(1), publicId: 'unbox-love/products/../x' }, 'demo-cloud'), false);
    assert.equal(isOwnedImage({ ...ownedImage(1), url: ownedImage(1).url + '?a=b' }, 'demo-cloud'), false);
    assert.deepEqual(checkImages([ownedImage(1)], new Set(), { cloudName: null }).map((p) => p.field), ['images.0.url']);
    assert.deepEqual(checkImages([{ url: 'https://old.example/a.jpg' }], new Set(['https://old.example/a.jpg']), { cloudName: 'demo-cloud' }), []);
    assert.deepEqual(removedPublicIds([{ publicId: 'a' }, { publicId: 'b' }, {}], [{ publicId: 'b' }]), ['a']);
  });

  it('sniffImageType reads the bytes, not the name', () => {
    assert.equal(sniffImageType(JPG), 'image/jpeg');
    assert.equal(sniffImageType(PNG), 'image/png');
    assert.equal(sniffImageType(WEBP), 'image/webp');
    for (const x of [GIF, SVG, TEXT, new Uint8Array(0), new Uint8Array([0xff, 0xd8])]) assert.equal(sniffImageType(x), null);
  });
});
