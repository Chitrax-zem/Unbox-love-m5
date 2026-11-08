'use client';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { LogoutButton } from './LogoutButton';

const LINKS: { href: string; label: string; icon: string; exact?: boolean }[] = [
  { href: '/admin', label: 'Overview', icon: '◎', exact: true },
  { href: '/admin/products', label: 'Products', icon: '❀' },
  { href: '/admin/products/new', label: 'Add Product', icon: '＋', exact: true },
  { href: '/admin/categories', label: 'Categories', icon: '☰' },
  { href: '/admin/inventory', label: 'Inventory', icon: '▤' },
  { href: '/admin/orders', label: 'Orders', icon: '✉' },
];

export function Sidebar({ csrfToken, ownerName }: { csrfToken: string; ownerName: string }) {
  const path = usePathname() ?? '';
  const active = (l: (typeof LINKS)[number]) => {
    if (l.exact) return path === l.href;
    if (l.href === '/admin/products') return path === l.href || (path.startsWith('/admin/products/') && path !== '/admin/products/new');
    return path === l.href || path.startsWith(l.href + '/');
  };
  return (
    <aside className="adm-side">
      <div className="adm-brand">
        <span className="adm-brand__mark" aria-hidden="true">♡</span>
        <span><strong>Unbox Love</strong><small>Owner dashboard</small></span>
      </div>
      <nav aria-label="Admin" className="adm-nav">
        {LINKS.map((l) => (
          <Link key={l.href} href={l.href} className="adm-nav__link" aria-current={active(l) ? 'page' : undefined}>
            <span aria-hidden="true" className="adm-nav__icon">{l.icon}</span>{l.label}
          </Link>
        ))}
        <a className="adm-nav__link" href="/preview/index.html" target="_blank" rel="noopener">
          <span aria-hidden="true" className="adm-nav__icon">↗</span>Storefront
        </a>
        <LogoutButton csrfToken={csrfToken} />
      </nav>
      <p className="adm-side__who">Signed in as<br /><strong>{ownerName}</strong></p>
    </aside>
  );
}
