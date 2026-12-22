import { formatPaise } from '@/lib/admin/rupees';
import { recentSales } from '../_components/orderRead';
import Link from 'next/link';
import { LOW_STOCK_THRESHOLD } from '@/lib/catalogue/constants';
import { getDashboard } from '@/lib/admin/service';
import { cloudinaryStatus } from '@/server/admin';
import { requireOwnerPage } from '@/server/admin/guard';
import { Denied } from '../_components/Denied';
import { ErrorState, PageHeader } from '../_components/ui';

export const dynamic = 'force-dynamic';

export default async function OverviewPage() {
  const g = await requireOwnerPage();
  if (!g.ok) return <Denied reason={g.denied} />;

  const [res, sales] = await Promise.all([
    getDashboard(g.deps.repo).catch(() => null),
    recentSales(),
  ]);
  const cloud = cloudinaryStatus();
  const c = res?.ok ? res.data.counts : null;
  const catalogue = [
    ['Products', c?.totalProducts, '/admin/products'],
    ['Published', c?.published, '/admin/products?status=published'],
    ['Drafts', c?.draft, '/admin/products?status=draft'],
    ['Archived', c?.archived, '/admin/products?status=archived'],
    ['Categories', c?.totalCategories, '/admin/categories'],
  ] as const;
  return (
    <>
      <PageHeader title="Overview" subtitle={`Welcome back, ${g.user.name}.`}
        action={<Link className="adm-btn adm-btn--primary" href="/admin/products/new">+ Add product</Link>} />
      <form className="adm-find" action="/admin/products" method="get" role="search">
        <input type="search" name="q" aria-label="Product name or SKU" placeholder="Name or SKU" maxLength={80} />
        <button className="adm-btn adm-btn--primary" type="submit">Search</button>
      </form>
      <section className="adm-card adm-sales" aria-labelledby="paid-sales">
        <h2 id="paid-sales">Paid sales · Last 30 days</h2>
        {sales ? (
          <>
            <dl>
              <div><dt>Product sales</dt><dd>{formatPaise(sales.salesPaise)}</dd></div>
              <div><dt>Paid orders</dt><dd>{sales.orders}</dd></div>
              <div><dt>Units sold</dt><dd>{sales.units}</dd></div>
              <div><dt>Shipping fees</dt><dd>{formatPaise(sales.shippingPaise)}</dd></div>
            </dl>
            <p className="adm-hint">By order date. Excludes cancellations and pending or completed refunds. Shipping is shown separately.</p>
          </>
        ) : <ErrorState text="Sales totals are unavailable. Try reloading the dashboard." />}
      </section>
      <div className="adm-overview">
        <section className="adm-card">
          <div className="adm-section-title"><h2>Stock alerts</h2><Link href="/admin/inventory">Inventory →</Link></div>
          {!c ? <ErrorState text="Reload to check stock and catalogue counts." /> : (
            <>
              <div className="adm-alert-pair">
                <Link className="adm-stat adm-stat--bad" href="/admin/inventory?status=active&stock=out">
                  <strong className="adm-stat__value">{c.outOfStock}</strong>Sold out
                </Link>
                <Link className="adm-stat adm-stat--warn" href="/admin/inventory?status=active&stock=low">
                  <strong className="adm-stat__value">{c.lowStock}</strong>Low stock
                </Link>
              </div>
              <p className="adm-hint">Low stock means 1–{LOW_STOCK_THRESHOLD} available units. Both counts exclude archived products.</p>
            </>
          )}
        </section>
        <section className="adm-card">
          <div className="adm-section-title"><h2>Orders</h2><Link href="/admin/orders">View all →</Link></div>
          <div className="adm-queue">
            <Link href="/admin/orders?status=confirmed">Confirmed</Link>
            <Link href="/admin/orders?status=processing">Processing</Link>
            <Link href="/admin/orders?status=shipped">Shipped</Link>
            <Link href="/admin/orders?status=delivered">Delivered</Link>
            <Link href="/admin/orders?status=pending_payment">Awaiting payment</Link>
            <Link href="/admin/orders?refundRequired=true">Refunds due</Link>
          </div>
        </section>
      </div>
      {c && <section aria-label="Catalogue summary">
        <h2>Catalogue</h2>
        <div className="adm-stats">{catalogue.map(([label, value, href]) => (
          <Link key={label} href={href} className="adm-stat">
            <span className="adm-stat__label">{label}</span>
            <strong className="adm-stat__value">{value}</strong>
          </Link>
        ))}</div>
        {!c.totalProducts && <p className="adm-alert adm-alert--info">Your catalogue is empty. <Link href="/admin/products/new">Add your first product</Link></p>}
      </section>}
      {cloud.configured ? <p className="adm-muted adm-small">Image uploads configured</p> :
        <p className="adm-alert adm-alert--warn">Image uploads are unavailable. Configure {cloud.missing.join(', ')} on the server. You can still save drafts without images.</p>}
    </>
  );
}
