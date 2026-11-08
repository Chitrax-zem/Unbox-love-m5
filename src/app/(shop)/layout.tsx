import Link from 'next/link';
import type { ReactNode } from 'react';
import './shop.css';

export const metadata = { title: 'Unbox Love — Shop', robots: { index: false } };

/** Shell for the real (database-backed) shop pages. The storefront preview stays at /preview/index.html. */
export default function ShopLayout({ children }: { children: ReactNode }) {
  return (
    <div className="sh-root">
      <header className="sh-head">
        <Link href="/shop" className="sh-brand">♡ Unbox Love</Link>
        <nav className="sh-nav" aria-label="Shop">
          <Link href="/shop">Shop</Link>
          <Link href="/cart">Cart</Link>
          <Link href="/orders">My orders</Link>
          <Link href="/login">Sign in</Link>
        </nav>
      </header>
      <main className="sh-main" id="main">{children}</main>
    </div>
  );
}
