import { submitGift } from '@/lib/shop/enquiries';
import { getAuthDeps } from '@/server/auth';
import { giftStore } from '@/server/shop/enquiries';

export function POST(request: Request) {
  return submitGift(request, getAuthDeps, giftStore);
}
