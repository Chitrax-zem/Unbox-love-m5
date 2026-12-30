import { shippingResponse } from '@/lib/shop/readiness';

export const dynamic = 'force-dynamic';

export function GET() {
  return shippingResponse(process.env);
}
