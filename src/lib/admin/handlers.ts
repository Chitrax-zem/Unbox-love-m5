/**
 * Framework-free HTTP handlers for the owner dashboard API. Route files in src/app/api/admin/**
 * are thin wrappers around these. EVERY handler goes through `owner()`, which in this order:
 *
 *   1. builds dependencies (missing config / database => generic 503),
 *   2. `requireOwner`  -> 401 anonymous / forged / expired, 403 signed-in non-owner
 *      (the role is read from the database-backed session, never from the request),
 *   3. `requireCsrf`   -> for every state-changing method (origin check + per-session token),
 *   4. only then reads the body or touches the repository.
 *
 * Responses: `{ error: { code, message, problems? } }` for failures, plain objects otherwise; all
 * `Cache-Control: no-store`. Fixed messages only: no stack traces, database errors, secrets, or
 * submitted values.
 */
import { requireCsrf, requireOwner, type AuthSuccess } from '../auth/authz';
import { readJsonBody, type ApiResult } from '../auth/handlers';
import type { AuthDeps } from '../auth/types';
import type { Problem } from '../catalogue/schemas';
import { cleanupImages, NO_CLEANUP, type ImageCleanup } from './cleanup';
import { CloudinaryError, uploadImage, type CloudinaryConfig } from './cloudinary';
import { MAX_ADMIN_BODY_BYTES } from './constants';
import * as svc from './service';
import type { AdminRepo } from './types';
import { readImageUpload } from './upload';

export type AdminDeps = {
  auth: AuthDeps;
  repo: AdminRepo;
  /** null when Cloudinary is not (fully) configured. */
  cloudinary: CloudinaryConfig | null;
  fetchImpl?: (input: string, init?: RequestInit) => Promise<Response>;
  /** Clock (tests); defaults to the real time. */
  now?: () => Date;
};
export type AdminProvider = () => Promise<AdminDeps>;
export type { ApiResult };

const json = (status: number, body: unknown, extra: Record<string, string> = {}): ApiResult => ({ status, body, headers: { 'Cache-Control': 'no-store', ...extra } });
const fail = (status: number, code: string, message: string, problems?: Problem[]): ApiResult =>
  json(status, { error: { code, message, ...(problems ? { problems } : {}) } });

const STATUS_BY_KIND = { invalid: 400, not_found: 404, conflict: 409 } as const;
function fromResult<T>(r: svc.Result<T>, okStatus = 200): ApiResult {
  if (r.ok) return json(okStatus, r.data);
  return fail(STATUS_BY_KIND[r.kind], r.code, r.message, r.problems);
}

function logFailure(where: string, err: unknown) {
  const e = err as { name?: string; code?: string | number };
  console.error(`[admin] ${where} failed:`, e?.name ?? 'Error', e?.code ?? ''); // never the message: it can hold hosts/URIs
}
const isDbOutage = (err: unknown) => /^Mongo|^Mongoose/.test((err as { name?: string })?.name ?? '');

type Handler = (deps: AdminDeps, auth: AuthSuccess) => Promise<ApiResult>;

/** The single entry point: authenticate -> authorize -> CSRF (writes) -> run. */
async function owner(getDeps: AdminProvider, request: Request, fn: Handler): Promise<ApiResult> {
  let deps: AdminDeps;
  try {
    deps = await getDeps();
  } catch (err) {
    logFailure('configuration', err);
    return fail(503, 'unavailable', 'This service is temporarily unavailable. Please try again shortly.');
  }
  try {
    const auth = await requireOwner(deps.auth, request);
    if (!auth.ok) return auth.status === 403 ? fail(403, 'forbidden', 'You do not have permission to do this.') : fail(401, 'unauthenticated', 'Authentication required.');
    if (!['GET', 'HEAD', 'OPTIONS'].includes(request.method.toUpperCase())) {
      const bad = requireCsrf(deps.auth, request, auth);
      if (bad) return fail(403, 'csrf_failed', 'The request could not be verified.');
    }
    return await fn(deps, auth);
  } catch (err) {
    logFailure('request', err);
    return isDbOutage(err)
      ? fail(503, 'unavailable', 'The database is temporarily unavailable. Please try again shortly.')
      : fail(500, 'server_error', 'Something went wrong. Please try again.');
  }
}

const searchParamsOf = (request: Request) => new URL(request.url).searchParams;
const ctxOf = (d: AdminDeps): svc.Ctx => ({ repo: d.repo, policy: { cloudName: d.cloudinary?.cloudName ?? null, preview: !!d.cloudinary?.preview }, now: d.now ?? (() => new Date()) });

