import type { FavouriteRepo } from './types';

export function normaliseProductId(value: unknown): string | null {
  return typeof value === 'string' && /^[0-9a-fA-F]{24}$/.test(value)
    ? value.toLowerCase()
    : null;
}

export async function listFavourites(repo: FavouriteRepo, userId: string) {
  return { ids: await repo.list(userId) };
}

export async function saveFavourite(
  repo: FavouriteRepo,
  userId: string,
  productId: string,
) {
  if (!(await repo.isAvailable(productId))) {
    return { ok: false as const, reason: 'product_unavailable' };
  }

  if (!(await repo.add(userId, productId))) {
    return { ok: false as const, reason: 'favourites_full' };
  }
  return { ok: true as const, ids: await repo.list(userId) };
}

export async function removeFavourite(
  repo: FavouriteRepo,
  userId: string,
  productId: string,
) {
  await repo.remove(userId, productId);
  return { ids: await repo.list(userId) };
}