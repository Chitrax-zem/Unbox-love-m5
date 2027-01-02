import { manageGifts } from '@/lib/shop/enquiries';
import { getAuthDeps } from '@/server/auth';
import { giftStore } from '@/server/shop/enquiries';

export const dynamic = 'force-dynamic';

export function GET(request: Request) {
  return manageGifts(request, getAuthDeps, giftStore);
}
export const POST = GET;
