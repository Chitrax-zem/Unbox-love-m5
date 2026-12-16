import { NextResponse } from 'next/server';
import { getAuthDeps } from '@/server/auth';
import { mongoFavouriteRepo } from '@/server/favourites/mongo-repo';
import { handleRemoveFavourite } from '@/lib/favourites/handlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const getDeps = async () => ({
  auth: await getAuthDeps(),
  repo: mongoFavouriteRepo,
});

export async function DELETE(
  request: Request,
  context: { params: Promise<{ productId: string }> },
) {
  const { productId } = await context.params;

  const result = await handleRemoveFavourite(
    getDeps,
    request,
    productId,
  );

  return NextResponse.json(result.body, {
    status: result.status,
    headers: result.headers,
  });
}