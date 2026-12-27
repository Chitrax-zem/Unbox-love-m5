import { transitNote } from '@/lib/shop/shipment';
import Link from 'next/link';
import { wrapping } from '@/app/_components/GiftCard';
import { PrintGiftCard } from '../../../_components/PrintGiftCard';
import { notFound } from 'next/navigation';
import { formatPaise } from '@/lib/admin/rupees';
import { getAnyOrder } from '@/lib/shop/orders';
import { requireOwnerPage } from '@/server/admin/guard';
import { getShopDeps } from '@/server/shop';
import { Denied } from '../../../_components/Denied';
import { OrderStatusForm } from '../../../_components/OrderStatusForm';
import { OrderResolutionActions } from '../../../_components/OrderResolutionActions';
import { ErrorState, PageHeader } from '../../../_components/ui';

export const dynamic = 'force-dynamic';

const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata' }) + ' IST';

export default async function AdminOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const g = await requireOwnerPage();
  if (!g.ok) return <Denied reason={g.denied} />;
  const { id } = await params;
  let res: Awaited<ReturnType<typeof getAnyOrder>>;
  try {
    const shop = await getShopDeps();
    res = await getAnyOrder({ repo: shop.repo, now: () => new Date() }, id);
  } catch {
    return (<><PageHeader title="Order" /><ErrorState /></>);
  }
  if (!res.ok) notFound();
  const o = res.data.order;

  const overdueReservation =
    o.status === 'pending_payment' &&
    o.stockState === 'reserved' &&
    o.paymentStatus !== 'paid' &&
    o.reservationExpiresAt !== null &&
    new Date(o.reservationExpiresAt).getTime() <= Date.now();
  return (
    <>
      <Link href="/admin/orders" className="adm-back">← All orders</Link>
      <PageHeader title={`Order ${o.orderNumber}`} subtitle={`Placed ${when(o.createdAt)} · ${o.customer.name} · ${o.customer.email} · ${o.customer.phone}`} />
      {overdueReservation ? (
        <p className="adm-alert adm-alert--error" role="alert">
          <strong>Overdue inventory reservation.</strong>
          {' '}Stock remains reserved pending safe payment reconciliation.
          Review payment issues and the current order status.
          Do not manually increase available stock to compensate.
        </p>
      ) : null}
      {o.refundRequired ? <p className="adm-alert adm-alert--error" role="alert"><strong>Refund required.</strong> Complete the refund manually in Razorpay (payment {o.razorpayPaymentId}) before recording it below.</p> : null}
      <div className="adm-card">
        <p><span className="adm-badge">{o.status.replace(/_/g, ' ')}</span> <span className="adm-badge">{o.paymentStatus}</span> <span className="adm-muted adm-small">stock: {o.stockState}</span></p>
        <div className="adm-tablewrap"><table className="adm-table">
          <thead><tr><th scope="col">Product (snapshot)</th><th scope="col">SKU</th><th scope="col" className="num">Unit</th><th scope="col" className="num">Qty</th><th scope="col" className="num">Line</th></tr></thead>
          <tbody>{o.items.map((i) => <tr key={i.productId + i.sku}><td data-label="Product">{i.name}</td><td data-label="SKU"><code>{i.sku}</code></td><td data-label="Unit" className="num">{formatPaise(i.unitPricePaise)}</td><td data-label="Qty" className="num">{i.quantity}</td><td data-label="Line" className="num">{formatPaise(i.lineTotalPaise)}</td></tr>)}</tbody>
        </table></div>
        {o.coupon && <p>Coupon · {o.coupon.code} · {formatPaise(o.coupon.productOffPaise + o.coupon.shippingOffPaise)} saved on {o.coupon.shippingOffPaise ? 'delivery' : 'items'}</p>}
        <p>Subtotal {formatPaise(o.subtotalPaise)} · Shipping {formatPaise(o.shippingPaise)} · <strong>Total {formatPaise(o.totalPaise)}</strong></p>
        <p className="adm-muted adm-small">Deliver to: {o.address.line1}{o.address.line2 ? `, ${o.address.line2}` : ''}, {o.address.city}, {o.address.state} {o.address.pincode}</p>
      </div>
      {o.gift && (
        <section className="adm-card" aria-label="Gift packing">
          <h2>Gift packing</h2>
          <p>Wrapping requested · <strong>{wrapping[o.gift.wrap]}</strong></p>
          {o.gift.surprise && <p className="adm-alert">Surprise gift. Use plain outer packaging.</p>}
          {o.gift.hidePrices && <p><strong>Keep prices and receipts out of the gift box.</strong></p>}
          <PrintGiftCard card={{ recipient: o.gift.recipient, sender: o.gift.sender, message: o.gift.message }} />
        </section>
      )}
      <OrderResolutionActions csrfToken={g.csrfToken} orderId={o.id} restockStatus={o.restockStatus} refundStatus={o.refundStatus} razorpayPaymentId={o.razorpayPaymentId} restockApprovedAt={o.restockApprovedAt} restockApprovedBy={o.restockApprovedBy} restockNote={o.restockNote} refundRecordedAt={o.refundRecordedAt} refundRecordedBy={o.refundRecordedBy} refundReference={o.refundReference} refundNote={o.refundNote} />
      <div className="adm-card">
        <h2>Update status</h2>
        {o.status === 'shipped' && <p className="adm-alert">{transitNote(o)} {!o.shipment && 'No tracking number recorded. Check the dispatch receipt.'}</p>}
        {o.shipment && <p style={{ overflowWrap: 'anywhere' }}>Tracking · {o.shipment.carrier} · <strong>{o.shipment.waybill}</strong>
          {o.shipment.url && <> · <a href={o.shipment.url} target="_blank" rel="noopener noreferrer">Open courier tracking ↗</a></>}
        </p>}
        <OrderStatusForm
          items={o.items.map(({ name, sku, quantity }) => ({ name, sku, quantity }))}
          instructions={o.gift ? [
            'Include gift card · ' + wrapping[o.gift.wrap],
            ...(o.gift.surprise ? ['Use plain outer packaging'] : []),
            ...(o.gift.hidePrices ? ['Leave prices and receipts out of the box'] : [])
          ] : []}
          key={o.id + o.status} number={o.orderNumber} current={o.status} csrfToken={g.csrfToken} orderId={o.id} allowed={o.allowedTransitions.filter(s => s !== 'cancelled' || o.paymentStatus === 'paid')} />
      </div>
      <div className="adm-card">
        <h2>History</h2>
        <ol className="adm-events">{o.history.map((h, n) => <li key={n}><strong>{h.status.replace(/_/g, ' ')}</strong> · {when(h.at)} · {h.by}{h.note ? ` · ${h.note}` : ''}</li>)}</ol>
      </div>
    </>
  );
}
