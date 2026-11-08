import Link from 'next/link';
import { getDashboard } from '@/lib/admin/service';
import { cloudinaryStatus } from '@/server/admin';
import { requireOwnerPage } from '@/server/admin/guard';
import { Denied } from '../_components/Denied';
import { ErrorState, PageHeader } from '../_components/ui';

export const dynamic = 'force-dynamic';

export default async function OverviewPage() {
  const g = await requireOwnerPage();
  if (!g.ok) return <Denied reason={g.denied} />;

  const res = await getDashboard(g.deps.repo).catch(() => null);
  const cloud = cloudinaryStatus();
  const c = res && res.ok ? res.data.counts : null;
  const cards: { label: string; value: number | undefined; href: string; hint?: string; tone?: string }[] = [
    { label: 'Total products', value: c?.totalProducts, href: '/admin/products' },
    { label: 'Published', value: c?.published, href: '/admin/products?status=published', tone: 'ok' },
    { label: 'Drafts', value: c?.draft, href: '/admin/products?status=draft' },
    { label: 'Archived', value: c?.archived, href: '/admin/products?status=archived', hint: 'hidden from the store' },
    { label: 'Low stock', value: c?.lowStock, href: '/admin/inventory?status=active&stock=low', hint: 'excluding archived', tone: 'warn' },
    { label: 'Out of stock', value: c?.outOfStock, href: '/admin/inventory?status=active&stock=out', hint: 'excluding archived', tone: 'bad' },
    { label: 'Categories', value: c?.totalCategories, href: '/admin/categories' },
  ];

  return (
    <>
      <PageHeader title="Overview" subtitle={`Welcome back, ${g.user.name}. Live numbers from your catalogue.`} action={<Link className="adm-btn adm-btn--primary" href="/admin/products/new">+ Add product</Link>} />
      {!c ? <ErrorState /> : (
        <section className="adm-stats" aria-label="Catalogue summary">
          {cards.map((card) => (
            <Link key={card.label} href={card.href} className={`adm-stat${card.tone ? ' adm-stat--' + card.tone : ''}`}>
              <span className="adm-stat__label">{card.label}</span>
              <span className="adm-stat__value">{card.value ?? '—'}</span>
              {card.hint ? <span className="adm-stat__hint">{card.hint}</span> : null}
            </Link>
          ))}
        </section>
      )}
      {c && c.totalProducts === 0 ? (
        <p className="adm-alert adm-alert--info">Your catalogue is empty. <Link href="/admin/products/new">Add your first product</Link> to get started.</p>
      ) : null}
      <section className="adm-card" aria-labelledby="img-h">
        <h2 id="img-h">Image uploads</h2>
        {cloud.configured ? (
          <p>Cloudinary is configured. Product images are uploaded through the server; the API secret never reaches the browser.</p>
        ) : (
          <p className="adm-alert adm-alert--warn">
            Image uploads are <strong>not configured</strong>. Set {cloud.missing.join(', ')} in the server environment (see <code>.env.example</code>), then restart. Until then you can still save products without images.
          </p>
        )}
      </section>
    </>
  );
}
