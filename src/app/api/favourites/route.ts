import { NextResponse } from 'next/server';
import { getAuthDeps } from '@/server/auth';
import { mongoFavouriteRepo } from '@/server/favourites/mongo-repo';
import {
  handleListFavourites,
  handleSaveFavourite,
} from '@/lib/favourites/handlers';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const getDeps = async () => ({
  auth: await getAuthDeps(),
  repo: mongoFavouriteRepo,
});

export async function GET(request: Request) {
  const result = await handleListFavourites(getDeps, request);
  return NextResponse.json(result.body, {
    status: result.status,
    headers: result.headers,
  });
}

export async function POST(request: Request) {
  const result = await handleSaveFavourite(getDeps, request);
  return NextResponse.json(result.body, {
    status: result.status,
    headers: result.headers,
  });
}