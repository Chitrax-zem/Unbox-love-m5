import { connectDB } from '@/server/db';
import { getAuthDeps } from '@/server/auth';
import { respond, ownReview, readReviews, writeReview } from '@/server/shop/reviews';

export function GET(request: Request) {
  if (new URL(request.url).searchParams.has('mine')) return respond(async () => ownReview(request,await getAuthDeps()));
  return respond(async () => { await connectDB(); return readReviews(request); });
}
export function POST(request: Request) {
  return respond(async () => writeReview(request, await getAuthDeps(), false));
}

export const PATCH = POST;
