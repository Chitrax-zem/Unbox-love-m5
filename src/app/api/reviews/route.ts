import { connectDB } from '@/server/db';
import { getAuthDeps } from '@/server/auth';
import { respond, readReviews, writeReview } from '@/server/shop/reviews';

export function GET(request: Request) {
  return respond(async () => { await connectDB(); return readReviews(request); });
}
export function POST(request: Request) {
  return respond(async () => writeReview(request, await getAuthDeps(), false));
}
