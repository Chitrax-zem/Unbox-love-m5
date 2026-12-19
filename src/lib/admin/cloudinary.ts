/**
 * Cloudinary integration WITHOUT the SDK (no new dependency): environment validation, request
 * signing, a signed server-side upload, best-effort deletion, and the rule that decides which image
 * URLs a product may reference.
 *
 *  - The API secret is read only on the server (these variables are never NEXT_PUBLIC_*) and is
 *    only ever used to compute a signature; it is never returned, logged or sent to the browser.
 *  - Uploads are SERVER-MEDIATED: the browser sends the file to our API, which validates it and
 *    uploads it. Allowed formats and the target folder are part of the SIGNED parameters.
 *  - `checkImages` makes saved product images come from OUR cloud + folder, so a client cannot
 *    save an arbitrary external URL and bypass the upload validation.
 *  - Cloudinary requests use the SHA-1 signature, which is Cloudinary's default scheme.
 */
import { createHash, randomUUID } from 'node:crypto';
import { z } from 'zod/v4';
import type { Problem } from '../catalogue/schemas';
import { CLOUDINARY_ALLOWED_FORMATS, CLOUDINARY_FOLDER, type AllowedImageType } from './constants';

export type CloudinaryConfig = { cloudName: string; apiKey: string; apiSecret: string; preview?: boolean };

/** The three server-only variables (names are listed in .env.example and checked by its test). */
export const cloudinaryEnvSchema = z.object({
  CLOUDINARY_CLOUD_NAME: z.string().optional(),
  CLOUDINARY_API_KEY: z.string().optional(),
  CLOUDINARY_API_SECRET: z.string().optional(),
});

export type CloudinaryEnvProblem = { name: string; reason: string };
export type CloudinaryEnvResult = { ok: true; config: CloudinaryConfig } | { ok: false; problems: CloudinaryEnvProblem[] };

const CLOUD_NAME_RE = /^[a-z0-9][a-z0-9_-]{1,62}$/i;
const API_KEY_RE = /^[A-Za-z0-9_-]{6,64}$/;

/** Reports variable NAMES and fixed reasons only — never a value. */
export function parseCloudinaryEnv(env: Record<string, string | undefined>): CloudinaryEnvResult {
  const problems: CloudinaryEnvProblem[] = [];
  const check = (name: string, valid: (v: string) => boolean, why: string) => {
    const v = (env[name] ?? '').trim();
    if (!v) problems.push({ name, reason: 'is not set' });
    else if (/[<>]/.test(v)) problems.push({ name, reason: 'still contains a <placeholder> — replace it with the real value' });
    else if (!valid(v)) problems.push({ name, reason: why });
  };
  check('CLOUDINARY_CLOUD_NAME', (v) => CLOUD_NAME_RE.test(v), 'is not a valid Cloudinary cloud name');
  check('CLOUDINARY_API_KEY', (v) => API_KEY_RE.test(v), 'is not a valid API key');
  check('CLOUDINARY_API_SECRET', (v) => v.length >= 10 && !/\s/.test(v), 'is too short or contains spaces');
  if (problems.length) return { ok: false, problems };
  return { ok: true, config: { cloudName: env.CLOUDINARY_CLOUD_NAME!.trim(), apiKey: env.CLOUDINARY_API_KEY!.trim(), apiSecret: env.CLOUDINARY_API_SECRET!.trim() } };
}

/** Cloudinary's signature: sorted `k=v` pairs joined with `&`, the secret appended, SHA-1 hex. */
export function signParams(params: Record<string, string | number>, apiSecret: string): string {
  const toSign = Object.keys(params)
    .filter((k) => String(params[k]) !== '')
    .sort()
    .map((k) => `${k}=${params[k]}`)
    .join('&');
  return createHash('sha1').update(toSign + apiSecret).digest('hex');
}

export class CloudinaryError extends Error {
  readonly code: string;
  constructor(readonly kind: 'rejected' | 'unreachable' | 'bad_response',
    detail: 'network' | 'timeout' | 'json' | 'id' | 'url' | 'key' | 'signature' | 'cloud' | 'format' | 'size' | 'other' = 'other',
    status?: number) {
    super(`cloudinary ${kind}`); // never includes a response body, URL or credential
    this.name = 'CloudinaryError';
    // The admin logger prints code. Never forward provider text or request parameters.
    this.code = [kind, detail, status].filter(v => v !== undefined).join('_');
  }
}

type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;
const TIMEOUT_MS = 20_000;

export const imageUrlPrefix = (cloudName: string) => `https://res.cloudinary.com/${cloudName}/image/upload/`;
const PREVIEW_FOLDER = 'unbox-love-preview/products';
const PUBLIC_ID_RE = /^[A-Za-z0-9_-]+(?:\/[A-Za-z0-9_-]+)*$/;

