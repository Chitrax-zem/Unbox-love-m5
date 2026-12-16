import { requireUser, requireCsrf } from '../auth/authz';
import { readJsonBody, type ApiResult } from '../auth/handlers';
import type { AuthDeps } from '../auth/types';
import type { FavouriteRepo } from './types';
import {
  normaliseProductId,
  listFavourites,
  saveFavourite,
  removeFavourite,
} from './service';

export type FavouriteProvider = () => Promise<{
  auth: AuthDeps;
  repo: FavouriteRepo;
}>;

const json = (status: number, body: unknown): ApiResult => ({
  status,
  body,
  headers: { 'Cache-Control': 'no-store' },
});

const fail = (status: number, code: string, message: string) =>
  json(status, { error: { code, message } });

async function guarded(
  getDeps: FavouriteProvider,
  request: Request,
  action: (repo: FavouriteRepo, userId: string) => Promise<ApiResult>,
): Promise<ApiResult> {
  try {
    const deps = await getDeps();
    const auth = await requireUser(deps.auth, request);

    if (!auth.ok) {
      return fail(401, 'unauthenticated', 'Authentication required.');
    }

    if (auth.ctx.user.role !== 'customer') {
      return fail(403, 'forbidden', 'Customer account required.');
    }

    if (request.method !== 'GET' &&
        requireCsrf(deps.auth, request, auth)) {
      return fail(403, 'csrf_failed', 'The request could not be verified.');
    }

    return await action(deps.repo, auth.ctx.user.id);
  } catch {
    return fail(503, 'unavailable', 'Favourites are temporarily unavailable.');
  }
}

export function handleListFavourites(
  getDeps: FavouriteProvider,
  request: Request,
) {
  return guarded(getDeps, request, async (repo, userId) =>
    json(200, await listFavourites(repo, userId))
  );
}

export function handleSaveFavourite(
  getDeps: FavouriteProvider,
  request: Request,
) {
  return guarded(getDeps, request, async (repo, userId) => {
    const body = await readJsonBody(request, 1024);
    if (!body.ok) return body.result;

    const data = body.data;

    if (!data || typeof data !== 'object' ||
        Array.isArray(data) ||
        Object.keys(data).length !== 1) {
      return fail(400, 'invalid_input', 'Invalid request.');
    }

    const id = normaliseProductId(
      (data as { productId?: unknown }).productId
    );

    if (!id) {
      return fail(400, 'invalid_identifier', 'Invalid product identifier.');
    }

    const result = await saveFavourite(repo, userId, id);

    return result.ok
      ? json(200, { ids: result.ids })
      : fail(409, result.reason,
          result.reason === 'favourites_full'
            ? 'You can save up to 200 favourites.'
            : 'This product is not available.');
  });
}

export function handleRemoveFavourite(
  getDeps: FavouriteProvider,
  request: Request,
  productId: string,
) {
  return guarded(getDeps, request, async (repo, userId) => {
    const id = normaliseProductId(productId);

    if (!id) {
      return fail(400, 'invalid_identifier', 'Invalid product identifier.');
    }

    return json(200, await removeFavourite(repo, userId, id));
  });
}