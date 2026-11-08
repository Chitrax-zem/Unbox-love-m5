import Link from 'next/link';
import { viewCart } from '@/lib/shop/cart';
import { requireUserPage } from '@/server/shop/guard';
import { CartClient } from './CartClient';
import { Empty } from '../_components/ui';

export const dynamic = 'force-dynamic';

export default async function CartPage() {
  const g = await requireUserPage('/cart'); // verifies the session BEFORE any cart data is read
  if (!g.ok) return <Empty title="Temporarily unavailable"><p className="sh-muted">Please try again shortly.</p></Empty>;
  let cart: Awaited<ReturnType<typeof viewCart>>;
  try {
    cart = await viewCart({ repo: g.deps.repo, shippingFeePaise: g.deps.shippingFeePaise }, g.user.id);
  } catch {
    return <Empty title="Your cart could not be loaded"><p className="sh-muted">Nothing was changed. Please try again.</p></Empty>;
  }
  return (
    <>
      <h1>Your cart</h1>
      {cart.lines.length === 0
        ? <Empty title="Your cart is empty"><p className="sh-muted">Find something lovely to gift.</p><Link className="sh-btn" href="/shop">Browse the shop</Link></Empty>
        : <CartClient csrf={g.csrfToken} initial={cart} />}
    </>
  );
}
