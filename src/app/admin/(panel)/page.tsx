import { storeReadiness } from '@/lib/shop/readiness';
import { SalesReport } from '../_components/SalesReport';
import { formatPaise } from '@/lib/admin/rupees';
import { SalesTrend } from '../_components/SalesTrend';
import { ownerInsights } from '../_components/orderRead';
import Link from 'next/link';
import { LOW_STOCK_THRESHOLD } from '@/lib/catalogue/constants';
import { getDashboard } from '@/lib/admin/service';
import { cloudinaryStatus } from '@/server/admin';
import { requireOwnerPage } from '@/server/admin/guard';
import { Denied } from '../_components/Denied';
import { ErrorState, PageHeader, type SearchParams } from '../_components/ui';

export const dynamic = 'force-dynamic';

export default async function OverviewPage({ searchParams }: { searchParams: SearchParams }) {
  const g = await requireOwnerPage();
  if (!g.ok) return <Denied reason={g.denied} />;

  const checks = storeReadiness(process.env);
  const period = (await searchParams).days;
  const days = period === '7' ? 7 : period === '90' ? 90 : 30;
  const [res, insights] = await Promise.all([
    getDashboard(g.deps.repo).catch(() => null),
    ownerInsights(days),
  ]);
  const { sales, customers, queues, restock, issues, quiet } = insights ?? {};
  const change = sales ? sales.salesPaise - sales.previousPaise : 0;
  const value = sales ? sales.salesPaise + sales.shippingPaise : 0;
  const totals = issues?.reduce((a,d) => ({
    cancelled:a.cancelled+d.cancelled, pending:a.pending+d.pending,
    recorded:a.recorded+d.recorded, recordedPaise:a.recordedPaise+d.recordedPaise,
  }), {cancelled:0,pending:0,recorded:0,recordedPaise:0});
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
        action={<div className="adm-actions"><Link className="adm-btn" href="/admin/reviews">Reviews</Link><Link className="adm-btn" href="/admin/coupons">Coupons</Link>
          <Link className="adm-btn adm-btn--primary" href="/admin/products/new">+ Add product</Link></div>} />
      <details className="adm-card" style={{ padding: 16, marginBlock: 16, overflowWrap: 'anywhere' }}>
        <summary style={{ cursor: 'pointer' }}>Store readiness · {checks.environment}</summary>
        <p>These checks read the current settings. They do not contact payment or delivery services.</p>
        <ul>
          <li><strong>Standard shipping</strong> · {checks.shipping}</li>
          <li><strong>Razorpay</strong> · {checks.payments}</li>
          <li><strong>Order emails</strong> · {checks.orderEmails}</li>
          <li><strong>Data</strong> · {checks.database}</li>
          <li><strong>Unpaid stock reservations</strong> · {checks.expiry}</li>
        </ul>
        <p>Review before publishing</p>
        <div className="adm-actions">
          <a className="adm-btn" href="/preview/index.html#/policy/shipping">Shipping and timing</a>
          <a className="adm-btn" href="/preview/index.html#/policy/refunds">Returns and refunds</a>
          <a className="adm-btn" href="/preview/index.html#/contact">Support contacts</a>
        </div>
      </details>
      <form className="adm-find" action="/admin/products" method="get" role="search">
        <input type="search" name="q" aria-label="Product name or SKU" placeholder="Name or SKU" maxLength={80} />
        <button className="adm-btn adm-btn--primary" type="submit">Search</button>
      </form>
      {sales && <section className="adm-calendar" aria-label="Calendar product sales">
        <div><span>Sales today</span><strong>{formatPaise(sales.calendar.today)}</strong></div>
        <div><span>Since Monday</span><strong>{formatPaise(sales.calendar.week)}</strong></div>
        <div><span>This month</span><strong>{formatPaise(sales.calendar.month)}</strong></div>
      </section>}
      <section className="adm-card adm-sales" aria-labelledby="paid-sales">
        <div className="adm-section-title">
          <h2 id="paid-sales">Paid sales · Last {days} days</h2>
          <nav aria-label="Sales period" className="adm-quick">
            {[7, 30, 90].map(n => (
              <Link key={n} prefetch={false} href={`/admin?days=${n}`} aria-current={n === days ? 'page' : undefined}>{n} days</Link>
            ))}
          </nav>
        </div>
        {sales ? (
          <>
            <dl>
              <div><dt>Product sales</dt><dd>{formatPaise(sales.salesPaise)}</dd></div>
              <div><dt>Paid orders</dt><dd>{sales.orders}</dd></div>
              <div><dt>Units sold</dt><dd>{sales.units}</dd></div>
              <div><dt>Shipping fees</dt><dd>{formatPaise(sales.shippingPaise)}</dd></div>
            </dl>
            <div className="adm-comparison">
              <span>Average product sales per order <strong>{sales.orders ? formatPaise(Math.round(sales.salesPaise / sales.orders)) : '—'}</strong></span>
              <span>Compared with the previous {days} days, product sales are <strong>
                {change === 0 ? 'unchanged' : `${change > 0 ? 'up' : 'down'} ${formatPaise(Math.abs(change))}`}
                {sales.previousPaise > 0 && change !== 0 && ' (' + (100*Math.abs(change)/sales.previousPaise).toFixed(1) + '%)'}
              </strong>.</span>
            </div>
            <div className="adm-insight-grid">
              <SalesTrend key={days} points={sales.trend} />
              <section className="adm-leaders" aria-label="Best sellers">
                <h3>Best sellers by units</h3>
                {sales.leaders.length ? <ol>{sales.leaders.map((p, i) => (
                  <li key={i}><span><strong>{p.name}</strong><small>{p.sku}</small></span>
                    <span><strong>{p.units} {p.units === 1 ? 'unit' : 'units'}</strong><small>{formatPaise(p.salesPaise)}</small></span>
                  </li>
                ))}</ol> : <p className="adm-muted">No paid items yet.</p>}
              </section>
            </div>
            <p className="adm-hint">Product rankings show pre-discount amounts. Product sales deduct coupons, use order dates and exclude shipping, cancellations and pending or completed refunds.
              Today is included. Comparisons end at the same time of day.</p>
          </>
        ) : <ErrorState text="Sales totals are unavailable. Try reloading the dashboard." />}
      </section>
      <section className="adm-card adm-reports" aria-label="Order reports" style={{minWidth:0,overflowWrap:'anywhere'}}>
        <h2>Orders placed in the last {days} days</h2>
        {sales && <p>Paid order value including shipping <strong>{formatPaise(value)}</strong> · Average per order <strong>{sales.orders ? formatPaise(Math.round(value/sales.orders)) : '—'}</strong></p>}
        <div className="adm-insight-grid">
          <div>
            <h3>Cancellations and refunds</h3>
            {totals ? <>
              <p>{totals.cancelled} cancelled · {totals.pending} refunds pending · {totals.recorded} refunds recorded</p>
              <p className="adm-hint">Orders with recorded refunds total {formatPaise(totals.recordedPaise)}. This measures order value. Actual payouts may differ. Cancelled orders can also have refunds.</p>
            </> : <p>Refund and cancellation data unavailable.</p>}
          </div>
          <div>
            <h3>In stock with no qualifying sales</h3>
            <p className="adm-hint">Up to five published products created before this period, highest current stock first. Availability may have varied.</p>
            {!quiet ? <p>Stock analysis unavailable.</p> : quiet.length ? <ul>{quiet.map(item=>
              <li key={item.sku}>{item.name} ({item.sku}) · {item.stock} in stock</li>)}</ul> : <p>No matching products.</p>}
          </div>
        </div>
        {sales && issues ? <SalesReport key={days} dates={sales.dates} issues={issues} /> : <p>Report download unavailable while data is incomplete.</p>}
      </section>
      <section className="adm-card adm-signups" aria-label="Customer growth">
        <h2>New customer accounts · {days} days</h2>
        {customers ? <div>
          <strong>{customers.current}</strong>
          <span>{customers.current === customers.previous ? 'No change' :
            Math.abs(customers.current - customers.previous) + (customers.current > customers.previous ? ' more' : ' fewer')} compared with {customers.previous} in the previous period</span>
        </div> : <ErrorState text="Customer counts are unavailable." />}
      </section>
      {insights && <p className="adm-muted adm-small">Updated {insights.asOf} IST · All reporting dates use India time.</p>}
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
              {restock && restock.length > 0 && <ul className="adm-stock-watch" aria-label="Lowest stock">
                {restock.map(p => <li key={p.id}>
                  <Link href={`/admin/inventory?status=active&stock=restock&q=${encodeURIComponent(p.sku)}`} prefetch={false}>{p.name}</Link>
                  <strong>{p.stock === 0 ? 'Sold out' : p.stock + ' left'}</strong>
                </li>)}
              </ul>}
              <Link className="adm-btn adm-btn--ghost adm-restock" href="/admin/inventory?status=active&stock=restock">
                View restock list ({c.outOfStock + c.lowStock})
              </Link>
              <p className="adm-hint">Low stock means 1–{LOW_STOCK_THRESHOLD} available units. Both counts exclude archived products.</p>
            </>
          )}
        </section>
        <section className="adm-card">
          <div className="adm-section-title"><h2>Orders</h2><Link href="/admin/orders">View all →</Link></div>
          <p className="adm-muted adm-small">{queues ? 'Current order counts across all dates' : 'Counts unavailable. Open a queue to check orders.'}</p>
          <div className="adm-queue">
            {([['confirmed', 'Confirmed'], ['processing', 'Processing'], ['shipped', 'Shipped'],
              ['delivered', 'Delivered'], ['pending_payment', 'Awaiting payment']] as const).map(([status, label]) => (
              <Link key={status} href={`/admin/orders?status=${status}`} prefetch={false}>
                <span>{label}</span>{queues && <strong>{queues[status] ?? 0}</strong>}
              </Link>
            ))}
            <Link href="/admin/orders?refundRequired=true">Refunds due</Link>
            <Link className="adm-restock-link" href="/admin/orders?restockStatus=pending_approval">Restock approvals</Link>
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