/**
 * Image cleanup AFTER a successful write. Never changes the success of the write, but the result is
 * reported honestly in `imageCleanup` (removed / retainedShared / pending) — never as a blanket success.
 */
async function cleanup(d: AdminDeps, ids: string[]): Promise<ImageCleanup> {
  if (!ids.length) return NO_CLEANUP;
  try {
    return await cleanupImages(d.repo, d.cloudinary, ids, d.fetchImpl);
  } catch (err) {
    logFailure('image cleanup', err);
    return { requested: ids.length, removed: 0, retainedShared: 0, pending: ids.length };
  }
}

// ---------------------------------------------------------------- dashboard
export const handleDashboard = (g: AdminProvider, r: Request) =>
  owner(g, r, async (d) => fromResult(await svc.getDashboard(d.repo)));

// ---------------------------------------------------------------- products
export const handleListProducts = (g: AdminProvider, r: Request) =>
  owner(g, r, async (d) => fromResult(await svc.listProducts(d.repo, searchParamsOf(r))));

export const handleGetProduct = (g: AdminProvider, r: Request, id: string) =>
  owner(g, r, async (d) => fromResult(await svc.getProduct(d.repo, id)));

export const handleCreateProduct = (g: AdminProvider, r: Request) =>
  owner(g, r, async (d) => {
    const body = await readJsonBody(r, MAX_ADMIN_BODY_BYTES);
    if (!body.ok) return body.result;
    return fromResult(await svc.createProduct(ctxOf(d), body.data), 201);
  });

export const handleUpdateProduct = (g: AdminProvider, r: Request, id: string) =>
  owner(g, r, async (d) => {
    const body = await readJsonBody(r, MAX_ADMIN_BODY_BYTES);
    if (!body.ok) return body.result;
    const res = await svc.updateProduct(ctxOf(d), id, body.data);
    if (!res.ok) return fromResult(res);
    const imageCleanup = await cleanup(d, res.data.removedPublicIds);
    return json(200, { product: res.data.product, imageCleanup });
  });

export const handleDeleteProduct = (g: AdminProvider, r: Request, id: string) =>
  owner(g, r, async (d) => {
    const res = await svc.deleteProduct(d.repo, id);
    if (!res.ok) return fromResult(res);
    const imageCleanup = await cleanup(d, res.data.removedPublicIds);
    return json(200, { deleted: true, id: res.data.id, imageCleanup });
  });

// ---------------------------------------------------------------- inventory
export const handleSetStock = (g: AdminProvider, r: Request, id: string) =>
  owner(g, r, async (d) => {
    const body = await readJsonBody(r, MAX_ADMIN_BODY_BYTES);
    if (!body.ok) return body.result;
    return fromResult(await svc.setStock(d.repo, id, body.data));
  });

// ---------------------------------------------------------------- categories
export const handleListCategories = (g: AdminProvider, r: Request) =>
  owner(g, r, async (d) => fromResult(await svc.listCategories(d.repo, searchParamsOf(r))));

export const handleCreateCategory = (g: AdminProvider, r: Request) =>
  owner(g, r, async (d) => {
    const body = await readJsonBody(r, MAX_ADMIN_BODY_BYTES);
    if (!body.ok) return body.result;
    return fromResult(await svc.createCategory(d.repo, body.data, ctxOf(d).policy), 201);
  });

export const handleUpdateCategory = (g: AdminProvider, r: Request, id: string) =>
  owner(g, r, async (d) => {
    const body = await readJsonBody(r, MAX_ADMIN_BODY_BYTES);
    if (!body.ok) return body.result;
    return fromResult(await svc.updateCategory(d.repo, id, body.data, ctxOf(d).policy));
  });

export const handleDeleteCategory = (g: AdminProvider, r: Request, id: string) =>
  owner(g, r, async (d) => fromResult(await svc.deleteCategory(ctxOf(d), id)));

// ---------------------------------------------------------------- image upload
export const handleUploadImage = (g: AdminProvider, r: Request) =>
  owner(g, r, async (d) => {
    if (!d.cloudinary) {
      return fail(503, 'uploads_not_configured', 'Image uploads are not configured. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY and CLOUDINARY_API_SECRET on the server.');
    }
    const up = await readImageUpload(r);
    if (!up.ok) return fail(up.status, up.code, up.message);
    try {
      const image = await uploadImage(d.cloudinary, up.bytes, up.type, d.fetchImpl);
      return json(201, { image });
    } catch (err) {
      if (err instanceof CloudinaryError) {
        logFailure('image upload', err);
        return fail(502, 'upload_failed', 'The image could not be uploaded. Please try again.');
      }
      throw err;
    }
  });
