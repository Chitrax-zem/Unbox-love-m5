import { getAuthDeps } from '@/server/auth';
import { respond, writeReview } from '@/server/shop/reviews';

export function POST(request: Request) {
  return respond(async () => writeReview(request, await getAuthDeps(), true));
}
