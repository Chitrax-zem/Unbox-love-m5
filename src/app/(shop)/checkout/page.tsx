import Link from 'next/link';
import { viewCart } from '@/lib/shop/cart';
import { requireUserPage } from '@/server/shop/guard';
import { CheckoutForm } from './CheckoutForm';
import { EmailVerificationNotice } from './EmailVerificationNotice';
import { Empty } from '../_components/ui';

export const dynamic = 'force-dynamic';

export default async function CheckoutPage() {
  const g = await requireUserPage('/checkout');
  if (!g.ok) return <Empty title="Temporarily unavailable"><p className="sh-muted">Please try again shortly.</p></Empty>;
  let cart: Awaited<ReturnType<typeof viewCart>>;
  try {
    cart = await viewCart({ repo: g.deps.repo, shippingFeePaise: g.deps.shippingFeePaise }, g.user.id);
  } catch {
    return <Empty title="Checkout could not load"><p className="sh-muted">Nothing was charged. Please try again.</p></Empty>;
  }
  if (!cart.lines.length) return <Empty title="Your cart is empty"><Link className="sh-btn" href="/shop">Browse the shop</Link></Empty>;
  if (!cart.canCheckout) return <Empty title="Please review your cart"><p className="sh-muted">Some items are unavailable or short on stock.</p><Link className="sh-btn" href="/cart">Back to cart</Link></Empty>;
  return (
    <>
      <h1>Checkout</h1>
      {g.user.role === 'customer' && g.user.contactVerificationRequired && !g.user.emailVerified ? <EmailVerificationNotice csrf={g.csrfToken} /> : null}
      <CheckoutForm csrf={g.csrfToken} cart={cart} email={g.user.email} paymentsEnabled={g.deps.razorpay !== null} />
    </>
  );
}
