/**
 * Framework-free request handlers for the public catalogue API. Route files in src/app/api are
 * thin wrappers that turn the returned `{status, body, headers}` into a Response, so status codes
 * and error bodies are unit-tested without Next.js.
 *
 * Error bodies are `{ error: { code, message, problems? } }`. They never contain stack traces,
 * connection details, or the submitted values.
 */
import { getPublishedProduct, listPublishedProducts, listVisibleCategories, type CatalogueRepo } from './service';

export type ApiResult = { status: number; body: unknown; headers: Record<string, string> };

const OK_HEADERS = { 'Cache-Control': 'public, max-age=0, s-maxage=30, stale-while-revalidate=60' };
const NO_STORE = { 'Cache-Control': 'no-store' };

const ok = (body: unknown): ApiResult => ({ status: 200, body, headers: NO_STORE });
const fail = (status: number, code: string, message: string, problems?: unknown): ApiResult => ({
  status, body: { error: { code, message, ...(problems ? { problems } : {}) } }, headers: NO_STORE,
});
const unavailable = (): ApiResult => fail(503, 'unavailable', 'The catalogue is temporarily unavailable. Please try again shortly.');

/** `getRepo` is called per request so a missing/failed database becomes a clean 503, not a crash. */
type RepoProvider = () => Promise<CatalogueRepo>;

async function guarded(getRepo: RepoProvider, run: (repo: CatalogueRepo) => Promise<ApiResult>): Promise<ApiResult> {
  try {
    return await run(await getRepo());
  } catch (err) {
    const e = err as { name?: string; code?: string | number };
    console.error('[catalogue] request failed:', e?.name ?? 'Error', e?.code ?? ''); // never log messages: they can contain hosts
    return unavailable();
  }
}

export function handleListProducts(getRepo: RepoProvider, params: URLSearchParams): Promise<ApiResult> {
  return guarded(getRepo, async (repo) => {
    const r = await listPublishedProducts(repo, params);
    if (r.ok) return ok(r.data);
    if (r.code === 'invalid_query') return fail(400, 'invalid_query', 'One or more query parameters are invalid.', r.problems);
    return fail(404, 'not_found', 'Product not found.');
  });
}

export function handleGetProduct(getRepo: RepoProvider, idOrSlug: string): Promise<ApiResult> {
  return guarded(getRepo, async (repo) => {
    const r = await getPublishedProduct(repo, idOrSlug);
    if (r.ok) return ok(r.data);
    if (r.code === 'invalid_identifier') return fail(400, 'invalid_identifier', 'The product identifier is not valid.', r.problems);
    // Missing, draft, archived and hidden-category products are indistinguishable on purpose.
    return fail(404, 'not_found', 'Product not found.');
  });
}

export function handleListCategories(getRepo: RepoProvider): Promise<ApiResult> {
  return guarded(getRepo, async (repo) => ({ status: 200, body: await listVisibleCategories(repo), headers: OK_HEADERS }));
}
