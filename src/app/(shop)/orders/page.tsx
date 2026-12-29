import Link from 'next/link';
import { formatPaise } from '@/lib/admin/rupees';
import { listMyOrders } from '@/lib/shop/orders';
import { requireUserPage } from '@/server/shop/guard';
import { Badge, Empty, when } from '../_components/ui';

export const dynamic = 'force-dynamic';

export default async function OrdersPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const g = await requireUserPage('/orders'); // session first; the user id below comes from it, never from the URL
  if (!g.ok) return <Empty title="Temporarily unavailable"><p className="sh-muted">Please try again shortly.</p></Empty>;
  const sp = await searchParams;
  const params = new URLSearchParams();
  if (typeof sp.page === 'string') params.set('page', sp.page);
  let res: Awaited<ReturnType<typeof listMyOrders>>;
  try {
    res = await listMyOrders({ repo: g.deps.repo, now: () => new Date() }, g.user.id, params);
  } catch {
    return <Empty title="Your orders could not be loaded"><p className="sh-muted">Please try again.</p></Empty>;
  }
  if (!res.ok) return <Empty title="Invalid page"><Link href="/orders">Back to your orders</Link></Empty>;
  const { items, pagination } = res.data;
  return (
    <>
      <h1>My orders</h1>
      {items.length === 0 ? <Empty title="No orders yet"><p className="sh-muted">When you place an order it will appear here.</p><Link className="sh-btn" href="/shop">Browse the shop</Link></Empty> : (
        <div className="sh-card">
          <table className="sh-table">
            <thead><tr><th>Order</th><th>Placed</th><th>Items</th><th>Total</th><th>Payment</th><th>Status</th></tr></thead>
            <tbody>
              {items.map((o) => (
                <tr key={o.id}>
                  <td data-label="Order"><Link href={`/orders/${o.id}`}><strong>{o.orderNumber}</strong></Link></td>
                  <td data-label="Placed">{when(o.createdAt)}</td>
                  <td data-label="Items">{o.items.reduce((n, i) => n + i.quantity, 0)}</td>
                  <td data-label="Total">{formatPaise(o.totalPaise)}</td>
                  <td data-label="Payment"><Badge value={o.paymentStatus} /></td>
                  <td data-label="Status"><Badge value={o.status} />
                    {o.shipment && <div className="sh-small">Tracking available</div>}
                    {o.refund.status !== 'not_required' && <div className="sh-small">Refund {o.refund.status.replace(/_/g, ' ')}</div>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {pagination.totalPages > 1 ? <p className="sh-small sh-muted">Page {pagination.page} of {pagination.totalPages} {pagination.page > 1 ? <Link href={`/orders?page=${pagination.page - 1}`}>← Newer</Link> : null} {pagination.page < pagination.totalPages ? <Link href={`/orders?page=${pagination.page + 1}`}>Older →</Link> : null}</p> : null}
        </div>
      )}
    </>
  );
}