/** True when `{url, publicId}` really points into OUR cloud and the product-image folder. */
export function isOwnedImage(img: { url: string; publicId?: string }, cloudName: string, preview = false): boolean {
  const id = img.publicId;
  if (!id || !isManagedPublicId(id, preview)) return false;
  if (!img.url.startsWith(imageUrlPrefix(cloudName))) return false;
  if (/[?#\\]/.test(img.url) || img.url.includes('..')) return false;
  if (preview) {
    const path = img.url.slice(imageUrlPrefix(cloudName).length).replace(/^v[0-9]+\//, '');
    return ['jpg', 'jpeg', 'png', 'webp'].some(ext => path === id + '.' + ext);
  }
  return img.url.includes('/' + id + '.');
}

export type ImagePolicy = { cloudName: string | null; preview?: boolean };

/**
 * Problems (field + fixed reason) for images that are not acceptable. Images already stored on the
 * product (same URL, plus matching public ID in preview) pass untouched, so editing other fields never trips on older data.
 */
export function checkImages(images: { url: string; publicId?: string }[], existing: readonly { url: string; publicId?: string }[], policy: ImagePolicy): Problem[] {
  const problems: Problem[] = [];
  images.forEach((img, i) => {
    if (existing.some(old => old.url === img.url && (!policy.preview || old.publicId === img.publicId))) return;
    if (!policy.cloudName) problems.push({ field: `images.${i}.url`, reason: 'image uploads are not configured on the server' });
    else if (!isOwnedImage(img, policy.cloudName, policy.preview)) problems.push({ field: `images.${i}.url`, reason: 'must be an image uploaded through the dashboard' });
  });
  return problems;
}

/** Cloudinary public ids that were on `before` but are no longer in `after` (candidates for cleanup). */
export function removedPublicIds(before: { publicId?: string }[], after: { publicId?: string }[]): string[] {
  const keep = new Set(after.map((i) => i.publicId).filter((x): x is string => !!x));
  return before.map((i) => i.publicId).filter((x): x is string => !!x && !keep.has(x));
}

async function post(url: string, form: FormData, fetchImpl: FetchLike): Promise<unknown> {
  let res: Response;
  try {
    res = await fetchImpl(url, { method: 'POST', body: form, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' });
  } catch (err) {
    throw new CloudinaryError('unreachable', err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : 'network');
  }
  if (!res.ok) {
    const hint = res.headers?.get('x-cld-error') ?? '';
    const detail = /api[ _-]?key/i.test(hint) ? 'key'
      : /signature|timestamp/i.test(hint) ? 'signature'
      : /cloud name/i.test(hint) ? 'cloud'
      : /format|invalid image/i.test(hint) ? 'format'
      : /too large|file size/i.test(hint) ? 'size' : 'other';
    throw new CloudinaryError('rejected', detail, res.status);
  }
  try { return await res.json(); } catch { throw new CloudinaryError('bad_response', 'json', res.status); }
}

const EXT: Record<AllowedImageType, string> = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp' };

/** Signed upload of already-validated bytes. Returns the verified secure URL + public id. */
export async function uploadImage(
  cfg: CloudinaryConfig, bytes: Uint8Array, type: AllowedImageType, fetchImpl: FetchLike = fetch, nowSec: number = Math.floor(Date.now() / 1000),
): Promise<{ url: string; publicId: string }> {
  const requestedId = cfg.preview ? PREVIEW_FOLDER + '/' + randomUUID() : undefined;
  const signed: Record<string, string | number> = requestedId
    ? { allowed_formats: CLOUDINARY_ALLOWED_FORMATS, asset_folder: PREVIEW_FOLDER,
        public_id: requestedId, overwrite: 'false', timestamp: nowSec }
    : { allowed_formats: CLOUDINARY_ALLOWED_FORMATS, folder: CLOUDINARY_FOLDER, timestamp: nowSec };
  const form = new FormData();
  form.set('file', new Blob([bytes as BlobPart], { type }), `upload.${EXT[type]}`);
  form.set('api_key', cfg.apiKey);
  for (const [k, v] of Object.entries(signed)) form.set(k, String(v));
  form.set('signature', signParams(signed, cfg.apiSecret));

  const body = (await post(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/upload`, form, fetchImpl)) as { secure_url?: unknown; public_id?: unknown };
  const url = typeof body?.secure_url === 'string' ? body.secure_url : '';
  const publicId = typeof body?.public_id === 'string' ? body.public_id : '';
  if (requestedId && publicId !== requestedId) throw new CloudinaryError('bad_response', 'id');
  if (!isOwnedImage({ url, publicId }, cfg.cloudName, cfg.preview)) throw new CloudinaryError('bad_response', 'url'); // never trust the remote reply blindly
  return { url, publicId };
}

/**
 * Deletes ONE asset from Cloudinary and reports honestly: true only when Cloudinary confirmed `ok` or
 * `not found` (already gone). Never throws; any other outcome (network error, rejection, odd reply) is false,
 * so the caller keeps the asset and reports the cleanup as pending. Only ever touches our own folder.
 */
export async function destroyImage(cfg: CloudinaryConfig, publicId: string, fetchImpl: FetchLike = fetch, nowSec: number = Math.floor(Date.now() / 1000)): Promise<boolean> {
  // Preview data cannot establish whether the live shop uses a shared asset.
  if (cfg.preview || !isManagedPublicId(publicId)) return false;
  try {
    const signed = { public_id: publicId, timestamp: nowSec };
    const form = new FormData();
    form.set('public_id', publicId);
    form.set('api_key', cfg.apiKey);
    form.set('timestamp', String(nowSec));
    form.set('signature', signParams(signed, cfg.apiSecret));
    const body = (await post(`https://api.cloudinary.com/v1_1/${cfg.cloudName}/image/destroy`, form, fetchImpl)) as { result?: unknown };
    return body?.result === 'ok' || body?.result === 'not found';
  } catch {
    return false;
  }
}

export const isManagedPublicId = (id: string, preview = false): boolean =>
  PUBLIC_ID_RE.test(id) && id.startsWith((preview ? PREVIEW_FOLDER : CLOUDINARY_FOLDER) + '/');
