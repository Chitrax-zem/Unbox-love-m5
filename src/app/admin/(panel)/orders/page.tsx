import { GiftInbox } from '../../_components/GiftInbox';
import { SupportInbox } from '../../_components/SupportInbox';
import { transitNote } from '@/lib/shop/shipment';
import Link from 'next/link';
import { formatPaise } from '@/lib/admin/rupees';
import { ORDER_STATUSES, PAYMENT_STATUSES } from '@/lib/shop/constants';
import { listIssues } from '@/lib/shop/issues';
import { listAllOrders } from '@/lib/shop/orders';
import { requireOwnerPage } from '@/server/admin/guard';
import { getShopDeps } from '@/server/shop';
import { CustomerLookup } from '../../_components/CustomerLookup';
import { Denied } from '../../_components/Denied';
import { ResolveIssueForm } from '../../_components/ResolveIssueForm';
import { EmptyState, ErrorState, PageHeader, Pager, QuickFilters, toParams, type SearchParams } from '../../_components/ui';

export const dynamic = 'force-dynamic';

const label = (s: string) => s.replace(/_/g, ' ');

export default async function AdminOrdersPage({ searchParams }: { searchParams: SearchParams }) {
  const g = await requireOwnerPage(); // the owner is verified HERE, before any order data is read
  if (!g.ok) return <Denied reason={g.denied} />;
  const params = toParams(await searchParams);
  const q = params.get('q')?.trim().toUpperCase();
  if (q && /^[A-Z0-9]{3,12}$/.test(q)) params.set('q', 'UL-' + q);

  let res: Awaited<ReturnType<typeof listAllOrders>>;
  let issues: Awaited<ReturnType<typeof listIssues>> | null;
  try {
    const shop = await getShopDeps();
    const ctx = { repo: shop.repo, now: () => new Date() };
    [res, issues] = await Promise.all([
      listAllOrders(ctx, params),
      listIssues(ctx, new URLSearchParams('status=open')).catch(() => null),
    ]);
  } catch {
    return (<><PageHeader title="Orders" /><ErrorState /></>);
  }
  if (!res.ok) return (<><PageHeader title="Orders" /><div className="adm-alert adm-alert--error" role="alert">{res.message} <Link href="/admin/orders">Clear filters</Link></div></>);
  const { items, pagination } = res.data;
  const filtered = ['q', 'status', 'paymentStatus', 'refundRequired', 'restockStatus'].some((k) => params.get(k));

  return (
    <>
      <PageHeader title="Orders" subtitle="Review fulfilment, payment and refund status." />
      {!issues?.ok ? (
        <ErrorState text="Payment issues could not load. Reload before reconciling payments." />
      ) : issues.data.items.length ? (
        <section className="adm-alert adm-alert--error" aria-labelledby="issues-h">
          <h2 id="issues-h">Payment issues that need you ({issues.data.pagination.total})</h2>
          <p className="adm-small">Money may have moved, or stock could not be restored. Nothing here was discarded. Investigate in the Razorpay dashboard, then mark it resolved with a note.</p>
          <ul className="adm-list">
            {issues.data.items.map((i) => (
              <li key={i.id}>
                <strong>{i.kind.replace(/_/g, ' ')}</strong> · {i.detail}
                <br /><span className="adm-muted adm-small">
                  {i.orderId ? <Link href={`/admin/orders/${i.orderId}`}>{i.orderNumber ?? 'order'}</Link> : 'no matching order'}
                  {i.razorpayPaymentId ? ` · payment ${i.razorpayPaymentId}` : ''}{i.razorpayOrderId ? ` · rzp order ${i.razorpayOrderId}` : ''}
                  {i.expectedAmountPaise !== null ? ` · expected ${formatPaise(i.expectedAmountPaise)}` : ''}{i.actualAmountPaise !== null ? ` · got ${formatPaise(i.actualAmountPaise)}${i.currency && i.currency !== 'INR' ? ' ' + i.currency : ''}` : ''}
                  {` · seen ${i.occurrences}× since ${new Date(i.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })}`}
                </span>
                <ResolveIssueForm csrfToken={g.csrfToken} issueId={i.id} />
              </li>
            ))}
          </ul>
        </section>
      ) : null}
      <CustomerLookup />
      <SupportInbox csrf={g.csrfToken} />
      <GiftInbox csrf={g.csrfToken} />
      <nav className="adm-filters" aria-label="Fulfilment queues">
        <Link className="adm-btn adm-btn--ghost" href="/admin/orders?status=confirmed&paymentStatus=paid">Paid · Start packing</Link>
        <Link className="adm-btn adm-btn--ghost" href="/admin/orders?status=processing&paymentStatus=paid">Paid · In preparation</Link>
        <Link className="adm-btn adm-btn--ghost" href="/admin/orders?status=shipped">In transit</Link>
        <Link className="adm-btn adm-btn--ghost" href="/admin/orders?refundRequired=true">Review refunds</Link>
      </nav>
      <form key={params.toString()} method="get" className="adm-filters" role="search" aria-label="Filter orders">
        <label className="adm-field adm-field--grow"><span>Order number</span><input type="search" name="q" defaultValue={params.get('q') ?? ''} maxLength={40} placeholder="UL-… or short code" /></label>
        <label className="adm-field"><span>Status</span><select name="status" defaultValue={params.get('status') ?? ''}><option value="">All</option>{ORDER_STATUSES.map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></label>
        <label className="adm-field"><span>Payment</span><select name="paymentStatus" defaultValue={params.get('paymentStatus') ?? ''}><option value="">All</option>{PAYMENT_STATUSES.map((s) => <option key={s} value={s}>{s}</option>)}</select></label>
        <label className="adm-field"><span>Refund needed</span><select name="refundRequired" defaultValue={params.get('refundRequired') ?? ''}><option value="">Any</option><option value="true">Only these</option></select></label>
        <label className="adm-field"><span>Restock</span>
          <select name="restockStatus" defaultValue={params.get('restockStatus') ?? ''}>
            <option value="">Any</option>
            <option value="pending_approval">Needs approval</option>
            <option value="restocked">Restocked</option>
          </select>
        </label>
        <div className="adm-filters__actions"><button className="adm-btn adm-btn--primary" type="submit">Filter</button>{filtered ? <Link className="adm-btn adm-btn--ghost" href="/admin/orders">Clear</Link> : null}</div>
      </form>
      <QuickFilters base="/admin/orders" params={params} field="status" total={pagination.total} options={[
        ['', 'Any status'], ['confirmed', 'Confirmed'], ['processing', 'Processing'], ['shipped', 'Shipped'],
        ['delivered', 'Delivered'], ['pending_payment', 'Awaiting payment'], ['cancelled', 'Cancelled'],
      ]} />
      {items.length === 0 ? <EmptyState title={filtered ? 'No orders match' : 'No orders yet'} text={filtered ? 'Try different filters.' : 'Orders appear here as customers check out.'} /> : (
        <div className="adm-tablewrap">
          <table className="adm-table">
            <thead><tr><th scope="col">Order</th><th scope="col">Placed</th><th scope="col">Customer</th><th scope="col" className="num">Items</th><th scope="col" className="num">Total</th><th scope="col">Payment</th><th scope="col">Status</th></tr></thead>
            <tbody>
              {items.map((o) => (
                <tr key={o.id}>
                  <td data-label="Order"><Link className="adm-strong" href={`/admin/orders/${o.id}`}>{o.orderNumber}</Link></td>
                  <td data-label="Placed">{new Date(o.createdAt).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' })}</td>
                  <td data-label="Customer"><span>{o.customer.name}<br /><span className="adm-muted adm-small">{o.customer.email}</span></span></td>
                  <td data-label="Items" className="num">{o.items.reduce((n, i) => n + i.quantity, 0)}</td>
                  <td data-label="Total" className="num">{formatPaise(o.totalPaise)}</td>
                  <td data-label="Payment"><div className="adm-flags"><span className={`adm-badge adm-badge--${o.paymentStatus}`}>{o.paymentStatus}</span>{o.refundRequired ? <> <span className="adm-badge adm-badge--out_of_stock">refund pending</span></> : o.refundStatus === 'refunded' ? <> <span className="adm-badge">refunded</span></> : null}{o.restockStatus === 'pending_approval' ? <> <span className="adm-badge adm-badge--out_of_stock">restock approval</span></> : o.restockStatus === 'restocked' ? <> <span className="adm-badge">restocked</span></> : null}</div></td>
                  <td data-label="Status"><span className={`adm-badge adm-badge--${o.status}`}>{label(o.status)}</span>
                    {o.status === 'shipped' && <div className="adm-small">
                      {o.shipment?.carrier || 'No tracking number'}<br />{transitNote(o)}
                    </div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <Pager base="/admin/orders" params={params} pagination={pagination} />
    </>
  );
}
