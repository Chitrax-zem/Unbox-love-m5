import * as h from '@/lib/shop/handlers';
import { getShopDeps } from '@/server/shop';

export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ productId: string }> };

/** PATCH /api/cart/items/:productId — { quantity }. */
export async function PATCH(request: Request, context: Ctx) {
  const { productId } = await context.params;
  const r = await h.handleSetCartQuantity(getShopDeps, request, productId);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}

/** DELETE /api/cart/items/:productId */
export async function DELETE(request: Request, context: Ctx) {
  const { productId } = await context.params;
  const r = await h.handleRemoveFromCart(getShopDeps, request, productId);
  return Response.json(r.body, { status: r.status, headers: r.headers });
}
